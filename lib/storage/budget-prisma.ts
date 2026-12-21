import { prisma } from "@/lib/prisma"

import type {
  NormalizedStorageReservation,
  StorageBudgetStore,
  StorageUsage,
} from "./budget"

const ACCOUNT_ID = "default"

/** Rolls the reservation transaction back when the budget is exhausted. */
class BudgetExceededRollback extends Error {}

export function createPrismaStorageBudgetStore(): StorageBudgetStore {
  return {
    async reserve(
      rows: NormalizedStorageReservation[],
      budgetBytes: bigint
    ) {
      try {
        await prisma.$transaction(async (tx) => {
          await tx.storageAccount.upsert({
            where: { id: ACCOUNT_ID },
            create: { id: ACCOUNT_ID },
            update: {},
          })

          let delta = 0n
          const creates: NormalizedStorageReservation[] = []

          for (const row of rows) {
            const existing = await tx.storageReservation.findUnique({
              where: { key: row.key },
            })

            if (!existing || existing.status === "RELEASED") {
              if (existing) {
                await tx.storageReservation.update({
                  where: { key: row.key },
                  data: {
                    bytes: row.bytes,
                    status: "PENDING",
                    expiresAt: row.expiresAt,
                  },
                })
              } else {
                creates.push(row)
              }
              delta += row.bytes
            } else {
              delta += row.bytes - existing.bytes
              await tx.storageReservation.update({
                where: { key: row.key },
                data: {
                  bytes: row.bytes,
                  expiresAt: row.expiresAt ?? existing.expiresAt,
                },
              })
            }
          }

          if (delta > 0n) {
            const updated = await tx.storageAccount.updateMany({
              where: {
                id: ACCOUNT_ID,
                totalBytes: { lte: budgetBytes - delta },
              },
              data: { totalBytes: { increment: delta } },
            })
            if (updated.count !== 1) throw new BudgetExceededRollback()
          } else if (delta < 0n) {
            const updated = await tx.storageAccount.updateMany({
              where: { id: ACCOUNT_ID, totalBytes: { gte: -delta } },
              data: { totalBytes: { decrement: -delta } },
            })
            if (updated.count !== 1) {
              throw new Error("Storage accounting is inconsistent.")
            }
          }

          if (creates.length > 0) {
            await tx.storageReservation.createMany({
              data: creates.map((row) => ({
                key: row.key,
                bytes: row.bytes,
                status: "PENDING",
                expiresAt: row.expiresAt,
              })),
            })
          }
        })
        return true
      } catch (error) {
        if (error instanceof BudgetExceededRollback) return false
        throw error
      }
    },

    async release(key: string) {
      return prisma.$transaction(async (tx) => {
        const row = await tx.storageReservation.findUnique({ where: { key } })
        if (!row || row.status === "RELEASED") return false

        const changed = await tx.storageReservation.updateMany({
          where: { key, status: row.status },
          data: { status: "RELEASED" },
        })
        if (changed.count !== 1) return false

        const decremented = await tx.storageAccount.updateMany({
          where: { id: ACCOUNT_ID, totalBytes: { gte: row.bytes } },
          data: { totalBytes: { decrement: row.bytes } },
        })
        if (decremented.count !== 1) {
          throw new Error("Storage accounting is inconsistent.")
        }
        return true
      })
    },

    async commit(key: string) {
      const changed = await prisma.storageReservation.updateMany({
        where: { key, status: "PENDING" },
        data: { status: "COMMITTED", expiresAt: null },
      })
      return changed.count === 1
    },

    async listExpired(now: Date, limit: number) {
      const rows = await prisma.storageReservation.findMany({
        where: { status: "PENDING", expiresAt: { lte: now } },
        orderBy: { expiresAt: "asc" },
        take: limit,
        select: { key: true },
      })
      return rows.map((row) => row.key)
    },

    async usage(): Promise<StorageUsage> {
      const [account, pending, committed] = await Promise.all([
        prisma.storageAccount.findUnique({ where: { id: ACCOUNT_ID } }),
        prisma.storageReservation.count({ where: { status: "PENDING" } }),
        prisma.storageReservation.count({ where: { status: "COMMITTED" } }),
      ])
      return {
        totalBytes: account?.totalBytes ?? 0n,
        alertedThreshold: account?.alertedThreshold ?? 0,
        pendingReservations: pending,
        committedReservations: committed,
      }
    },

    async claimAlert(threshold: number) {
      const changed = await prisma.storageAccount.updateMany({
        where: { id: ACCOUNT_ID, alertedThreshold: { lt: threshold } },
        data: { alertedThreshold: threshold },
      })
      return changed.count === 1
    },
  }
}

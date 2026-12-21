/**
 * Application-level storage budget. The ledger lives in Postgres so
 * concurrent Vercel Function instances cannot oversubscribe the bucket.
 * Reaching the budget blocks new writes; it never enables paid storage and
 * never falls back to another provider.
 */

export const DEFAULT_STORAGE_BUDGET_BYTES = 7_000_000_000n
export const STORAGE_ALERT_THRESHOLDS = [70, 85, 95] as const

export type StorageAlertThreshold =
  (typeof STORAGE_ALERT_THRESHOLDS)[number]

export class StorageBudgetExceededError extends Error {
  readonly code = "storage_budget_exceeded"
  readonly budgetBytes: bigint

  constructor(budgetBytes: bigint) {
    super(
      "Storage budget exhausted. Delete stored media or raise STORAGE_BUDGET_BYTES."
    )
    this.name = "StorageBudgetExceededError"
    this.budgetBytes = budgetBytes
  }
}

export type StorageReservationInput = {
  key: string
  bytes: number | bigint
  /** PENDING reservations past this time are released by maintenance. */
  expiresAt?: Date | null
}

export type NormalizedStorageReservation = {
  key: string
  bytes: bigint
  expiresAt: Date | null
}

export type StorageUsage = {
  totalBytes: bigint
  alertedThreshold: number
  pendingReservations: number
  committedReservations: number
}

export type StorageUsageReport = {
  budgetBytes: number
  usedBytes: number
  remainingBytes: number
  percentUsed: number
  pendingReservations: number
  committedReservations: number
  alertedThreshold: number
  thresholds: number[]
}

export interface StorageBudgetStore {
  /** Atomically reserves all rows or none. Returns false when over budget. */
  reserve(
    rows: NormalizedStorageReservation[],
    budgetBytes: bigint
  ): Promise<boolean>
  /** Releases a PENDING or COMMITTED reservation exactly once. */
  release(key: string): Promise<boolean>
  /** Keeps the bytes reserved but marks the object durable. */
  commit(key: string): Promise<boolean>
  listExpired(now: Date, limit: number): Promise<string[]>
  usage(): Promise<StorageUsage>
  /** Records the highest alert threshold already raised. */
  claimAlert(threshold: number): Promise<boolean>
}

export function storageBudgetBytes(
  env: Record<string, string | undefined> = process.env
) {
  const raw = env.STORAGE_BUDGET_BYTES?.trim()
  if (!raw) return DEFAULT_STORAGE_BUDGET_BYTES
  if (!/^\d+$/.test(raw)) {
    throw new Error(
      "STORAGE_BUDGET_BYTES must be a positive integer number of bytes."
    )
  }
  const value = BigInt(raw)
  if (value <= 0n) {
    throw new Error(
      "STORAGE_BUDGET_BYTES must be a positive integer number of bytes."
    )
  }
  return value
}

export function percentOfBudget(usedBytes: bigint, budgetBytes: bigint) {
  if (budgetBytes <= 0n) return 100
  return Number((usedBytes * 100n) / budgetBytes)
}

export function crossedAlertThresholds(
  usedBytes: bigint,
  budgetBytes: bigint,
  alertedThreshold: number
) {
  const percent = percentOfBudget(usedBytes, budgetBytes)
  return STORAGE_ALERT_THRESHOLDS.filter(
    (threshold) => percent >= threshold && threshold > alertedThreshold
  )
}

function normalizeReservations(rows: StorageReservationInput[]) {
  const seen = new Set<string>()
  return rows.map((row) => {
    const key = row.key.trim()
    const bytes = BigInt(row.bytes)
    if (!key) throw new Error("A storage reservation needs an object key.")
    if (bytes <= 0n) {
      throw new Error("A storage reservation needs a positive byte size.")
    }
    if (seen.has(key)) {
      throw new Error("Duplicate storage reservation for one object key.")
    }
    seen.add(key)
    return { key, bytes, expiresAt: row.expiresAt ?? null }
  })
}

let defaultStore: StorageBudgetStore | null = null

async function resolveStore(store?: StorageBudgetStore) {
  if (store) return store
  if (!defaultStore) {
    const { createPrismaStorageBudgetStore } = await import("./budget-prisma")
    defaultStore = createPrismaStorageBudgetStore()
  }
  return defaultStore
}

async function raiseAlerts(
  usage: StorageUsage,
  store: StorageBudgetStore,
  budgetBytes: bigint
) {
  const alerts: number[] = []
  let alerted = usage.alertedThreshold

  for (const threshold of crossedAlertThresholds(
    usage.totalBytes,
    budgetBytes,
    alerted
  )) {
    if (await store.claimAlert(threshold)) {
      alerts.push(threshold)
      alerted = threshold
      console.warn(
        `Storage usage crossed ${threshold}% of the configured budget.`
      )
    }
  }

  return alerts
}

export async function reserveStorage(
  rows: StorageReservationInput[],
  options: { store?: StorageBudgetStore; budgetBytes?: bigint } = {}
) {
  const reservations = normalizeReservations(rows)
  if (reservations.length === 0) {
    return { totalBytes: 0n, alerts: [] as number[] }
  }

  const store = await resolveStore(options.store)
  const budgetBytes = options.budgetBytes ?? storageBudgetBytes()
  const reserved = await store.reserve(reservations, budgetBytes)
  if (!reserved) throw new StorageBudgetExceededError(budgetBytes)

  // The reservation is authoritative. Reporting/alert failures must not fail
  // the upload that was already authorized.
  const totalBytes = reservations.reduce((sum, row) => sum + row.bytes, 0n)
  let alerts: number[] = []
  try {
    const usage = await store.usage()
    alerts = await raiseAlerts(usage, store, budgetBytes)
  } catch {
    // Usage is also reported by the daily maintenance route.
  }

  return { totalBytes, alerts }
}

export async function releaseStorageReservation(
  key: string,
  store?: StorageBudgetStore
) {
  return (await resolveStore(store)).release(key)
}

export async function commitStorageReservation(
  key: string,
  store?: StorageBudgetStore
) {
  return (await resolveStore(store)).commit(key)
}

export async function releaseExpiredStorageReservations(options: {
  store?: StorageBudgetStore
  now?: Date
  limit?: number
} = {}) {
  const store = await resolveStore(options.store)
  const keys = await store.listExpired(options.now ?? new Date(), options.limit ?? 100)

  let released = 0
  for (const key of keys) {
    if (await store.release(key)) released += 1
  }
  return released
}

export async function storageUsageReport(options: {
  store?: StorageBudgetStore
  budgetBytes?: bigint
} = {}): Promise<StorageUsageReport> {
  const store = await resolveStore(options.store)
  const budgetBytes = options.budgetBytes ?? storageBudgetBytes()
  const usage = await store.usage()
  const remaining =
    usage.totalBytes >= budgetBytes ? 0n : budgetBytes - usage.totalBytes

  return {
    budgetBytes: Number(budgetBytes),
    usedBytes: Number(usage.totalBytes),
    remainingBytes: Number(remaining),
    percentUsed: percentOfBudget(usage.totalBytes, budgetBytes),
    pendingReservations: usage.pendingReservations,
    committedReservations: usage.committedReservations,
    alertedThreshold: usage.alertedThreshold,
    thresholds: [...STORAGE_ALERT_THRESHOLDS],
  }
}

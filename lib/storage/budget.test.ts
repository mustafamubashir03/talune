import { afterEach, describe, expect, it, vi } from "vitest"

import {
  commitStorageReservation,
  crossedAlertThresholds,
  DEFAULT_STORAGE_BUDGET_BYTES,
  releaseExpiredStorageReservations,
  releaseStorageReservation,
  reserveStorage,
  storageBudgetBytes,
  storageUsageReport,
  StorageBudgetExceededError,
  type NormalizedStorageReservation,
  type StorageBudgetStore,
  type StorageUsage,
} from "./budget"

type Row = {
  bytes: bigint
  status: "PENDING" | "COMMITTED" | "RELEASED"
  expiresAt: Date | null
}

class FakeStore implements StorageBudgetStore {
  total = 0n
  alerted = 0
  rows = new Map<string, Row>()

  async reserve(rows: NormalizedStorageReservation[], budget: bigint) {
    const delta = rows.reduce((sum, row) => sum + row.bytes, 0n)
    // Synchronous check-and-set: models the database's atomic update.
    if (this.total + delta > budget) return false
    this.total += delta
    for (const row of rows) {
      this.rows.set(row.key, {
        bytes: row.bytes,
        status: "PENDING",
        expiresAt: row.expiresAt,
      })
    }
    return true
  }

  async release(key: string) {
    const row = this.rows.get(key)
    if (!row || row.status === "RELEASED") return false
    row.status = "RELEASED"
    this.total -= row.bytes
    return true
  }

  async commit(key: string) {
    const row = this.rows.get(key)
    if (!row || row.status !== "PENDING") return false
    row.status = "COMMITTED"
    row.expiresAt = null
    return true
  }

  async listExpired(now: Date, limit: number) {
    return [...this.rows.entries()]
      .filter(
        ([, row]) =>
          row.status === "PENDING" && row.expiresAt && row.expiresAt <= now
      )
      .slice(0, limit)
      .map(([key]) => key)
  }

  async usage(): Promise<StorageUsage> {
    const rows = [...this.rows.values()]
    return {
      totalBytes: this.total,
      alertedThreshold: this.alerted,
      pendingReservations: rows.filter((row) => row.status === "PENDING").length,
      committedReservations: rows.filter((row) => row.status === "COMMITTED")
        .length,
    }
  }

  async claimAlert(threshold: number) {
    if (this.alerted >= threshold) return false
    this.alerted = threshold
    return true
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe("storage budget configuration", () => {
  it("defaults to 7 GB and accepts an override", () => {
    vi.stubEnv("STORAGE_BUDGET_BYTES", "")
    expect(storageBudgetBytes()).toBe(DEFAULT_STORAGE_BUDGET_BYTES)
    expect(storageBudgetBytes({ STORAGE_BUDGET_BYTES: "123" })).toBe(123n)
  })

  it("rejects malformed budgets instead of guessing", () => {
    expect(() => storageBudgetBytes({ STORAGE_BUDGET_BYTES: "7GB" })).toThrow()
    expect(() => storageBudgetBytes({ STORAGE_BUDGET_BYTES: "0" })).toThrow()
  })
})

describe("storage reservations", () => {
  it("reserves within budget and rejects writes over it", async () => {
    const store = new FakeStore()
    await reserveStorage([{ key: "a.mp3", bytes: 400 }], {
      store,
      budgetBytes: 500n,
    })

    await expect(
      reserveStorage([{ key: "b.mp3", bytes: 200 }], {
        store,
        budgetBytes: 500n,
      })
    ).rejects.toBeInstanceOf(StorageBudgetExceededError)

    expect(store.total).toBe(400n)
  })

  it("is concurrency-safe: only one of two competing reservations wins", async () => {
    const store = new FakeStore()
    const results = await Promise.allSettled([
      reserveStorage([{ key: "a.mp3", bytes: 300 }], {
        store,
        budgetBytes: 500n,
      }),
      reserveStorage([{ key: "b.mp3", bytes: 300 }], {
        store,
        budgetBytes: 500n,
      }),
    ])

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1)
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1)
    expect(store.total).toBe(300n)
  })

  it("releases exactly once and frees the budget", async () => {
    const store = new FakeStore()
    await reserveStorage([{ key: "a.mp3", bytes: 300 }], {
      store,
      budgetBytes: 500n,
    })

    expect(await releaseStorageReservation("a.mp3", store)).toBe(true)
    expect(await releaseStorageReservation("a.mp3", store)).toBe(false)
    expect(store.total).toBe(0n)

    await expect(
      reserveStorage([{ key: "b.mp3", bytes: 450 }], {
        store,
        budgetBytes: 500n,
      })
    ).resolves.toBeDefined()
  })

  it("commits durable objects without changing the reserved total", async () => {
    const store = new FakeStore()
    await reserveStorage([{ key: "audio.mp3", bytes: 250 }], {
      store,
      budgetBytes: 500n,
    })

    expect(await commitStorageReservation("audio.mp3", store)).toBe(true)
    expect(store.total).toBe(250n)
    expect((await store.usage()).committedReservations).toBe(1)
    expect((await store.usage()).pendingReservations).toBe(0)
  })

  it("releases expired pending holds", async () => {
    const store = new FakeStore()
    const past = new Date("2026-01-01T00:00:00Z")
    const future = new Date("2030-01-01T00:00:00Z")
    await reserveStorage(
      [
        { key: "old.mp3", bytes: 100, expiresAt: past },
        { key: "new.mp3", bytes: 100, expiresAt: future },
      ],
      { store, budgetBytes: 500n }
    )

    expect(
      await releaseExpiredStorageReservations({
        store,
        now: new Date("2027-01-01T00:00:00Z"),
      })
    ).toBe(1)
    expect(store.total).toBe(100n)
  })
})

describe("storage alerts and reporting", () => {
  it("computes the crossed thresholds", () => {
    expect(crossedAlertThresholds(69n, 100n, 0)).toEqual([])
    expect(crossedAlertThresholds(70n, 100n, 0)).toEqual([70])
    expect(crossedAlertThresholds(96n, 100n, 0)).toEqual([70, 85, 95])
    expect(crossedAlertThresholds(96n, 100n, 85)).toEqual([95])
  })

  it("raises each alert once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const store = new FakeStore()

    await reserveStorage([{ key: "a.mp3", bytes: 960 }], {
      store,
      budgetBytes: 1_000n,
    })
    await reserveStorage([{ key: "b.mp3", bytes: 1 }], {
      store,
      budgetBytes: 1_000n,
    })

    const messages = warn.mock.calls.map(([message]) => String(message))
    expect(messages.filter((message) => message.includes("70%"))).toHaveLength(1)
    expect(messages.filter((message) => message.includes("85%"))).toHaveLength(1)
    expect(messages.filter((message) => message.includes("95%"))).toHaveLength(1)
  })

  it("reports usage against the configured budget", async () => {
    const store = new FakeStore()
    await reserveStorage([{ key: "a.mp3", bytes: 250 }], {
      store,
      budgetBytes: 1_000n,
    })

    expect(
      await storageUsageReport({ store, budgetBytes: 1_000n })
    ).toMatchObject({
      budgetBytes: 1000,
      usedBytes: 250,
      remainingBytes: 750,
      percentUsed: 25,
      pendingReservations: 1,
      thresholds: [70, 85, 95],
    })
  })
})

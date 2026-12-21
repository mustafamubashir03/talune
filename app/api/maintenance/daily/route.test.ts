import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  drain: vi.fn(),
  cleanup: vi.fn(),
  releaseExpired: vi.fn(),
  usage: vi.fn(),
}))

vi.mock("@/lib/embedding/job-queue", () => ({
  drainEmbeddingJobs: mocks.drain,
}))
vi.mock("@/lib/storage/cleanup", () => ({
  cleanupOrphanedObjects: mocks.cleanup,
}))
vi.mock("@/lib/storage/budget", () => ({
  releaseExpiredStorageReservations: mocks.releaseExpired,
  storageUsageReport: mocks.usage,
}))

import { GET } from "./route"

const authorized = () =>
  new Request("http://localhost/api/maintenance/daily", {
    headers: { authorization: "Bearer test-cron" },
  })

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv("CRON_SECRET", "test-cron")
  mocks.drain.mockResolvedValue({ claimed: 1 })
  mocks.cleanup.mockResolvedValue({ skipped: false, deletedUploads: 1 })
  mocks.releaseExpired.mockResolvedValue(0)
  mocks.usage.mockResolvedValue({
    budgetBytes: 7_000_000_000,
    usedBytes: 1_000,
    remainingBytes: 6_999_999_000,
    percentUsed: 0,
    pendingReservations: 0,
    committedReservations: 1,
    alertedThreshold: 0,
    thresholds: [70, 85, 95],
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("daily maintenance route", () => {
  it("requires the cron secret", async () => {
    const response = await GET(new Request("http://localhost/api/maintenance/daily"))
    expect(response.status).toBe(401)
    expect(mocks.drain).not.toHaveBeenCalled()
  })

  it("runs one bounded drain and one cleanup per invocation", async () => {
    const response = await GET(authorized())
    const body = (await response.json()) as {
      success: boolean
      data: { embeddings: unknown; storage: unknown; usage: unknown }
    }

    expect(response.status).toBe(200)
    expect(mocks.drain).toHaveBeenCalledWith({ maxJobs: 8, maxWallMs: 240_000 })
    expect(mocks.releaseExpired).toHaveBeenCalledTimes(1)
    expect(mocks.cleanup).toHaveBeenCalledTimes(1)
    expect(body.data.embeddings).toEqual({ ok: true, data: { claimed: 1 } })
    expect(body.data.storage).toEqual({
      ok: true,
      data: {
        skipped: false,
        deletedUploads: 1,
        releasedReservations: 0,
      },
    })
    expect(body.data.usage).toMatchObject({ percentUsed: 0, thresholds: [70, 85, 95] })
  })

  it("still cleans storage when the embedding drain fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.drain.mockRejectedValue(new Error("provider unavailable"))

    const response = await GET(authorized())
    const body = (await response.json()) as {
      success: boolean
      data: { embeddings: unknown; storage: unknown }
    }

    expect(response.status).toBe(200)
    expect(mocks.cleanup).toHaveBeenCalledTimes(1)
    expect(body.data.embeddings).toEqual({ ok: false })
    expect(body.data.storage).toEqual({
      ok: true,
      data: {
        skipped: false,
        deletedUploads: 1,
        releasedReservations: 0,
      },
    })
    consoleError.mockRestore()
  })
})

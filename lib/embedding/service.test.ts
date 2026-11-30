import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { EmbeddingService } from "./service"

const envKeys = [
  "EMBEDDING_MODEL_END_POINT",
  "EMBEDDING_MODEL_API_KEY",
  "EMBEDDING_RPM",
  "EMBEDDING_TPM",
  "EMBEDDING_MAX_RETRIES",
] as const

const originalEnv = Object.fromEntries(
  envKeys.map((key) => [key, process.env[key]])
) as Record<(typeof envKeys)[number], string | undefined>

describe("EmbeddingService concurrency", () => {
  beforeEach(() => {
    process.env.EMBEDDING_MODEL_END_POINT = "example.invalid/v1"
    process.env.EMBEDDING_MODEL_API_KEY = "test-key-not-a-secret"
    process.env.EMBEDDING_RPM = "1000"
    process.env.EMBEDDING_TPM = "1000000"
    process.env.EMBEDDING_MAX_RETRIES = "0"
  })

  afterEach(() => {
    for (const key of envKeys) {
      const value = originalEnv[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    vi.unstubAllGlobals()
  })

  it("frees the limiter slot so a second batch can start", async () => {
    const fetchMock = vi.fn(async (_input: unknown, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { input: string[] }
      return new Response(
        JSON.stringify({
          data: body.input.map(() => ({ embedding: [0.1] })),
          usage: { total_tokens: body.input.length },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    })
    vi.stubGlobal("fetch", fetchMock)

    const service = EmbeddingService.shared()
    let timeoutId: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_resolve, reject) => {
      timeoutId = setTimeout(
        () => reject(new Error("second embedding batch never acquired a slot")),
        3_000
      )
    })

    try {
      const results = await Promise.race([
        Promise.all([
          service.embedBatch(["first"], "document"),
          service.embedBatch(["second"], "document"),
        ]),
        timeout,
      ])

      expect(results).toHaveLength(2)
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(service.snapshot().limiter.inFlight).toBe(0)
    } finally {
      if (timeoutId) clearTimeout(timeoutId)
    }
  })
})

import { describe, expect, it, vi } from "vitest"

import {
  splitWebsiteSectionsIntoChunks,
  upsertDocumentsWithRetry,
  type SourceDocument,
} from "@/lib/ai/vector-store"

const baseMetadata = {
  url: "https://example.com/guide",
  pageTitle: "Guide",
  extractionStrategy: "direct-html" as const,
}

describe("splitWebsiteSectionsIntoChunks", () => {
  it("splits long sections independently and keeps provenance on every chunk", async () => {
    const alpha = Array.from({ length: 80 }, (_, i) => `ALPHA_MARKER line ${i}`).join("\n")
    const beta = Array.from({ length: 80 }, (_, i) => `BETA_MARKER line ${i}`).join("\n")
    const chunks = await splitWebsiteSectionsIntoChunks(
      `# Alpha\n${alpha}\n\n# Beta\n${beta}`,
      baseMetadata
    )

    expect(chunks.length).toBeGreaterThan(2)
    expect(chunks[0]!.text.startsWith("# Alpha")).toBe(true)
    expect(
      chunks.some((chunk) => chunk.text.includes("ALPHA_MARKER") && chunk.text.includes("BETA_MARKER"))
    ).toBe(false)
    expect(chunks.every((chunk) => chunk.metadata.url === baseMetadata.url)).toBe(true)
    expect(chunks.every((chunk) => chunk.metadata.pageTitle === "Guide")).toBe(true)
    expect(new Set(chunks.map((chunk) => chunk.metadata.sectionAnchor))).toEqual(
      new Set(["alpha", "beta"])
    )
    expect(chunks.map((chunk) => chunk.chunkIndex)).toEqual(
      chunks.map((_, index) => index)
    )
  })

  it("gives repeated headings stable, unique anchors and keeps the heading path", async () => {
    const chunks = await splitWebsiteSectionsIntoChunks(
      "# Guide\n\nFirst section body.\n\n# Guide\n\nSecond section body.\n\n## Details\n\nNested body.",
      baseMetadata
    )

    expect(chunks.map((chunk) => chunk.metadata.sectionAnchor)).toEqual([
      "guide",
      "guide-2",
      "guide-details",
    ])
    expect(chunks[2]!.metadata.headingPath).toEqual(["Guide", "Details"])
  })

  it("returns no chunks for empty text", async () => {
    expect(await splitWebsiteSectionsIntoChunks("   \n\n", baseMetadata)).toEqual([])
  })
})

describe("upsertDocumentsWithRetry", () => {
  const document = {
    _id: "src_0",
    text: [0.1, 0.2],
    workspaceId: "ws",
    sourceId: "src",
    sourceTitle: "Guide",
    chunkIndex: 0,
    chunkText: "Guide body",
  } as SourceDocument

  it("retries transient Pinecone failures with bounded backoff", async () => {
    const upsert = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("503 unavailable"), { status: 503 }))
      .mockResolvedValueOnce(undefined)
    const index = { documents: { upsert } }

    vi.useFakeTimers()
    try {
      const result = upsertDocumentsWithRetry(index, [document], 3)
      await vi.advanceTimersByTimeAsync(1_000)
      await expect(result).resolves.toBeUndefined()
    } finally {
      vi.useRealTimers()
    }

    expect(upsert).toHaveBeenCalledTimes(2)
    expect(upsert).toHaveBeenCalledWith({ documents: [document] })
  })

  it("does not retry permanent vector errors", async () => {
    const upsert = vi.fn().mockRejectedValueOnce(new Error("invalid document schema"))
    const index = { documents: { upsert } }

    await expect(upsertDocumentsWithRetry(index, [document], 3)).rejects.toThrow(
      "invalid document schema"
    )
    expect(upsert).toHaveBeenCalledTimes(1)
  })
})

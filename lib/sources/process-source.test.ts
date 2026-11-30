import { beforeEach, describe, expect, it, vi } from "vitest"

import { SourceKind } from "@/generated/prisma/enums"

const mocks = vi.hoisted(() => ({
  source: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  enqueue: vi.fn(),
  deleteSourceVectors: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({ prisma: { source: mocks.source } }))
vi.mock("@/lib/embedding/job-queue", () => ({
  embeddingJobQueue: { enqueue: mocks.enqueue, cancel: vi.fn() },
}))
vi.mock("@/lib/ai/vector-store", () => ({
  deleteSourceVectors: mocks.deleteSourceVectors,
}))

import { createAndIndexSource } from "@/lib/sources/process-source"
import { rememberWebsiteExtraction } from "@/lib/sources/shared"

const websiteMetadata = {
  schemaVersion: 1 as const,
  kind: "website" as const,
  finalUrl: "https://example.com/guide",
  pageTitle: "Guide",
  strategy: "direct-html" as const,
  headings: ["Install"],
  links: [],
  diagnostics: [],
}

describe("createAndIndexSource", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.source.findFirst.mockResolvedValue(null)
    mocks.source.create.mockResolvedValue({ id: "new-source", workspaceId: "ws-1" })
    mocks.source.findUniqueOrThrow.mockResolvedValue({ id: "new-source" })
    mocks.source.update.mockResolvedValue({})
    mocks.enqueue.mockResolvedValue({ id: "job-1" })
  })

  it("reuses an existing source for the same URL instead of duplicating vectors", async () => {
    mocks.source.findFirst.mockResolvedValue({ id: "existing-source" })

    const result = await createAndIndexSource({
      workspaceId: "ws-1",
      kind: SourceKind.WEBSITE,
      originalUrl: websiteMetadata.finalUrl,
      extractedText: "Install guide",
    })

    expect(result).toEqual({ id: "existing-source" })
    expect(mocks.source.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: "ws-1",
          originalUrl: websiteMetadata.finalUrl,
          kind: SourceKind.WEBSITE,
        },
      })
    )
    expect(mocks.source.create).not.toHaveBeenCalled()
    expect(mocks.enqueue).not.toHaveBeenCalled()
  })

  it("persists extraction metadata handed off by the website extractor", async () => {
    const extractedText = "Install\nStep one"
    rememberWebsiteExtraction({
      finalUrl: websiteMetadata.finalUrl,
      extractedText,
      metadata: websiteMetadata,
    })

    await createAndIndexSource({
      workspaceId: "ws-1",
      kind: SourceKind.WEBSITE,
      originalUrl: websiteMetadata.finalUrl,
      extractedText: `${extractedText}\n`,
    })

    const data = mocks.source.create.mock.calls[0]?.[0].data as {
      extractedText: string
      metadata?: Record<string, unknown>
    }
    expect(data.extractedText).toBe(extractedText)
    expect(data.metadata).toMatchObject(websiteMetadata)
    expect(mocks.enqueue).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      sourceId: "new-source",
    })
  })

  it("keeps URL PDF page maps at the top level with website fields nested", async () => {
    const pdf = {
      schemaVersion: 1 as const,
      kind: "pdf" as const,
      pageCount: 1,
      visualPageCount: 0,
      method: "native" as const,
      ocrStatus: "not-needed" as const,
      ocrAttemptedPages: 0,
      ocrSucceededPages: 0,
      pages: [
        {
          pageNumber: 1,
          charOffset: 0,
          charCount: 9,
          method: "native" as const,
        },
      ],
    }
    const finalUrl = "https://example.com/report.pdf"
    rememberWebsiteExtraction({
      finalUrl,
      extractedText: "Page one",
      metadata: { ...websiteMetadata, finalUrl, pdf },
    })

    await createAndIndexSource({
      workspaceId: "ws-1",
      kind: SourceKind.WEBSITE,
      originalUrl: finalUrl,
      extractedText: "Page one",
    })

    const data = mocks.source.create.mock.calls[0]?.[0].data as {
      metadata: Record<string, unknown>
    }
    expect(data.metadata).toMatchObject({
      kind: "pdf",
      pageCount: 1,
      pages: pdf.pages,
      website: { finalUrl, pdf },
    })
  })
})

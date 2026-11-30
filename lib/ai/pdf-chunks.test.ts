import { describe, expect, it } from "vitest"

import {
  PDF_EXTRACTION_SCHEMA_VERSION,
  readPdfPagesFromSource,
  type PdfExtractionMetadata,
} from "@/lib/sources/pdf-metadata"
import { resolveCitations, type LabeledDocument } from "@/lib/ai/rag-chat"
import { splitPdfPagesIntoChunks } from "@/lib/ai/vector-store"

function metadataFor(
  pages: { pageNumber: number; text: string }[]
): PdfExtractionMetadata {
  let offset = 0
  const rows = pages.map((page) => {
    const charOffset = offset
    offset += page.text.length + 2
    return {
      pageNumber: page.pageNumber,
      charCount: page.text.length,
      charOffset,
      method: "native" as const,
    }
  })

  return {
    schemaVersion: PDF_EXTRACTION_SCHEMA_VERSION,
    kind: "pdf",
    pageCount: pages.length,
    visualPageCount: 0,
    method: "native",
    ocrStatus: "not-needed",
    ocrAttemptedPages: 0,
    ocrSucceededPages: 0,
    pages: rows,
  }
}

describe("PDF page reconstruction", () => {
  it("rebuilds page text from compact char offsets", () => {
    const pages = [
      { pageNumber: 1, text: "First page content" },
      { pageNumber: 4, text: "Fourth page content" },
    ]
    const text = pages.map((page) => page.text).join("\n\n")

    expect(readPdfPagesFromSource(text, metadataFor(pages))).toEqual(pages)
  })

  it("falls back cleanly for legacy or unrelated metadata", () => {
    expect(readPdfPagesFromSource("Some text", null)).toBeNull()
    expect(readPdfPagesFromSource("Some text", { kind: "youtube", videoId: "abc" })).toBeNull()
    expect(readPdfPagesFromSource("Some text", { ...metadataFor([{ pageNumber: 1, text: "Other" }]), schemaVersion: 99 })).toBeNull()
  })
})

describe("page-aware chunk metadata", () => {
  it("keeps chunks inside a page and attaches pageNumber", async () => {
    const firstPage = Array.from({ length: 90 }, (_, i) => `ALPHA line ${i} with repeated words`).join("\n")
    const secondPage = Array.from({ length: 90 }, (_, i) => `BETA line ${i} with repeated words`).join("\n")
    const chunks = await splitPdfPagesIntoChunks([
      { pageNumber: 2, text: firstPage },
      { pageNumber: 5, text: secondPage },
    ])

    expect(chunks.length).toBeGreaterThan(2)
    expect(chunks.every((chunk) => typeof chunk.pageNumber === "number")).toBe(true)
    expect(new Set(chunks.map((chunk) => chunk.pageNumber))).toEqual(new Set([2, 5]))
    expect(chunks.some((chunk) => chunk.text.includes("ALPHA") && chunk.text.includes("BETA"))).toBe(false)
  })

  it("propagates pageNumber into citations without breaking video citations", () => {
    const base = {
      id: "src-1_0",
      sourceId: "src-1",
      sourceTitle: "Annual report",
      chunkIndex: 3,
      excerpt: "Revenue grew 12%",
      score: 0.9,
      text: "Revenue grew 12%",
    }
    const documents: LabeledDocument[] = [
      { ...base, refId: "S1", pageNumber: 7 },
      {
        ...base,
        refId: "S2",
        kind: "YOUTUBE",
        startSeconds: 65,
        endSeconds: 70,
        videoId: "abc123",
        url: "https://www.youtube.com/watch?v=abc123",
      },
      {
        ...base,
        refId: "S3",
        sectionTitle: "Configuration",
        pageTitle: "Setup guide",
        url: "https://example.com/docs/setup#configuration",
      },
    ]

    const citations = resolveCitations(["S1", "S2", "S3"], documents)

    expect(citations[0]!.pageNumber).toBe(7)
    expect(citations[0]!.url).toBeUndefined()
    expect(citations[2]!.sectionTitle).toBe("Configuration")
    expect(citations[2]!.pageTitle).toBe("Setup guide")
    expect(citations[2]!.sourceUrl).toBe("https://example.com/docs/setup#configuration")
    expect(citations[1]!.startSeconds).toBe(65)
    expect(citations[1]!.url).toBe("https://www.youtube.com/watch?v=abc123&t=65s")
    expect(citations[1]!.pageNumber).toBeUndefined()
  })
})

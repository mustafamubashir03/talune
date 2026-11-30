import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { PDF_EXTRACTION_SCHEMA_VERSION } from "@/lib/sources/pdf-metadata"

const { scrape, extractPdfDocument, assertPublicHttpUrl } = vi.hoisted(() => ({
  scrape: vi.fn(),
  extractPdfDocument: vi.fn(),
  assertPublicHttpUrl: vi.fn(async (value: string) => new URL(value)),
}))

vi.mock("firecrawl", () => ({
  default: vi.fn(function () {
    return { scrape }
  }),
}))
vi.mock("./pdf", () => ({ extractPdfDocument }))
vi.mock("./url-safety", () => ({ assertPublicHttpUrl }))

import { fetchWebsiteContent } from "@/lib/sources/extract/website"

const fetchMock = vi.fn()

function htmlResponse(body: string) {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  })
}

describe("fetchWebsiteContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.FIRECRAWL_API_KEY = "test-key-not-a-secret"
    assertPublicHttpUrl.mockImplementation(async (value: string) => new URL(value))
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.FIRECRAWL_API_KEY
  })

  it("reports permanent Firecrawl auth/quota failures instead of hiding them behind a fallback", async () => {
    for (const failure of [
      { status: 401, message: "Invalid API key" },
      { status: 402, message: "billing required" },
      { status: 429, message: "quota exhausted" },
    ]) {
      scrape.mockRejectedValueOnce(
        Object.assign(new Error(failure.message), { status: failure.status })
      )
      await expect(fetchWebsiteContent("https://example.com/doc")).rejects.toThrow(
        /Check the Firecrawl API configuration/
      )
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("falls back to direct HTML and records a diagnostic for transient Firecrawl failures", async () => {
    scrape.mockRejectedValueOnce(
      Object.assign(new Error("upstream timeout"), { status: 503 })
    )
    fetchMock.mockResolvedValueOnce(
      htmlResponse(`
        <html><body><main>
          <h1>Release notes</h1>
          <p>Version two is available.</p>
        </main></body></html>
      `)
    )

    const result = await fetchWebsiteContent("https://example.com/notes")

    expect(result.strategy).toBe("direct-html")
    expect(result.text).toContain("# Release notes")
    expect(result.metadata.headings).toEqual(["Release notes"])
    expect(result.metadata.diagnostics.join(" ")).toMatch(/used direct fetching/)
    expect(result.metadata.finalUrl).toBe("https://example.com/notes")
  })

  it("enforces the raw body limit while streaming and cancels the reader", async () => {
    scrape.mockRejectedValueOnce(new Error("network unavailable"))
    const cancels = vi.fn()
    const chunk = new TextEncoder().encode("x".repeat(1024 * 1024))
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 13; i += 1) controller.enqueue(chunk)
        // Leave the stream open so reader.cancel() reaches the source.
      },
      cancel: cancels,
    })
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "text/html" }),
      body,
    })

    await expect(fetchWebsiteContent("https://example.com/huge")).rejects.toThrow(
      /byte limit\)|exceeded/
    )
    expect(cancels).toHaveBeenCalledTimes(1)
  })

  it("extracts URL-hosted PDFs with page metadata nested under website provenance", async () => {
    scrape.mockRejectedValueOnce(new Error("no markdown returned"))
    const pdfMetadata = {
      schemaVersion: PDF_EXTRACTION_SCHEMA_VERSION,
      kind: "pdf" as const,
      pageCount: 2,
      visualPageCount: 0,
      method: "native" as const,
      ocrStatus: "not-needed" as const,
      ocrAttemptedPages: 0,
      ocrSucceededPages: 0,
      pages: [
        {
          pageNumber: 1,
          charOffset: 0,
          charCount: 11,
          method: "native" as const,
        },
        {
          pageNumber: 2,
          charOffset: 13,
          charCount: 11,
          method: "native" as const,
        },
      ],
    }
    extractPdfDocument.mockResolvedValueOnce({
      text: "Page one\n\nPage two",
      pages: [
        { pageNumber: 1, text: "Page one" },
        { pageNumber: 2, text: "Page two" },
      ],
      pageCount: 2,
      metadata: pdfMetadata,
    })
    fetchMock.mockResolvedValueOnce(
      new Response("pdf bytes", {
        status: 200,
        headers: { "content-type": "application/pdf" },
      })
    )

    const result = await fetchWebsiteContent("https://example.com/report.pdf")

    expect(result.strategy).toBe("direct-pdf")
    expect(result.text).toContain("Page one")
    expect(result.metadata.pdf).toEqual(pdfMetadata)
    expect(result.metadata.finalUrl).toBe("https://example.com/report.pdf")
    expect(result.metadata.kind).toBe("website")
  })
})

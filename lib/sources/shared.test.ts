import { beforeEach, describe, expect, it } from "vitest"

import { MAX_PASTED_TEXT_LENGTH } from "@/lib/sources/constants"
import {
  normalizeExtractedText,
  normalizePastedText,
  readWebsiteMetadata,
  rememberWebsiteExtraction,
  takeWebsiteExtractionMetadata,
  type WebsiteExtractionMetadata,
} from "@/lib/sources/shared"

const websiteMetadata: WebsiteExtractionMetadata = {
  schemaVersion: 1,
  kind: "website",
  finalUrl: "https://example.com/docs",
  pageTitle: "Docs",
  strategy: "direct-html",
  headings: ["Docs"],
  links: [],
  diagnostics: [],
}

describe("normalizeExtractedText", () => {
  beforeEach(() => {
    // The metadata registry is module state; each test starts from a known point.
    takeWebsiteExtractionMetadata({
      originalUrl: websiteMetadata.finalUrl,
      extractedText: "Docs",
    })
  })

  it("normalizes whitespace without a pre-chunk character limit", () => {
    const text = `${"Long section of readable content.\n".repeat(20_000)}   `
    const normalized = normalizeExtractedText(text)

    expect(normalized.length).toBeGreaterThan(500_000)
    expect(normalized.endsWith("content.")).toBe(true)
    expect(normalized).not.toContain("\r")
    expect(normalized).not.toContain("\u00a0")
  })

  it("still rejects empty extractions", () => {
    expect(() => normalizeExtractedText(" \n\t ")).toThrow("No selectable text found")
  })

  it("caps only user-authored pasted text", () => {
    const pasted = "a".repeat(MAX_PASTED_TEXT_LENGTH + 1)
    expect(() => normalizePastedText(pasted)).toThrow(/Pasted text is longer/)

    const websiteLength = normalizeExtractedText("b".repeat(MAX_PASTED_TEXT_LENGTH + 1))
    expect(websiteLength.length).toBe(MAX_PASTED_TEXT_LENGTH + 1)
  })
})

describe("website extraction metadata handoff", () => {
  it("hands metadata to the source being created and consumes it once", () => {
    rememberWebsiteExtraction({
      finalUrl: websiteMetadata.finalUrl,
      extractedText: "Docs\nBody",
      metadata: websiteMetadata,
    })

    expect(
      takeWebsiteExtractionMetadata({
        originalUrl: websiteMetadata.finalUrl,
        extractedText: "Docs\nBody",
      })
    ).toEqual(websiteMetadata)
    expect(
      takeWebsiteExtractionMetadata({
        originalUrl: websiteMetadata.finalUrl,
        extractedText: "Docs\nBody",
      })
    ).toBeNull()
  })

  it("matches the URL even when normalization trims a trailing newline", () => {
    rememberWebsiteExtraction({
      finalUrl: websiteMetadata.finalUrl,
      extractedText: "Docs\nBody",
      metadata: websiteMetadata,
    })

    expect(
      takeWebsiteExtractionMetadata({
        originalUrl: websiteMetadata.finalUrl,
        extractedText: "Docs\nBody\n",
      })
    ).toEqual(websiteMetadata)
  })

  it("reads nested and top-level website metadata safely", () => {
    expect(readWebsiteMetadata({ website: websiteMetadata })).toEqual(websiteMetadata)
    expect(readWebsiteMetadata(websiteMetadata)).toEqual(websiteMetadata)
    expect(readWebsiteMetadata({ kind: "youtube", videoId: "abc" })).toBeNull()
  })
})

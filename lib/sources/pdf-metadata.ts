/**
 * Compact, serializable PDF page metadata.
 *
 * This is deliberately metadata only: it never stores source bytes or a second
 * copy of the extracted text. `charOffset`/`charCount` let the embedding job
 * reconstruct page boundaries from the single stored `extractedText` value.
 */

export const PDF_EXTRACTION_SCHEMA_VERSION = 1

export type PdfPageExtractionMethod = "native" | "ocr" | "hybrid" | "empty"
export type PdfOverallExtractionMethod = "native" | "ocr" | "hybrid"
export type PdfOcrStatus = "not-needed" | "completed" | "partial" | "failed"

export type PdfPageMetadata = {
  pageNumber: number
  /** Length of this page's normalized text inside `extractedText`. */
  charCount: number
  /** Start index of this page's text inside `extractedText`. */
  charOffset: number
  method: PdfPageExtractionMethod
  /** tesseract.js confidence (0-100) when OCR succeeded for this page. */
  ocrConfidence?: number
}

export type PdfExtractionMetadata = {
  schemaVersion: typeof PDF_EXTRACTION_SCHEMA_VERSION
  kind: "pdf"
  pageCount: number
  /** Text-poor pages that showed visual/image drawing operations. */
  visualPageCount: number
  method: PdfOverallExtractionMethod
  ocrStatus: PdfOcrStatus
  ocrAttemptedPages: number
  ocrSucceededPages: number
  pages: PdfPageMetadata[]
}

export type PdfChunkPage = {
  pageNumber: number
  text: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isExtractionMethod(value: unknown): value is PdfPageExtractionMethod {
  return value === "native" || value === "ocr" || value === "hybrid" || value === "empty"
}

function isOcrStatus(value: unknown): value is PdfOcrStatus {
  return (
    value === "not-needed" ||
    value === "completed" ||
    value === "partial" ||
    value === "failed"
  )
}

/** Guards against treating unrelated source metadata (e.g. YouTube) as PDF. */
export function isPdfExtractionMetadata(value: unknown): value is PdfExtractionMetadata {
  if (!isRecord(value)) return false
  if (value.kind !== "pdf") return false
  if (value.schemaVersion !== PDF_EXTRACTION_SCHEMA_VERSION) return false
  if (!Array.isArray(value.pages)) return false
  if (!Number.isInteger(value.pageCount) || !Number.isInteger(value.visualPageCount)) return false
  if (!isOcrStatus(value.ocrStatus)) return false

  return value.pages.every((page) => {
    if (!isRecord(page)) return false
    return (
      Number.isInteger(page.pageNumber) &&
      Number.isInteger(page.charOffset) &&
      Number.isInteger(page.charCount) &&
      (page.charCount as number) >= 0 &&
      (page.charOffset as number) >= 0 &&
      isExtractionMethod(page.method)
    )
  })
}

/**
 * Rebuild page text from `extractedText` using persisted offsets.
 * Returns null for legacy/unknown metadata so callers can fall back to the
 * original whole-document splitter.
 */
export function readPdfPagesFromSource(
  extractedText: string,
  metadata: unknown
): PdfChunkPage[] | null {
  if (!isPdfExtractionMetadata(metadata) || !extractedText.trim()) return null

  const pages: PdfChunkPage[] = []
  for (const page of metadata.pages) {
    if (page.charCount === 0) continue

    const end = page.charOffset + page.charCount
    if (end > extractedText.length) return null

    const text = extractedText.slice(page.charOffset, end).trim()
    if (text) pages.push({ pageNumber: page.pageNumber, text })
  }

  return pages.length > 0 ? pages : null
}

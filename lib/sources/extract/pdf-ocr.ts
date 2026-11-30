import { existsSync } from "node:fs"
import path from "node:path"

import type { PdfChunkPage } from "@/lib/sources/pdf-metadata"
import { normalizeTextWhitespace } from "@/lib/sources/shared"

/**
 * OCR is intentionally conservative: it only runs on text-poor pages that also
 * show visual drawing activity, and never on more than OCR_MAX_PAGES pages.
 */
export const OCR_MAX_PAGES = 10
export const OCR_MIN_PAGE_CHARS = 40
export const OCR_MIN_VISUAL_OPERATIONS = 8

export type PageVisualSignals = {
  hasImage: boolean
  operationCount: number
}

/**
 * Returns local traineddata options when the checked-in English data is
 * available, so OCR needs no network access. Falls back to tesseract.js' own
 * resolver when it isn't.
 */
export function ocrLanguageOptions() {
  const configured = process.env.OCR_LANG_PATH?.trim()
  const localTrainedDataPath = path.resolve(process.cwd(), "eng.traineddata")
  const langPath = configured || path.dirname(localTrainedDataPath)

  if (!existsSync(/* turbopackIgnore: true */ langPath)) return {}

  const plainData = path.join(langPath, "eng.traineddata")
  const gzippedData = `${plainData}.gz`
  const hasPlainData = existsSync(/* turbopackIgnore: true */ plainData)
  const hasGzippedData = existsSync(/* turbopackIgnore: true */ gzippedData)
  if (!hasPlainData && !hasGzippedData) return {}

  return { langPath, gzip: !hasPlainData && hasGzippedData }
}

export function isOcrCandidate(text: string, signals: PageVisualSignals) {
  if (normalizeTextWhitespace(text).length >= OCR_MIN_PAGE_CHARS) return false
  return signals.hasImage || signals.operationCount >= OCR_MIN_VISUAL_OPERATIONS
}

/** Page numbers (1-based) worth OCR-ing, limited by the hard page cap. */
export function selectOcrPages(
  pages: PdfChunkPage[],
  signalsByPage: ReadonlyMap<number, PageVisualSignals>
) {
  return pages
    .filter((page) => isOcrCandidate(page.text, signalsByPage.get(page.pageNumber) ?? { hasImage: false, operationCount: 0 }))
    .slice(0, OCR_MAX_PAGES)
    .map((page) => page.pageNumber)
}

function tokens(value: string) {
  return value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
}

/**
 * Drops OCR lines already present in native text (exact or near-exact).
 * Keeps genuinely new OCR content such as labels inside scanned figures.
 */
export function deduplicateOcrText(nativeText: string, ocrText: string) {
  const ocr = normalizeTextWhitespace(ocrText)
  if (!ocr) return ""

  const native = normalizeTextWhitespace(nativeText).toLowerCase()
  if (!native) return ocr

  const nativeTokens = new Set(tokens(native))
  const kept = ocr
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => {
      const normalized = line.toLowerCase().replace(/\s+/g, " ")
      if (normalized.length < 4) return false
      if (native.includes(normalized)) return false

      const lineTokens = tokens(line)
      if (lineTokens.length < 4) return true
      const overlap = lineTokens.filter((token) => nativeTokens.has(token)).length / lineTokens.length
      return overlap < 0.9
    })

  return kept.join("\n")
}


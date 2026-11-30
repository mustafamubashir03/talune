import { createWorker } from "tesseract.js"
import {
  definePDFJSModule,
  extractText,
  getDocumentProxy,
  getResolvedPDFJS,
  renderPageAsImage,
} from "unpdf"

import {
  OCR_MIN_PAGE_CHARS,
  deduplicateOcrText,
  ocrLanguageOptions,
  selectOcrPages,
  type PageVisualSignals,
} from "./pdf-ocr"
import {
  PDF_EXTRACTION_SCHEMA_VERSION,
  type PdfExtractionMetadata,
  type PdfOcrStatus,
  type PdfOverallExtractionMethod,
  type PdfPageExtractionMethod,
} from "@/lib/sources/pdf-metadata"
import { normalizeTextWhitespace } from "@/lib/sources/shared"

type PdfProxy = Awaited<ReturnType<typeof getDocumentProxy>>
type OcrWorker = Awaited<ReturnType<typeof createWorker>>

/** OCR is bounded even for very long scanned documents. */
const OCR_SCALE = 2

export type PdfPageExtraction = {
  pageNumber: number
  text: string
}

export type PdfExtraction = {
  text: string
  pages: PdfPageExtraction[]
  pageCount: number
  metadata: PdfExtractionMetadata
}

type OcrPageResult = {
  pageNumber: number
  text: string
  confidence?: number
}

let pdfjsModule: Promise<void> | undefined

/**
 * unpdf needs the Node-compatible pdfjs-dist build before PDF extraction.
 * Publishing the worker on `globalThis` lets pdf.js use it directly instead
 * of resolving a `workerSrc` path relative to a bundled server chunk.
 */
function ensurePdfJsModule() {
  if (!pdfjsModule) {
    pdfjsModule = (async () => {
      const worker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs")
      const globalWithWorker = globalThis as typeof globalThis & {
        pdfjsWorker?: unknown
      }
      globalWithWorker.pdfjsWorker = worker
      await definePDFJSModule(
        () => import("pdfjs-dist/legacy/build/pdf.mjs")
      )
    })().catch((error: unknown) => {
      pdfjsModule = undefined
      throw error
    })
  }

  return pdfjsModule
}

/**
 * Detect pages that are visually busy but text-poor. Operator lists are cheap
 * compared with rasterizing, and tell us whether OCR could recover anything.
 * Failures here never block native extraction.
 */
async function detectVisualSignals(
  pdf: PdfProxy,
  pageNumbers: number[]
): Promise<Map<number, PageVisualSignals>> {
  const signals = new Map<number, PageVisualSignals>()
  if (pageNumbers.length === 0) return signals

  let imageOps: Set<number>
  try {
    const pdfjs = await getResolvedPDFJS()
    imageOps = new Set<number>([
      pdfjs.OPS.paintImageXObject,
      pdfjs.OPS.paintInlineImageXObject,
      pdfjs.OPS.paintInlineImageXObjectGroup,
      pdfjs.OPS.paintImageXObjectRepeat,
      pdfjs.OPS.paintImageMaskXObject,
      pdfjs.OPS.paintImageMaskXObjectGroup,
      pdfjs.OPS.paintSolidColorImageMask,
    ])
  } catch {
    // Without OPS constants we can still fall back to operation volume.
    imageOps = new Set<number>()
  }

  for (const pageNumber of pageNumbers) {
    try {
      const page = await pdf.getPage(pageNumber)
      const operatorList = await page.getOperatorList()
      signals.set(pageNumber, {
        hasImage: operatorList.fnArray.some((fn) => imageOps.has(fn)),
        operationCount: operatorList.fnArray.length,
      })
      page.cleanup?.()
    } catch {
      signals.set(pageNumber, { hasImage: false, operationCount: 0 })
    }
  }

  return signals
}

/**
 * OCR with the already-installed tesseract.js worker. Every page failure is
 * captured per page and the caller keeps whatever native text it has.
 * Uses the checked-in `eng.traineddata` when available (no network needed).
 */
async function ocrPages(
  pdf: PdfProxy,
  pageNumbers: number[]
): Promise<Map<number, OcrPageResult>> {
  const results = new Map<number, OcrPageResult>()
  if (pageNumbers.length === 0) return results

  let worker: OcrWorker | undefined
  try {
    worker = await createWorker("eng", undefined, ocrLanguageOptions())
  } catch {
    // Never fail ingestion because the OCR worker could not start.
  }

  try {
    for (const pageNumber of pageNumbers) {
      if (!worker) {
        results.set(pageNumber, { pageNumber, text: "" })
        continue
      }

      try {
        const image = await renderPageAsImage(pdf, pageNumber, {
          canvasImport: () => import("@napi-rs/canvas"),
          scale: OCR_SCALE,
        })
        const result = await worker.recognize(Buffer.from(image))
        const confidence = result.data.confidence
        results.set(pageNumber, {
          pageNumber,
          text: normalizeTextWhitespace(result.data.text ?? ""),
          ...(typeof confidence === "number" && Number.isFinite(confidence)
            ? { confidence: Math.round(confidence) }
            : {}),
        })
      } catch {
        results.set(pageNumber, { pageNumber, text: "" })
      }
    }
  } finally {
    if (worker) {
      try {
        await worker.terminate()
      } catch {
        // Termination failure does not invalidate any recovered text.
      }
    }
  }

  return results
}

/**
 * Extract a PDF with page boundaries intact. Text is stored once, with page
 * offsets in metadata so chunking can attach the right page number later.
 */
export async function extractPdfDocument(
  buffer: ArrayBuffer
): Promise<PdfExtraction> {
  await ensurePdfJsModule()

  const data = new Uint8Array(buffer)
  const pdf = await getDocumentProxy(data)
  const { totalPages, text } = await extractText(pdf, { mergePages: false })
  const nativePages = (Array.isArray(text) ? text : [text]).map((value, index) => ({
    pageNumber: index + 1,
    text: normalizeTextWhitespace(value ?? ""),
  }))
  const pageCount = Math.max(totalPages || 0, nativePages.length)

  // Only text-poor pages are inspected for visual content. This keeps
  // ordinary text PDFs (including short ones) on the native path.
  const lowTextPages = nativePages.filter(
    (page) => page.text.length < OCR_MIN_PAGE_CHARS
  )
  const visualSignals = await detectVisualSignals(
    pdf,
    lowTextPages.map((page) => page.pageNumber)
  )
  const ocrPageNumbers = selectOcrPages(nativePages, visualSignals)
  const ocrResults = await ocrPages(pdf, ocrPageNumbers)

  const succeededPages = [...ocrResults.values()].filter((result) => result.text.length > 0).length
  const failedPages = ocrPageNumbers.length - succeededPages
  let ocrStatus: PdfOcrStatus = "not-needed"
  if (ocrPageNumbers.length > 0) {
    if (succeededPages === 0) ocrStatus = "failed"
    else if (failedPages > 0) ocrStatus = "partial"
    else ocrStatus = "completed"
  }

  const builtPages: Array<{
    pageNumber: number
    text: string
    method: PdfPageExtractionMethod
    charCount: number
    charOffset: number
    ocrConfidence?: number
  }> = []

  let textWithPages = ""
  for (const page of nativePages) {
    const ocrResult = ocrResults.get(page.pageNumber)
    const ocrAddition = ocrResult?.text
      ? deduplicateOcrText(page.text, ocrResult.text)
      : ""
    const pageText = [page.text, ocrAddition].filter(Boolean).join("\n\n")

    const method: PdfPageExtractionMethod = !pageText
      ? "empty"
      : !page.text
        ? "ocr"
        : !ocrAddition
          ? "native"
          : "hybrid"

    if (!pageText) continue

    if (textWithPages) textWithPages += "\n\n"
    const charOffset = textWithPages.length
    textWithPages += pageText

    builtPages.push({
      pageNumber: page.pageNumber,
      text: pageText,
      method,
      charCount: pageText.length,
      charOffset,
      ...(method !== "native" && typeof ocrResult?.confidence === "number"
        ? { ocrConfidence: ocrResult.confidence }
        : {}),
    })
  }

  const hasOcr = builtPages.some(
    (page) => page.method === "ocr" || page.method === "hybrid"
  )
  const hasNative = builtPages.some(
    (page) => page.method === "native" || page.method === "hybrid"
  )
  const method: PdfOverallExtractionMethod =
    hasOcr && hasNative ? "hybrid" : hasOcr ? "ocr" : "native"

  return {
    text: normalizeTextWhitespace(textWithPages),
    pages: builtPages.map(({ pageNumber, text: pageText }) => ({
      pageNumber,
      text: pageText,
    })),
    pageCount,
    metadata: {
      schemaVersion: PDF_EXTRACTION_SCHEMA_VERSION,
      kind: "pdf",
      pageCount,
      visualPageCount: ocrPageNumbers.length,
      method,
      ocrStatus,
      ocrAttemptedPages: ocrPageNumbers.length,
      ocrSucceededPages: succeededPages,
      pages: builtPages.map(
        ({ pageNumber, charCount, charOffset, method: pageMethod, ocrConfidence }) => ({
          pageNumber,
          charCount,
          charOffset,
          method: pageMethod,
          ...(typeof ocrConfidence === "number" ? { ocrConfidence } : {}),
        })
      ),
    },
  }
}

/** Backwards-compatible text-only wrapper. */
export async function extractPdfText(buffer: ArrayBuffer): Promise<string> {
  return (await extractPdfDocument(buffer)).text
}

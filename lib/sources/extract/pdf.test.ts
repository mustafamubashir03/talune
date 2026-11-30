import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("pdfjs-dist/legacy/build/pdf.worker.mjs", () => ({}))
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({}))
vi.mock("unpdf", () => ({
  definePDFJSModule: vi.fn().mockResolvedValue(undefined),
  extractText: vi.fn(),
  getDocumentProxy: vi.fn(),
  getResolvedPDFJS: vi.fn(),
  renderPageAsImage: vi.fn(),
}))
vi.mock("tesseract.js", () => ({ createWorker: vi.fn() }))

import { createWorker } from "tesseract.js"
import {
  extractText,
  getDocumentProxy,
  getResolvedPDFJS,
  renderPageAsImage,
} from "unpdf"

import {
  deduplicateOcrText,
  isOcrCandidate,
  selectOcrPages,
} from "@/lib/sources/extract/pdf-ocr"
import {
  extractPdfDocument,
  extractPdfText,
} from "@/lib/sources/extract/pdf"

const IMAGE_OP = 42

function mockProxy(operatorLists: number[][]) {
  const cleanup = vi.fn()
  const getPage = vi.fn(async (pageNumber: number) => ({
    getOperatorList: async () => ({
      fnArray: operatorLists[pageNumber - 1] ?? [],
      argsArray: [],
    }),
    cleanup,
  }))
  return { getPage } as never
}

function mockOcrWorker(
  recognition: string,
  confidence = 87,
  terminate = vi.fn().mockResolvedValue(undefined)
) {
  const recognize = vi.fn().mockResolvedValue({ data: { text: recognition, confidence } })
  vi.mocked(createWorker).mockResolvedValue({ recognize, terminate } as never)
  return { recognize, terminate }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getDocumentProxy).mockResolvedValue(mockProxy([]))
  vi.mocked(getResolvedPDFJS).mockResolvedValue({
    OPS: {
      paintImageXObject: IMAGE_OP,
      paintInlineImageXObject: 43,
      paintInlineImageXObjectGroup: 44,
      paintImageXObjectRepeat: 45,
      paintImageMaskXObject: 46,
      paintImageMaskXObjectGroup: 47,
      paintSolidColorImageMask: 48,
    },
  } as never)
  vi.mocked(renderPageAsImage).mockResolvedValue(new ArrayBuffer(8) as never)
  vi.mocked(extractText).mockResolvedValue({ totalPages: 0, text: [""] } as never)
})

describe("page-aware PDF extraction", () => {
  it("keeps native page boundaries and skips OCR for text pages", async () => {
    const pages = [
      "First page has plenty of selectable text and does not need any OCR at all.",
      "Second page also has plenty of selectable text and should stay untouched.",
      "Third page completes this ordinary text-only PDF without image operations.",
    ]
    vi.mocked(extractText).mockResolvedValue({ totalPages: 3, text: pages } as never)

    const result = await extractPdfDocument(new ArrayBuffer(8))

    expect(result.pageCount).toBe(3)
    expect(result.pages.map((page) => page.pageNumber)).toEqual([1, 2, 3])
    expect(result.text).toBe(pages.join("\n\n"))
    expect(result.metadata.pages.map((page) => page.charOffset)).toEqual([
      0,
      pages[0]!.length + 2,
      pages[0]!.length + 2 + pages[1]!.length + 2,
    ])
    expect(result.metadata.method).toBe("native")
    expect(result.metadata.ocrStatus).toBe("not-needed")
    expect(result.metadata.visualPageCount).toBe(0)
    expect(createWorker).not.toHaveBeenCalled()

    expect(await extractPdfText(new ArrayBuffer(8))).toBe(result.text)
  })

  it("OCRs only an image-only page, dedupes native text and records confidence", async () => {
    vi.mocked(getDocumentProxy).mockResolvedValue(
      mockProxy([[IMAGE_OP, 7, 8], []])
    )
    vi.mocked(extractText).mockResolvedValue({
      totalPages: 2,
      text: ["Scan header", "A normal second page with enough selectable text to skip OCR."],
    } as never)
    const worker = mockOcrWorker("Scan header\nFigure caption: revenue up", 91)

    const result = await extractPdfDocument(new ArrayBuffer(8))

    expect(renderPageAsImage).toHaveBeenCalledTimes(1)
    expect(result.pages[0]!.text).toContain("Figure caption: revenue up")
    expect(result.pages[0]!.text.match(/Scan header/g)).toHaveLength(1)
    expect(result.metadata.pages[0]!.method).toBe("hybrid")
    expect(result.metadata.pages[0]!.ocrConfidence).toBe(91)
    expect(result.metadata.pages[1]!.method).toBe("native")
    expect(result.metadata.ocrStatus).toBe("completed")
    expect(result.metadata.visualPageCount).toBe(1)
    expect(worker.terminate).toHaveBeenCalled()
  })

  it("keeps native text when OCR fails instead of throwing", async () => {
    vi.mocked(getDocumentProxy).mockResolvedValue(mockProxy([[IMAGE_OP], []]))
    vi.mocked(extractText).mockResolvedValue({
      totalPages: 2,
      text: ["Scanned title", "A normal second page with enough selectable text to skip OCR."],
    } as never)
    const recognize = vi.fn().mockRejectedValue(new Error("worker down"))
    const terminate = vi.fn().mockResolvedValue(undefined)
    vi.mocked(createWorker).mockResolvedValue({ recognize, terminate } as never)

    const result = await extractPdfDocument(new ArrayBuffer(8))

    expect(result.text).toContain("Scanned title")
    expect(result.metadata.ocrStatus).toBe("failed")
    expect(result.metadata.ocrSucceededPages).toBe(0)
    expect(terminate).toHaveBeenCalled()
  })
})

describe("OCR page selection and dedupe", () => {
  it("uses conservative page signals and a hard cap", () => {
    expect(isOcrCandidate("Short", { hasImage: true, operationCount: 1 })).toBe(true)
    expect(isOcrCandidate("Short", { hasImage: false, operationCount: 2 })).toBe(false)
    expect(isOcrCandidate("x".repeat(45), { hasImage: true, operationCount: 20 })).toBe(false)

    const pages = Array.from({ length: 12 }, (_, index) => ({
      pageNumber: index + 1,
      text: "Short caption",
    }))
    const signals = new Map(pages.map((page) => [page.pageNumber, { hasImage: true, operationCount: 1 }]))
    expect(selectOcrPages(pages, signals)).toHaveLength(10)
  })

  it("drops native text already recovered by OCR", () => {
    const native = "The quarterly revenue was 42 million dollars."
    const ocr = "The quarterly revenue was 42 million dollars.\nFigure 1: regional growth"
    expect(deduplicateOcrText(native, ocr)).toBe("Figure 1: regional growth")
    expect(deduplicateOcrText("", "Fresh scanned text")).toBe("Fresh scanned text")
  })
})

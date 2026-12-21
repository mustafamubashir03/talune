import mammoth from "mammoth"

import {
  CONTENT_TYPE_BY_EXTENSION,
  TEXT_FILE_EXTENSIONS,
  extensionOf,
  normalizeExtractedText,
} from "@/lib/sources/shared"

import { htmlToText } from "./html"
import { extractPdfDocument } from "./pdf"
import type { PdfExtractionMetadata } from "@/lib/sources/pdf-metadata"

export type ExtractedFile = {
  fileName: string
  mimeType: string
  fileSize: number
  text: string
  /** Present for PDFs; never contains source bytes or duplicate page text. */
  metadata?: PdfExtractionMetadata
}

export async function extractFile(file: File): Promise<ExtractedFile> {
  const extension = extensionOf(file.name)
  const buffer = await file.arrayBuffer()
  let text: string
  let metadata: PdfExtractionMetadata | undefined

  if (extension === "pdf") {
    const pdf = await extractPdfDocument(buffer)
    text = pdf.text
    metadata = pdf.metadata
  } else if (extension === "docx") {
    const result = await mammoth.extractRawText({ buffer: Buffer.from(buffer) })
    text = result.value
  } else if (TEXT_FILE_EXTENSIONS.has(extension)) {
    const raw = new TextDecoder("utf-8").decode(buffer)
    text =
      extension === "html" || extension === "htm"
        ? htmlToText(raw).text
        : raw
  } else {
    throw new Error(`${file.name} isn’t a supported file type.`)
  }

  return {
    fileName: file.name,
    mimeType: CONTENT_TYPE_BY_EXTENSION[extension] ?? "application/octet-stream",
    fileSize: file.size,
    text: normalizeExtractedText(text),
    ...(metadata ? { metadata } : {}),
  }
}

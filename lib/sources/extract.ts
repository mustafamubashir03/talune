/**
 * Public extraction facade. File, HTML, URL-safety, and website fetching live
 * in focused modules so routes and services depend on one stable API.
 */
export type { ExtractedFile } from "./extract/file"
export type { ExtractedWebsite } from "./extract/website"
export type {
  WebsiteExtractionMetadata,
  WebsiteExtractionStrategy,
  WebsiteLink,
} from "@/lib/sources/shared"
export type { PdfExtraction, PdfPageExtraction } from "./extract/pdf"
export type { PdfExtractionMetadata } from "./pdf-metadata"

export { extractFile } from "./extract/file"
export { htmlToText } from "./extract/html"
export { extractPdfDocument, extractPdfText } from "./extract/pdf"
export { assertPublicHttpUrl } from "./extract/url-safety"
export { fetchWebsiteContent } from "./extract/website"

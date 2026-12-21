/**
 * Explicit abuse guards. None of these is a pre-chunk character limit:
 * extracted pages/documents are chunked and indexed, so length alone must
 * never fail ingestion before chunking.
 */

/** Pasted notes are user-authored and stay small enough for a single API body. */
export const MAX_PASTED_TEXT_LENGTH = 50_000

/**
 * Upper bound used by the pasted-text API schema and by legacy flattened
 * transcripts. This is deliberately NOT enforced by `normalizeExtractedText`:
 * websites, uploads and long documents are split into chunks before embedding.
 */
export const MAX_EXTRACTED_TEXT_LENGTH = 2_000_000

export const MAX_UPLOAD_FILE_BYTES = 20 * 1024 * 1024
export const MAX_UPLOAD_TOTAL_BYTES = 60 * 1024 * 1024
export const MAX_UPLOAD_FILES = 30

/** Direct-upload objects are temporary until completion is verified. */
export const UPLOAD_SESSION_TTL_MS = 15 * 60_000
export const UPLOAD_OBJECT_TTL_MS = 6 * 60 * 60_000
/** Budget held for an unfinished batch; expired holds are swept. */
export const UPLOAD_RESERVATION_TTL_MS = 60 * 60_000

/** Raw HTTP response body guard for server-side website fetching. */
export const MAX_WEBSITE_BYTES = 12 * 1024 * 1024

export function websiteTooLargeMessage(bytes?: number) {
  const size = typeof bytes === "number"
    ? `${bytes.toLocaleString()} bytes`
    : `${MAX_WEBSITE_BYTES.toLocaleString()} bytes`
  return `This page response exceeded ${size} (${MAX_WEBSITE_BYTES.toLocaleString()} byte limit). Try a more specific URL or a narrower page scope.`
}

export const SUPPORTED_FILE_EXTENSIONS = [
  "pdf",
  "docx",
  "txt",
  "md",
  "markdown",
  "csv",
  "json",
  "xml",
  "yaml",
  "yml",
  "html",
  "htm",
  "log",
] as const

export const FILE_INPUT_ACCEPT = SUPPORTED_FILE_EXTENSIONS.map(
  (extension) => `.${extension}`
).join(",")

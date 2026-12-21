import type { SourceKind, SourceStatus } from "@/generated/prisma/enums"
import {
  MAX_PASTED_TEXT_LENGTH,
  SUPPORTED_FILE_EXTENSIONS,
} from "@/lib/sources/constants"
import { getHost } from "@/lib/format"

import type { PdfExtractionMetadata } from "./pdf-metadata"

export function sourceStatusLabel(status: SourceStatus) {
  if (status === "READY") return "Ready"
  if (status === "PROCESSING") return "Indexing"
  return "Needs attention"
}

export function extensionOf(name: string) {
  const clean = name.split(/[\\/]/).pop() ?? name
  const extension = clean.includes(".") ? clean.split(".").pop() : ""
  return extension?.toLowerCase() ?? ""
}

export function fileNameOf(name: string) {
  return name.split(/[\\/]/).pop() ?? name
}

export function isSupportedFileName(name: string) {
  return (SUPPORTED_FILE_EXTENSIONS as readonly string[]).includes(
    extensionOf(name)
  )
}

/**
 * Server-owned MIME mapping. Uploads never trust the browser's `File.type`;
 * the canonical type is derived from the server-validated file extension.
 */
export const CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  xml: "application/xml",
  yaml: "text/yaml",
  yml: "text/yaml",
  html: "text/html",
  htm: "text/html",
  log: "text/plain",
}

export const TEXT_FILE_EXTENSIONS = new Set([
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
])

export function canonicalContentTypeForFileName(name: string) {
  return CONTENT_TYPE_BY_EXTENSION[extensionOf(name)] ?? "application/octet-stream"
}

/** Types Blob may report for a validated object; custom client MIME is never accepted. */
export function expectedContentTypesForFileName(name: string) {
  const canonical = canonicalContentTypeForFileName(name)
  return TEXT_FILE_EXTENSIONS.has(extensionOf(name))
    ? [canonical, "text/plain", "application/octet-stream"]
    : [canonical, "application/octet-stream"]
}

export function fileTitle(name: string) {
  const base = fileNameOf(name).replace(/\.[^.]+$/, "")
  const title = base.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim()
  return title || "Untitled document"
}

export function filePath(file: File) {
  return (
    (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
    file.name
  )
}

export function normalizeUrl(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return ""
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
}

/** Shared whitespace normalization (idempotent for already-normalized text). */
export function normalizeTextWhitespace(value: string) {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/**
 * Normalize extracted text without a pre-chunk character limit.
 *
 * Length is handled downstream by deterministic section splitting and the
 * recursive chunker. Empty extractions are still rejected because there is
 * nothing to index. Abuse guards (URL validation, raw body/file byte limits,
 * pasted-text schema caps) live at their respective input boundaries.
 */
export function normalizeExtractedText(value: string) {
  const normalized = normalizeTextWhitespace(value)

  if (!normalized) {
    throw new Error("No selectable text found")
  }

  return normalized
}

/** Opt-in guard for user-authored pasted text. Never used for websites. */
export function normalizePastedText(value: string) {
  const normalized = normalizeExtractedText(value)
  if (normalized.length > MAX_PASTED_TEXT_LENGTH) {
    throw new Error(
      `Pasted text is longer than ${MAX_PASTED_TEXT_LENGTH.toLocaleString()} characters. Shorten the note or upload it as a file.`
    )
  }
  return normalized
}

export function deriveSourceTitle(input: {
  title?: string | null
  kind: SourceKind
  originalUrl?: string | null
  extractedText?: string
  fileName?: string | null
}) {
  const explicit = input.title?.trim()
  if (explicit) return explicit.slice(0, 160)

  if (input.kind === "TEXT") {
    const firstLine = (input.extractedText ?? "")
      .trim()
      .split(/\r?\n/)[0]
      ?.replace(/^#+\s*/, "")
      .slice(0, 80)

    return firstLine || "Untitled note"
  }

  if (input.fileName) return fileTitle(input.fileName)

  if (input.kind === "YOUTUBE") return input.title?.trim() || "YouTube video"

  const host = getHost(input.originalUrl ?? null)
  const label = input.kind === "FILE" ? "Document" : "Website"
  if (host) return `${label} · ${host}`

  return input.kind === "FILE" ? "Untitled document" : "Untitled website"
}

/* -------------------------------------------------------------------------- */
/* Website extraction metadata                                                */
/* -------------------------------------------------------------------------- */

export type WebsiteExtractionStrategy =
  | "firecrawl"
  | "direct-html"
  | "direct-text"
  | "direct-pdf"

export type WebsiteLink = {
  text: string
  url: string
}

/**
 * Compact metadata produced by the website extractor. It is persisted on the
 * Source row so chunking/citations can keep URL, page title, strategy and
 * heading/section context. It never contains file bytes or provider keys.
 */
export type WebsiteExtractionMetadata = {
  schemaVersion: 1
  kind: "website"
  finalUrl: string
  pageTitle: string | null
  strategy: WebsiteExtractionStrategy
  headings: string[]
  links: WebsiteLink[]
  /** Non-fatal extraction notes (e.g. Firecrawl fell back to direct fetch). */
  diagnostics: string[]
  /** URL-hosted PDFs carry the same page map as uploaded PDFs. */
  pdf?: PdfExtractionMetadata
}

/**
 * Extraction and source creation happen in the same request, but the service
 * layer owns the Source insert. Hand-off via a bounded in-process identity map
 * keeps metadata intact without asking callers to change their payload shape.
 */
const websiteMetadataByIdentity = new Map<string, WebsiteExtractionMetadata>()
const MAX_REMEMBERED_EXTRACTIONS = 32

function websiteIdentity(url: string, text: string) {
  return `${url}\u0000${text}`
}

export function rememberWebsiteExtraction(result: {
  finalUrl: string
  extractedText: string
  metadata: WebsiteExtractionMetadata
}) {
  const key = websiteIdentity(result.finalUrl, result.extractedText)
  websiteMetadataByIdentity.delete(key)
  websiteMetadataByIdentity.set(key, result.metadata)
  while (websiteMetadataByIdentity.size > MAX_REMEMBERED_EXTRACTIONS) {
    const oldest = websiteMetadataByIdentity.keys().next().value
    if (!oldest) break
    websiteMetadataByIdentity.delete(oldest)
  }
}

export function takeWebsiteExtractionMetadata(input: {
  originalUrl?: string | null
  extractedText?: string
}): WebsiteExtractionMetadata | null {
  if (!input.extractedText) return null

  if (input.originalUrl) {
    const exactKey = websiteIdentity(input.originalUrl, input.extractedText)
    const exact = websiteMetadataByIdentity.get(exactKey)
    if (exact) {
      websiteMetadataByIdentity.delete(exactKey)
      return exact
    }
  }

  // Normalization can differ by a trailing newline between extractor and
  // persistence. Fall back to the most recent matching URL, never by text
  // alone so two unrelated pages with identical text cannot be confused.
  if (input.originalUrl) {
    const candidates = [...websiteMetadataByIdentity.entries()].reverse()
    const match = candidates.find(([key]) => key.startsWith(`${input.originalUrl}\u0000`))
    if (match) {
      websiteMetadataByIdentity.delete(match[0])
      return match[1]
    }
  }

  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Read website metadata from a Source.metadata JSON value. */
export function readWebsiteMetadata(value: unknown): WebsiteExtractionMetadata | null {
  if (!isRecord(value)) return null

  const nested = isRecord(value.website) ? value.website : value
  if (
    nested.kind === "website" &&
    nested.schemaVersion === 1 &&
    typeof nested.finalUrl === "string" &&
    Array.isArray(nested.headings) &&
    Array.isArray(nested.links) &&
    Array.isArray(nested.diagnostics)
  ) {
    return nested as unknown as WebsiteExtractionMetadata
  }

  return null
}

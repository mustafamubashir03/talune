import Firecrawl from "firecrawl"

import {
  MAX_WEBSITE_BYTES,
  websiteTooLargeMessage,
} from "@/lib/sources/constants"
import {
  normalizeExtractedText,
  rememberWebsiteExtraction,
  type WebsiteExtractionMetadata,
  type WebsiteExtractionStrategy,
  type WebsiteLink,
} from "@/lib/sources/shared"

import { htmlToText } from "./html"
import { extractPdfDocument } from "./pdf"
import { assertPublicHttpUrl } from "./url-safety"

export type ExtractedWebsite = {
  finalUrl: string
  title: string | null
  text: string
  strategy: WebsiteExtractionStrategy
  metadata: WebsiteExtractionMetadata
}

let firecrawlClient: Firecrawl | undefined

function getFirecrawlClient() {
  const apiKey = process.env.FIRECRAWL_API_KEY?.trim()
  if (!apiKey) return null

  firecrawlClient ??= new Firecrawl({ apiKey })
  return firecrawlClient
}

function errorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined
  const candidate = error as {
    status?: unknown
    statusCode?: unknown
    response?: { status?: unknown }
  }
  for (const value of [candidate.status, candidate.statusCode, candidate.response?.status]) {
    if (typeof value === "number" && Number.isInteger(value)) return value
  }
  return undefined
}

function errorMessage(error: unknown) {
  return error instanceof Error && error.message
    ? error.message.slice(0, 240)
    : "Unknown Firecrawl error"
}

type FirecrawlFailure = {
  message: string
  /** Auth/billing/quota/bad-request errors must not be hidden by a fallback. */
  permanent: boolean
}

function classifyFirecrawlFailure(error: unknown): FirecrawlFailure {
  const status = errorStatus(error)
  const message = errorMessage(error)
  const text = `${status ?? ""} ${message}`.toLowerCase()
  const permanentStatus =
    status === 400 ||
    status === 401 ||
    status === 402 ||
    status === 403 ||
    status === 429
  const permanentMessage =
    /unauthori[sz]ed|invalid api key|api key|forbidden|quota|billing|payment|plan limit|credit|insufficient/.test(
      text
    )

  if (permanentStatus || permanentMessage) {
    return {
      permanent: true,
      message: `Firecrawl could not extract this page (${message}). Check the Firecrawl API configuration, or remove it to use direct fetching.`,
    }
  }

  // Network errors, timeouts, transient 5xx and empty responses are expected:
  // direct fetching is a legitimate fallback for those cases.
  return {
    permanent: false,
    message: `Firecrawl extraction failed (${message}); used direct fetching instead.`,
  }
}

function markdownHeadings(text: string) {
  const headings: string[] = []
  for (const line of text.split("\n")) {
    const match = /^(#{1,6})\s+(.+)$/.exec(line.trim())
    if (match && headings.length < 200) headings.push(match[2]!.trim())
  }
  return headings
}

function markdownLinks(text: string): WebsiteLink[] {
  const links: WebsiteLink[] = []
  const seen = new Set<string>()
  for (const match of text.matchAll(/\[([^\]]{1,120})\]\((https?:\/\/[^\s)]+)\)/g)) {
    const url = match[2]!
    if (seen.has(url) || links.length >= 60) continue
    seen.add(url)
    links.push({ text: match[1]!.trim() || url, url })
  }
  return links
}

function finalizeWebsite(input: {
  finalUrl: string
  title: string | null
  text: string
  strategy: WebsiteExtractionStrategy
  headings?: string[]
  links?: WebsiteLink[]
  diagnostics?: string[]
  pdf?: WebsiteExtractionMetadata["pdf"]
}): ExtractedWebsite {
  const text = normalizeExtractedText(input.text)
  const metadata: WebsiteExtractionMetadata = {
    schemaVersion: 1,
    kind: "website",
    finalUrl: input.finalUrl,
    pageTitle: input.title,
    strategy: input.strategy,
    headings: (input.headings ?? markdownHeadings(text)).slice(0, 200),
    links: input.links ?? markdownLinks(text),
    diagnostics: input.diagnostics ?? [],
    ...(input.pdf ? { pdf: input.pdf } : {}),
  }

  rememberWebsiteExtraction({ finalUrl: input.finalUrl, extractedText: text, metadata })
  return {
    finalUrl: input.finalUrl,
    title: input.title,
    text,
    strategy: input.strategy,
    metadata,
  }
}

/**
 * Firecrawl gives cleaner main-content extraction when configured. Direct
 * fetching remains the fallback for expected failures (no key, timeouts,
 * transient errors), but auth/quota failures are reported instead of silently
 * producing a misleading "successful" fallback extraction.
 */
async function scrapeWithFirecrawl(url: URL): Promise<ExtractedWebsite | null> {
  const client = getFirecrawlClient()
  if (!client) return null

  const raw = await client.scrape(url.toString(), {
    formats: ["markdown"],
    onlyMainContent: true,
    timeout: 30_000,
  })
  const result = raw as {
    markdown?: string
    metadata?: { url?: string; title?: string }
  }

  if (!result.markdown || !result.markdown.trim()) {
    throw new Error("Firecrawl returned no text for this page.")
  }

  const bytes = Buffer.byteLength(result.markdown, "utf8")
  if (bytes > MAX_WEBSITE_BYTES) {
    throw new Error(websiteTooLargeMessage(bytes))
  }

  const finalUrl = result.metadata?.url
    ? new URL(result.metadata.url, url)
    : url
  await assertPublicHttpUrl(finalUrl.toString())

  return finalizeWebsite({
    finalUrl: finalUrl.toString(),
    title: result.metadata?.title?.trim() || null,
    text: result.markdown,
    strategy: "firecrawl",
  })
}

/** Read a response with a hard raw-body limit instead of buffering it all. */
async function readResponseBody(response: Response) {
  const declared = Number(response.headers.get("content-length") ?? 0)
  if (Number.isFinite(declared) && declared > MAX_WEBSITE_BYTES) {
    throw new Error(websiteTooLargeMessage(declared))
  }

  if (!response.body) {
    const buffer = await response.arrayBuffer()
    if (buffer.byteLength > MAX_WEBSITE_BYTES) {
      throw new Error(websiteTooLargeMessage(buffer.byteLength))
    }
    return new Uint8Array(buffer)
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_WEBSITE_BYTES) {
        await reader.cancel().catch(() => {})
        throw new Error(websiteTooLargeMessage(total))
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock?.()
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function asArrayBuffer(bytes: Uint8Array) {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer
}

async function fetchDirectWebsite(
  url: URL,
  diagnostics: string[]
): Promise<ExtractedWebsite> {
  let currentUrl = url

  for (let redirect = 0; redirect < 5; redirect += 1) {
    const response = await fetch(currentUrl, {
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
      headers: {
        Accept: "text/html,application/xhtml+xml,text/plain,application/pdf;q=0.9",
        "User-Agent": "TaviBook/1.0 (+source ingestion)",
      },
    })

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location")
      if (!location) throw new Error("That link redirected without a destination.")
      currentUrl = await assertPublicHttpUrl(
        new URL(location, currentUrl).toString()
      )
      continue
    }

    if (!response.ok) {
      throw new Error(
        `That link returned ${response.status}. Check the address and try again.`
      )
    }

    const bytes = await readResponseBody(response)
    const contentType = response.headers.get("content-type")?.toLowerCase() ?? ""

    if (
      contentType.includes("application/pdf") ||
      currentUrl.pathname.toLowerCase().endsWith(".pdf")
    ) {
      const pdf = await extractPdfDocument(asArrayBuffer(bytes))
      return finalizeWebsite({
        finalUrl: currentUrl.toString(),
        title: null,
        text: pdf.text,
        strategy: "direct-pdf",
        diagnostics,
        pdf: pdf.metadata,
      })
    }

    const raw = new TextDecoder().decode(bytes)

    if (contentType.includes("text/plain") && !contentType.includes("html")) {
      return finalizeWebsite({
        finalUrl: currentUrl.toString(),
        title: null,
        text: raw,
        strategy: "direct-text",
        diagnostics,
      })
    }

    const extracted = htmlToText(raw, { baseUrl: currentUrl.toString() })
    return finalizeWebsite({
      finalUrl: currentUrl.toString(),
      title: extracted.title,
      text: extracted.text,
      strategy: "direct-html",
      headings: extracted.headings,
      links: extracted.links,
      diagnostics,
    })
  }

  throw new Error("That link redirected too many times.")
}

export async function fetchWebsiteContent(rawUrl: string): Promise<ExtractedWebsite> {
  const url = await assertPublicHttpUrl(rawUrl)
  const diagnostics: string[] = []

  try {
    const scraped = await scrapeWithFirecrawl(url)
    if (scraped) {
      if (diagnostics.length > 0) {
        scraped.metadata.diagnostics.unshift(...diagnostics)
      }
      return scraped
    }
  } catch (error) {
    const failure = classifyFirecrawlFailure(error)
    if (failure.permanent) throw new Error(failure.message)
    diagnostics.push(failure.message)
  }

  return fetchDirectWebsite(url, diagnostics)
}

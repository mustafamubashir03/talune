import {
  HTMLElement,
  parse,
  TextNode,
  type Node,
} from "node-html-parser"

import type { WebsiteLink } from "@/lib/sources/shared"

/** Keep link metadata bounded on pages with thousands of anchors. */
const MAX_PRESERVED_LINKS = 60
/** Boilerplate dedupe scans a bounded prefix so very long pages stay linear. */
const DEDUPE_SCAN_LIMIT = 20_000

const REMOVED_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "svg",
  "nav",
  "footer",
  "header",
  "form",
  "iframe",
  "template",
  "dialog",
  "aside",
  "button",
  "select",
  "option",
  "video",
  "audio",
  "picture",
  "meta",
  "link",
])

const BOILERPLATE_HINT =
  /cookie|consent|gdpr|advert|\bads?\b|banner|promo|newsletter|subscribe|sidebar|breadcrumb|share|social|related[- ]post|comments|all rights reserved|copyright|back to top|sign up|log in/i

const BOILERPLATE_ATTR =
  /(?:^|\s)(?:cookie|consent|gdpr|advert|ads?|banner|promo|newsletter|sidebar|breadcrumb|share|social|related|comments|popup|modal|overlay)(?:[\s_-]|$)/i

const BLOCK_TAGS = new Set([
  "p",
  "div",
  "section",
  "article",
  "main",
  "blockquote",
  "ul",
  "ol",
  "dl",
  "dt",
  "dd",
  "figure",
  "figcaption",
  "details",
  "summary",
  "hr",
])

function isBoilerplateNode(node: HTMLElement) {
  if (node.getAttribute("aria-hidden") === "true") return true
  if (node.hasAttribute?.("data-boilerplate") || node.hasAttribute?.("data-ad")) {
    return true
  }

  const role = (node.getAttribute("role") ?? "").toLowerCase()
  if (
    role === "navigation" ||
    role === "banner" ||
    role === "contentinfo" ||
    role === "complementary"
  ) {
    return true
  }

  const attrs = `${node.getAttribute("class") ?? ""} ${node.getAttribute("id") ?? ""}`
  return BOILERPLATE_ATTR.test(attrs)
}

/**
 * Drop repeated boilerplate-like lines while preserving meaningful repeated
 * labels and numbers. Scanning is bounded and the result is deterministic.
 */
export function dedupeBoilerplateLines(lines: string[]) {
  const scanCount = Math.min(lines.length, DEDUPE_SCAN_LIMIT)
  const counts = new Map<string, number>()

  for (let i = 0; i < scanCount; i += 1) {
    const line = lines[i]!
    if (line.length === 0 || line.length > 160 || !BOILERPLATE_HINT.test(line)) {
      continue
    }
    const count = (counts.get(line) ?? 0) + 1
    counts.set(line, count)
  }

  const seen = new Set<string>()
  const result: string[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    if (i < scanCount && (counts.get(line) ?? 0) > 1) {
      if (seen.has(line)) continue
      seen.add(line)
    }
    result.push(line)
  }
  return result
}

function slugifyHeading(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "") || "section"
}

/** Stable anchor for a heading path, including duplicates on the same page. */
export function headingAnchor(path: string[]) {
  const base = path.map(slugifyHeading).filter(Boolean).slice(-3).join("-") || "section"
  return base.slice(0, 120).replace(/-+$/g, "") || "section"
}

function resolveHref(href: string, baseUrl?: string) {
  try {
    return new URL(href, baseUrl ?? "https://example.invalid").toString()
  } catch {
    return null
  }
}

export type HtmlExtraction = {
  title: string | null
  text: string
  headings: string[]
  links: WebsiteLink[]
}

/**
 * Extract readable, structured text from HTML.
 *
 * Boilerplate containers are removed, but main/article content, headings,
 * paragraphs, lists, table rows, code blocks and meaningful links are kept in
 * document order so section-aware chunking can find them later.
 */
export function htmlToText(
  html: string,
  options: { baseUrl?: string } = {}
): HtmlExtraction {
  const root = parse(html)
  const title = root.querySelector("title")?.text?.trim() || null
  const container =
    root.querySelector("main") ??
    root.querySelector("article") ??
    root.querySelector("[role='main']") ??
    root.querySelector("body") ??
    root

  const headings: string[] = []
  const links: WebsiteLink[] = []
  const seenLinks = new Set<string>()
  const lines: string[] = []

  const pushLine = (value: string) => {
    const clean = value.replace(/\s+/g, " ").trim()
    if (clean) lines.push(clean)
  }

  const inlineText = (node: Node): string => {
    if (node instanceof TextNode) return node.text
    if (!(node instanceof HTMLElement)) return ""
    const tag = node.rawTagName.toLowerCase()
    if (REMOVED_TAGS.has(tag) || isBoilerplateNode(node)) return ""
    return node.childNodes.map(inlineText).join("")
  }

  const render = (node: Node): string => {
    if (node instanceof TextNode) return node.text
    if (!(node instanceof HTMLElement)) return ""

    const tag = node.rawTagName.toLowerCase()
    if (REMOVED_TAGS.has(tag) || isBoilerplateNode(node)) return ""

    if (tag === "br") return "\n"

    if (/^h[1-6]$/.test(tag)) {
      const heading = inlineText(node).replace(/\s+/g, " ").trim()
      if (heading) {
        headings.push(heading)
        pushLine(`${"#".repeat(Number(tag.slice(1)))} ${heading}`)
      }
      return ""
    }

    if (tag === "pre") {
      // node-html-parser keeps <pre> children as raw text, including <code>
      // wrapper tags. Strip only those wrappers so code content stays intact.
      const code = inlineText(node).replace(/<\/?code[^>]*>/gi, "").trim()
      if (code) {
        lines.push("```")
        for (const line of code.split(/\r?\n/)) lines.push(line.trimEnd())
        lines.push("```")
      }
      return ""
    }

    if (tag === "table") {
      for (const row of node.querySelectorAll("tr")) {
        const cells = row
          .querySelectorAll("th, td")
          .map((cell) =>
            inlineText(cell)
              .replace(/\|/g, "\\|")
              .replace(/\s+/g, " ")
              .trim()
          )
          .filter(Boolean)
        if (cells.length > 0) pushLine(cells.join(" | "))
      }
      return ""
    }

    if (tag === "li") {
      const item = inlineText(node).replace(/\s+/g, " ").trim()
      if (item) pushLine(`- ${item}`)
      return ""
    }

    if (tag === "a") {
      const label = inlineText(node).replace(/\s+/g, " ").trim()
      const href = node.getAttribute("href")?.trim()
      if (!href || /^(?:#|javascript:|data:|mailto:)/i.test(href)) {
        return label
      }
      const url = resolveHref(href, options.baseUrl)
      if (!url) return label

      if (links.length < MAX_PRESERVED_LINKS && !seenLinks.has(url)) {
        seenLinks.add(url)
        links.push({ text: label.slice(0, 120) || url, url })
      }
      if (!label || label === url) return url
      return `[${label}](${url})`
    }

    if (BLOCK_TAGS.has(tag)) {
      // Child blocks push their own lines; inline children must be joined here
      // or paragraph text would be silently dropped.
      pushLine(node.childNodes.map(render).join(""))
      lines.push("")
      return ""
    }

    return node.childNodes.map(render).join("")
  }

  render(container)

  const contentLines = dedupeBoilerplateLines(
    lines
      .join("\n")
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter((line, index, all) => line.trim() || (all[index - 1] ?? "").trim())
  )

  if (links.length > 0) {
    contentLines.push("")
    contentLines.push("Links:")
    for (const link of links) {
      contentLines.push(`- [${link.text}](${link.url})`)
    }
  }

  return {
    title,
    text: contentLines.join("\n").trim(),
    headings,
    links,
  }
}

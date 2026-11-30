"use client"

import * as React from "react"
import ReactMarkdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"
import { HugeiconsIcon } from "@hugeicons/react"
import { Copy01Icon } from "@hugeicons/core-free-icons"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { copyText } from "@/lib/clipboard"
import type { ChatCitation } from "@/lib/chat-types"

function withCitationLinks(markdown: string, refs: Set<string>) {
  if (refs.size === 0) return markdown

  // Fenced and inline code are left untouched so code samples stay literal.
  return markdown
    .split(/(```[\s\S]*?```)/g)
    .map((part) => {
      if (part.startsWith("```")) return part

      return part
        .split(/(`[^`\n]*`)/g)
        .map((segment) => {
          if (segment.startsWith("`")) return segment

          return segment.replace(
            /\[(S\d+)(?:\s*·[^\]]+)?\]|\bS\d+\b/g,
            (match, bracketedRef: string | undefined) => {
              const ref = bracketedRef ?? match
              if (!refs.has(ref)) return match
              const label = match.startsWith("[") ? match.slice(1, -1) : match
              return `[${label}](#citation-${ref})`
            }
          )
        })
        .join("")
    })
    .join("")
}

function headingId(node: unknown, idPrefix?: string) {
  if (!idPrefix) return undefined
  const line = (node as { position?: { start?: { line?: number } } })?.position?.start?.line
  return typeof line === "number" ? `${idPrefix}-markdown-${line - 1}` : undefined
}

function textFromNode(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map(textFromNode).join("")
  if (React.isValidElement(node)) {
    return textFromNode(
      (node as React.ReactElement<{ children?: React.ReactNode }>).props.children
    )
  }
  return ""
}

export function MarkdownContent({
  content,
  citations = [],
  onCitation,
  idPrefix,
  className,
}: {
  content: string
  citations?: ChatCitation[]
  onCitation?: (citation: ChatCitation) => void
  idPrefix?: string
  className?: string
}) {
  const refs = React.useMemo(
    () => new Set(citations.map((citation) => citation.refId)),
    [citations]
  )
  const markdown = React.useMemo(
    () => withCitationLinks(content, refs),
    [content, refs]
  )

  const components = React.useMemo<Components>(
    () => ({
      a({ href, children, title }) {
        const refId = href?.match(/^#citation-(S\d+)$/)?.[1]
        if (refId) {
          const citation = citations.find((item) => item.refId === refId)
          return (
            <button
              type="button"
              disabled={!citation || !onCitation}
              onClick={() => {
                if (citation) onCitation?.(citation)
              }}
              title={
                citation
                  ? `${citation.sourceTitle}${
                      typeof citation.pageNumber === "number"
                        ? ` · page ${citation.pageNumber}`
                        : ""
                    }`
                  : `${refId} is no longer available`
              }
              className="mx-0.5 inline-flex items-center rounded-full bg-muted px-1.5 py-0.5 align-baseline text-[10px] font-medium text-foreground ring-1 ring-primary/35 transition-colors hover:bg-muted/70 hover:text-foreground disabled:cursor-default disabled:opacity-60"
            >
              {children}
            </button>
          )
        }

        const external = typeof href === "string" && /^https?:\/\//.test(href)
        return (
          <a
            href={href}
            target={external ? "_blank" : undefined}
            rel={external ? "noreferrer" : undefined}
            title={title}
            className="text-primary underline decoration-primary/40 underline-offset-2 transition-colors hover:decoration-primary"
          >
            {children}
          </a>
        )
      },
      p: ({ children }) => <p className="whitespace-pre-wrap">{children}</p>,
      h1: ({ children, node }) => (
        <h3
          id={headingId(node, idPrefix)}
          className="pt-2 font-heading text-base font-semibold tracking-tight scroll-mt-24"
        >
          {children}
        </h3>
      ),
      h2: ({ children, node }) => (
        <h3
          id={headingId(node, idPrefix)}
          className="pt-2 font-heading text-sm font-semibold tracking-tight scroll-mt-24"
        >
          {children}
        </h3>
      ),
      h3: ({ children, node }) => (
        <h4
          id={headingId(node, idPrefix)}
          className="pt-1 font-heading text-[13px] font-semibold scroll-mt-24"
        >
          {children}
        </h4>
      ),
      h4: ({ children, node }) => (
        <h4
          id={headingId(node, idPrefix)}
          className="pt-1 text-xs font-semibold scroll-mt-24"
        >
          {children}
        </h4>
      ),
      ul: ({ children }) => (
        <ul className="list-disc space-y-1 pl-5 marker:text-muted-foreground">
          {children}
        </ul>
      ),
      ol: ({ children }) => (
        <ol className="list-decimal space-y-1 pl-5 marker:text-muted-foreground">
          {children}
        </ol>
      ),
      li: ({ children }) => <li className="pl-0.5">{children}</li>,
      blockquote: ({ children }) => (
        <blockquote className="border-l-2 border-chart-2/50 bg-muted/30 py-1 pl-3 text-muted-foreground">
          {children}
        </blockquote>
      ),
      hr: () => <hr className="border-foreground/10" />,
      strong: ({ children }) => (
        <strong className="font-semibold text-foreground">{children}</strong>
      ),
      em: ({ children }) => <em className="italic">{children}</em>,
      code: ({ children }) => (
        <code className="rounded-md bg-muted px-1 py-0.5 font-mono text-[0.9em]">
          {children}
        </code>
      ),
      pre: ({ children }) => {
        const value = textFromNode(children).replace(/\n$/, "")
        return (
          <div className="group/code relative my-2 min-w-0">
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label="Copy code"
              onClick={() => void copyText(value, "Code copied")}
              className="absolute end-2 top-2 z-10 opacity-0 transition-opacity group-hover/code:opacity-100 group-focus-within/code:opacity-100 pointer-coarse:opacity-100"
            >
              <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.8} />
            </Button>
            <pre className="overflow-x-auto rounded-2xl bg-muted/70 px-3 py-3 font-mono text-[11px] leading-relaxed ring-1 ring-foreground/10 [&_code]:bg-transparent [&_code]:p-0">
              {children}
            </pre>
          </div>
        )
      },
      table: ({ children }) => (
        <div className="my-2 overflow-x-auto rounded-2xl ring-1 ring-foreground/10">
          <table className="w-full border-collapse text-[11px]">{children}</table>
        </div>
      ),
      thead: ({ children }) => <thead className="bg-muted/60">{children}</thead>,
      th: ({ children }) => (
        <th className="border-b border-foreground/10 px-3 py-2 text-left font-semibold">
          {children}
        </th>
      ),
      td: ({ children }) => (
        <td className="border-b border-foreground/5 px-3 py-2 align-top">
          {children}
        </td>
      ),
    }),
    [citations, idPrefix, onCitation]
  )

  return (
    <div
      className={cn(
        "grid min-w-0 gap-2 break-words text-[13px] leading-relaxed text-foreground/85 [overflow-wrap:anywhere]",
        className
      )}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {markdown}
      </ReactMarkdown>
    </div>
  )
}

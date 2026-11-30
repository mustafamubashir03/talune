"use client"

/* avoid-ai-design-ignore-file: K3 (quiet chat surfaces are deliberate) */

import * as React from "react"

import { HugeiconsIcon } from "@hugeicons/react"
import {
  Copy01Icon,
  Message01Icon,
  SentIcon,
  SparklesIcon,
  StopIcon,
} from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import { MarkdownContent } from "@/components/markdown-content"
import { copyText } from "@/lib/clipboard"
import type { ChatCitation, ChatGenerationPhase } from "@/lib/chat-types"
import { Textarea } from "@/components/ui/textarea"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { SourceDto } from "@/modules/sources/types"
import type { ChatMessage } from "@/modules/workspace/types"

function MessageBody({
  content,
  citations,
  onCitation,
}: {
  content: string
  citations?: ChatCitation[]
  onCitation?: (citation: ChatCitation) => void
}) {
  return (
    <MarkdownContent
      content={content}
      citations={citations}
      onCitation={onCitation}
    />
  )
}

const suggestions = [
  "What are the main themes?",
  "Summarize my sources",
  "What should I look into next?",
]

const phaseLabels: Record<ChatGenerationPhase, string> = {
  preparing: "Reading the conversation",
  searching: "Searching selected sources",
  writing: "Writing answer",
  citing: "Connecting citations",
}

function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m)
  const ss = String(s).padStart(2, "0")
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

export function ChatPanel({
  messages,
  sources,
  selectedCount,
  onSend,
  isStreaming = false,
  generationPhase = null,
  historyLoading = false,
  historyError = null,
  onRetryHistory,
  onStop,
  onClear,
  onCreateArtifact,
  onOpenSource,
}: {
  messages: ChatMessage[]
  sources: SourceDto[]
  selectedCount: number
  onSend: (prompt: string) => void
  isStreaming?: boolean
  generationPhase?: ChatGenerationPhase | null
  historyLoading?: boolean
  historyError?: string | null
  onRetryHistory?: () => void
  onStop?: () => void
  onClear: () => void
  onCreateArtifact: (message: ChatMessage) => void
  onOpenSource: (source: SourceDto, citation?: ChatCitation) => void
}) {
  const [input, setInput] = React.useState("")
  const bottomRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" })
  }, [messages])

  function submit(prompt: string) {
    const value = prompt.trim()
    if (!value || isStreaming) return
    onSend(value)
    setInput("")
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-3 px-5 py-4">
        <div className="grid min-w-0 gap-0.5">
          <p className="text-[11px] text-muted-foreground">
            {selectedCount === 0
              ? "Add and select sources for grounded answers"
              : `Using ${selectedCount} selected ${selectedCount === 1 ? "source" : "sources"}`}
          </p>
          {isStreaming ? (
            <p
              role="status"
              aria-live="polite"
              className="flex items-center gap-1.5 text-[10px] text-chart-4"
            >
              <span aria-hidden="true" className="flex items-center gap-0.5">
                <span className="size-1 animate-pulse rounded-full bg-current" />
                <span className="size-1 animate-pulse rounded-full bg-current [animation-delay:150ms]" />
                <span className="size-1 animate-pulse rounded-full bg-current [animation-delay:300ms]" />
              </span>
              {generationPhase ? phaseLabels[generationPhase] : "Working…"}
            </p>
          ) : null}
        </div>
        {messages.length > 0 ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={onClear}
            disabled={isStreaming}
          >
            Clear chat
          </Button>
        ) : null}
      </div>

      {historyLoading ? (
        <div
          role="status"
          className="px-5 pb-2 text-[10px] text-muted-foreground"
        >
          Loading chat history…
        </div>
      ) : null}
      {historyError ? (
        <div className="mx-5 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-foreground/10 bg-muted/30 px-3 py-2 text-[10px] text-muted-foreground">
          <span>Couldn’t load chat history · {historyError}</span>
          {onRetryHistory ? (
            <Button size="sm" variant="ghost" onClick={onRetryHistory}>
              Try again
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-5">
        {messages.length === 0 ? (
          <div className="mx-auto flex h-full max-w-md flex-col justify-center gap-6 py-10">
            <div className="grid justify-items-center gap-3 text-center">
              <span className="flex size-11 items-center justify-center rounded-2xl bg-chart-2/10 text-chart-4">
                <HugeiconsIcon icon={Message01Icon} strokeWidth={1.7} />
              </span>
              <div className="grid gap-1.5">
                <h3 className="font-heading text-lg font-semibold tracking-tight">
                  Ask about what you saved
                </h3>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Answers use the sources you select on the left. No guesswork
                  from outside this workspace.
                </p>
              </div>
            </div>
            <div className="grid gap-2">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => submit(suggestion)}
                  disabled={isStreaming}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-foreground/10 bg-card/70 px-3.5 py-2.5 text-left text-xs transition-colors hover:bg-muted/60 disabled:opacity-50"
                >
                  <span>{suggestion}</span>
                  <HugeiconsIcon
                    icon={SparklesIcon}
                    strokeWidth={1.7}
                    className="size-3.5 shrink-0 text-chart-4"
                  />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto grid max-w-2xl gap-5 py-2 pb-6">
            {messages.map((message) => {
              const citations = message.citations?.length
                ? message.citations.map((citation) => ({
                    refId: citation.refId,
                    title: citation.sourceTitle,
                    citation,
                    source: sources.find((source) => source.id === citation.sourceId),
                  }))
                : message.sourceIds.map((id, index) => {
                    const source = sources.find((source) => source.id === id)
                    return {
                      refId: `S${index + 1}`,
                      title: source?.title ?? "Source",
                      citation: undefined,
                      source,
                    }
                  })

              return (
                <div
                  key={message.id}
                  className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[92%] min-w-0 overflow-hidden rounded-3xl px-4 py-3 ${
                      message.role === "user"
                        ? "bg-primary/15 ring-1 ring-primary/20"
                        : "bg-card/90 ring-1 ring-foreground/10 dark:shadow-none"
                    }`}
                  >
                    <MessageBody
                      content={message.content}
                      citations={message.citations}
                      onCitation={(citation) => {
                        const source = sources.find(
                          (source) => source.id === citation.sourceId
                        )
                        // YouTube transcript citations open the video at the timestamp.
                        if (citation.url) window.open(citation.url, "_blank", "noopener,noreferrer")
                        if (source) onOpenSource(source, citation)
                      }}
                    />

                    {message.role === "assistant" && message.content.trim() ? (
                      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-foreground/10 pt-2.5">
                        {citations.map((citation) => (
                          <button
                            key={citation.refId}
                            type="button"
                            disabled={!citation.source}
                            onClick={() => {
                              const link = citation.citation?.url ?? citation.citation?.sourceUrl
                              if (link) window.open(link, "_blank", "noopener,noreferrer")
                              if (citation.source) {
                                onOpenSource(citation.source, citation.citation)
                              }
                            }}
                            className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-foreground ring-1 ring-primary/35 transition-colors hover:bg-muted/70 disabled:cursor-default"
                          >
                            [{citation.refId}] {citation.title}
                            {citation.citation?.sectionTitle ? (
                              <span className="ml-1 max-w-[10rem] truncate text-muted-foreground">
                                · {citation.citation.sectionTitle}
                              </span>
                            ) : null}
                            {typeof citation.citation?.startSeconds === "number" ? (
                              <span className="ml-1 rounded-full bg-primary/15 px-1 py-px tabular-nums text-primary">
                                {formatClock(citation.citation!.startSeconds!)}
                              </span>
                            ) : null}
                            {typeof citation.citation?.pageNumber === "number" ? (
                              <span className="ml-1 rounded-full bg-primary/15 px-1 py-px tabular-nums text-primary">
                                p{citation.citation.pageNumber}
                              </span>
                            ) : null}
                          </button>
                        ))}
                        <span className="ml-auto flex items-center gap-0.5">
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Button
                                  size="icon-xs"
                                  variant="ghost"
                                  aria-label="Copy answer"
                                  onClick={() =>
                                    void copyText(
                                      message.content,
                                      "Answer copied"
                                    )
                                  }
                                />
                              }
                            >
                              <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.8} />
                            </TooltipTrigger>
                            <TooltipContent>Copy answer</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Button
                                  size="icon-xs"
                                  variant="ghost"
                                  aria-label="Save answer"
                                  onClick={() => onCreateArtifact(message)}
                                />
                              }
                            >
                              <HugeiconsIcon icon={SparklesIcon} strokeWidth={1.8} />
                            </TooltipTrigger>
                            <TooltipContent>Save answer</TooltipContent>
                          </Tooltip>
                        </span>
                      </div>
                    ) : null}
                  </div>
                </div>
              )
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      <div className="border-t border-foreground/10 px-5 py-4">
        <form
          onSubmit={(event) => {
            event.preventDefault()
            submit(input)
          }}
          className="mx-auto flex min-w-0 max-w-2xl items-end gap-2 rounded-3xl border border-foreground/10 bg-card/90 p-2 shadow-sm shadow-foreground/5 dark:shadow-none"
        >
          <Textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            disabled={isStreaming}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault()
                submit(input)
              }
            }}
            rows={1}
            placeholder="Ask something about your sources…"
            aria-label="Message"
            className="max-h-32 min-h-9 flex-1 resize-none border-0 bg-transparent px-2 py-2 text-xs shadow-none focus-visible:ring-0"
          />
          {isStreaming && onStop ? (
            <Button
              type="button"
              size="icon-sm"
              variant="secondary"
              aria-label="Stop answer"
              title="Stop answer"
              onClick={onStop}
            >
              <HugeiconsIcon icon={StopIcon} strokeWidth={1.8} />
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon-sm"
              disabled={!input.trim()}
              aria-label="Send message"
            >
              <HugeiconsIcon icon={SentIcon} strokeWidth={2} />
            </Button>
          )}
        </form>
      </div>
    </div>
  )
}






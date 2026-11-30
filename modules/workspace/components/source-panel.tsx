"use client"

/* avoid-ai-design-ignore-file: K3 (the quiet panel surfaces are deliberate) */

import * as React from "react"

import { HugeiconsIcon } from "@hugeicons/react"
import { cn } from "cn"
import {
  BookOpen01Icon,
  Delete01Icon,
  File01Icon,
  PlusSignIcon,
  Refresh01Icon,
  Search01Icon,
} from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { sourceStatusLabel } from "@/lib/sources/shared"
import type { SourceDto } from "@/modules/sources/types"

function matchesQuery(source: SourceDto, query: string) {
  if (!query) return true
  return [source.title, source.fileName, source.originalUrl]
    .filter((value): value is string => Boolean(value))
    .some((value) => value.toLowerCase().includes(query))
}

export function SourcePanel({
  sources,
  selectedIds,
  onToggle,
  onOpen,
  onDelete,
  onRetry,
  onAdd,
}: {
  sources: SourceDto[]
  selectedIds: Set<string>
  onToggle: (id: string) => void
  onOpen: (source: SourceDto) => void
  onDelete: (source: SourceDto) => void
  onRetry: (source: SourceDto) => void
  onAdd: () => void
}) {
  const [query, setQuery] = React.useState("")
  const normalizedQuery = query.trim().toLowerCase()

  const visible = sources.filter((source) => matchesQuery(source, normalizedQuery))
  const readyCount = sources.filter((source) => source.status === "READY").length

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="grid gap-3 px-4 pt-4 pb-3">
        <div className="flex items-center justify-between gap-2">
          <div className="grid min-w-0 gap-0.5">
            <h2 className="font-heading text-sm font-semibold">Sources</h2>
            <p className="truncate text-[11px] text-muted-foreground">
              {sources.length === 0
                ? "Nothing added yet"
                : `${selectedIds.size} of ${readyCount} selected`}
            </p>
          </div>
          {sources.length > 0 ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label="Add source"
                    onClick={onAdd}
                  />
                }
              >
                <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} />
              </TooltipTrigger>
              <TooltipContent>Add source</TooltipContent>
            </Tooltip>
          ) : null}
        </div>

        <div className="relative">
          <HugeiconsIcon
            icon={Search01Icon}
            strokeWidth={1.8}
            className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a source"
            className="h-9 pl-9 text-xs"
            aria-label="Find a source"
          />
        </div>
      </div>

      <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-2 pb-4">
        {sources.length === 0 ? (
          <div className="mx-2 mt-4 grid justify-items-center gap-3 rounded-3xl border border-dashed border-foreground/15 bg-muted/30 px-4 py-8 text-center">
            <span className="flex size-10 items-center justify-center rounded-2xl bg-chart-2/10 text-chart-4">
              <HugeiconsIcon icon={BookOpen01Icon} strokeWidth={1.7} />
            </span>
            <div className="grid gap-1">
              <p className="text-xs font-medium">Start with a source</p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Add files, a folder, a website, a YouTube video, or pasted
                text. Then ask questions.
              </p>
            </div>
            <Button size="sm" onClick={onAdd}>
              Add source
            </Button>
          </div>
        ) : visible.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-muted-foreground">
            No sources match that search.
          </p>
        ) : (
          <ul className="grid min-w-0 gap-1">
            {visible.map((source) => {
              const selected = selectedIds.has(source.id)
              const job = source.indexingJob
              const processing =
                source.status === "PROCESSING" ||
                source.status === "QUEUED" ||
                source.status === "RATE_LIMITED"
              const failed = source.status === "FAILED"
              const rateLimited = source.status === "RATE_LIMITED"

              const statusText =
                source.status === "READY"
                  ? source.fileName ?? sourceStatusLabel(source.status)
                  : source.status === "QUEUED"
                    ? "Queued for indexing"
                    : source.status === "RATE_LIMITED"
                      ? "Waiting for embedding capacity"
                      : sourceStatusLabel(source.status)

              const progressLabel = job
                ? `${job.progress}%${job.totalChunks > 0 ? ` (${job.completedChunks}/${job.totalChunks} chunks)` : ""}`
                : null

              return (
                <li key={source.id} className="min-w-0">
                  <div
                    className={`group flex min-w-0 items-start gap-2.5 rounded-2xl px-2.5 py-2.5 transition-colors ${
                      selected ? "bg-chart-2/10" : "hover:bg-muted/60"
                    }`}
                  >
                    <Checkbox
                      checked={selected}
                      disabled={source.status !== "READY"}
                      onCheckedChange={() => onToggle(source.id)}
                      aria-label={
                        source.status === "READY"
                          ? `Use ${source.title} in chat`
                          : `${source.title} is ${source.status.toLowerCase()}`
                      }
                      className="mt-0.5 shrink-0"
                    />
                    <button
                      type="button"
                      onClick={() => onOpen(source)}
                      className="grid min-w-0 flex-1 gap-0.5 overflow-hidden text-left"
                    >
                      <span className="flex w-full min-w-0 items-center gap-1.5">
                        <HugeiconsIcon
                          icon={source.kind === "TEXT" ? BookOpen01Icon : File01Icon}
                          strokeWidth={1.7}
                          className="size-3.5 shrink-0 text-muted-foreground"
                        />
                        <span className="min-w-0 flex-1 truncate text-xs font-medium">
                          {source.title}
                        </span>
                      </span>
                      <span
                        className={cn(
                          "flex w-full min-w-0 max-w-full flex-wrap items-center gap-1 pl-5 text-[11px]",
                          failed ? "text-destructive" : "text-muted-foreground"
                        )}
                        title={
                          source.errorMessage ?? undefined
                        }
                      >
                        {processing ? (
                          <Spinner
                            className="size-3 shrink-0"
                            role="presentation"
                            aria-label={undefined}
                          />
                        ) : null}
                        <span className="min-w-0 flex-1 truncate">{statusText}</span>
                        {progressLabel ? (
                          <span className="truncate text-[10px]">{progressLabel}</span>
                        ) : null}
                      </span>
                    </button>
                    <div
                      className={cn(
                        "flex shrink-0 items-center gap-0.5",
                        (failed || rateLimited)
                          ? undefined
                          : "opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"
                      )}
                    >
                      {(failed || rateLimited) ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                size="icon-xs"
                                variant="ghost"
                                aria-label={
                                  rateLimited
                                    ? "Resume indexing"
                                    : `Retry indexing ${source.title}`
                                }
                                onClick={() => onRetry(source)}
                              >
                                <HugeiconsIcon icon={Refresh01Icon} strokeWidth={1.8} />
                              </Button>
                            }
                          >
                            <HugeiconsIcon icon={Refresh01Icon} strokeWidth={1.8} />
                          </TooltipTrigger>
                          <TooltipContent>
                            {rateLimited ? "Resume indexing" : "Retry indexing"}
                          </TooltipContent>
                        </Tooltip>
                      ) : null}
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              aria-label={`Delete ${source.title}`}
                              onClick={() => onDelete(source)}
                            />
                          }
                        >
                          <HugeiconsIcon icon={Delete01Icon} strokeWidth={1.8} />
                        </TooltipTrigger>
                        <TooltipContent>Delete source</TooltipContent>
                      </Tooltip>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}

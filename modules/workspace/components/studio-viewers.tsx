"use client"

/* avoid-ai-design-ignore-file: K3 (reading surfaces are deliberate) */

import * as React from "react"

import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowUpRight01Icon,
  Copy01Icon,
  Delete01Icon,
  Download01Icon,
  Edit01Icon,
  Refresh01Icon,
} from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { cn } from "cn"
import { MindMapCanvas } from "@/modules/workspace/components/mind-map-canvas"
import { YouTubeSourcePanel } from "@/modules/workspace/components/youtube-source-panel"
import type { MindMapArtifact } from "@/lib/ai/artifacts/mind-map"
import { MarkdownContent } from "@/components/markdown-content"
import { copyText } from "@/lib/clipboard"
import type { ChatCitation } from "@/lib/chat-types"
import { sourceStatusLabel } from "@/lib/sources/shared"
import { sourceApi } from "@/modules/sources/api"
import { formatBytes, formatRelativeDate, getHost } from "@/lib/format"
import type { SourceKind } from "@/generated/prisma/enums"
import type { SourceDto } from "@/modules/sources/types"
import {
  artifactContentToText,
  artifactLabel,
  isLocalArtifact,
  isUnsupportedArtifact,
  noteTitleFromContent,
} from "@/modules/workspace/studio-utils"
import type { Artifact } from "@/modules/workspace/types"
import {
  StructuredArtifactView,
  artifactSections,
} from "@/modules/workspace/components/artifact-views"

const kindLabels: Record<SourceKind, string> = {
  TEXT: "Pasted text",
  FILE: "File",
  WEBSITE: "Web link",
  YOUTUBE: "YouTube video",
}

function downloadMarkdown(title: string, content: string) {
  const fileName =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "artifact"
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = `${fileName}.md`
  anchor.click()
  URL.revokeObjectURL(url)
}

export function SourceViewer({
  source,
  citation,
  onRetry,
  onOpenChange,
}: {
  source: SourceDto | null
  citation?: ChatCitation | null
  onRetry?: (source: SourceDto) => void
  onOpenChange: (open: boolean) => void
}) {
  const excerptRef = React.useRef<HTMLDivElement>(null)
  // Lists omit extracted text; load the full document only when a source is opened.
  const [detailState, setDetailState] = React.useState<{
    id: string
    source: SourceDto
  } | null>(null)

  React.useEffect(() => {
    if (!source) return
    let active = true
    sourceApi
      .get(source.workspaceId, source.id)
      .then((full) => {
        if (active) setDetailState({ id: full.id, source: full })
      })
      .catch(() => undefined)
    return () => { active = false }
    // Only re-fetch when the opened source changes, not on every list poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source?.id, source?.workspaceId])

  const detail = detailState && source && detailState.id === source.id ? detailState.source : null
  const fullText = detail?.extractedText ?? source?.extractedText ?? ""

  React.useEffect(() => {
    if (!citation || !source) return
    excerptRef.current?.scrollIntoView({ block: "start", behavior: "smooth" })
  }, [citation, source])

  const statusLabel = source ? sourceStatusLabel(source.status) : ""

  return (
    <Sheet open={source !== null} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-[min(96vw,90rem)]">
        <SheetHeader className="pr-10">
          <SheetDescription>
            {source ? kindLabels[source.kind] : "Source"} · Added{" "}
            {source ? formatRelativeDate(source.createdAt) : ""}
          </SheetDescription>
          <SheetTitle className="font-heading break-words">{source?.title}</SheetTitle>
        </SheetHeader>

        {source ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2 px-6 py-2">
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[10px] font-medium ring-1",
                source.status === "READY"
                  ? "bg-chart-2/10 text-chart-4 ring-chart-2/20"
                  : source.status === "PROCESSING"
                    ? "bg-muted text-muted-foreground ring-foreground/10"
                    : "bg-destructive/10 text-destructive ring-destructive/20"
              )}
            >
              {statusLabel}
            </span>
            {source.fileName ? (
              <span
                className="min-w-0 max-w-full truncate text-[11px] text-muted-foreground"
                title={source.fileName}
              >
                {source.fileName}
              </span>
            ) : null}
            {source.fileSize ? (
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {formatBytes(source.fileSize)}
              </span>
            ) : null}
            {getHost(source.originalUrl) ? (
              <span className="min-w-0 max-w-full truncate text-[11px] text-muted-foreground">
                {getHost(source.originalUrl)}
              </span>
            ) : null}

            <span className="ml-auto flex items-center gap-0.5">
              {source.status === "FAILED" && onRetry ? (
                <Button size="sm" variant="ghost" onClick={() => onRetry(source)}>
                  <HugeiconsIcon icon={Refresh01Icon} strokeWidth={1.8} />
                  Retry
                </Button>
              ) : null}
              {fullText ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void copyText(fullText, "Source text copied")
                  }
                >
                  <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.8} />
                  Copy text
                </Button>
              ) : null}
              {source.originalUrl ? (
                <Button
                  variant="secondary"
                  size="sm"
                  nativeButton={false}
                  render={
                    <a href={source.originalUrl} target="_blank" rel="noreferrer" />
                  }
                >
                  Open original
                  <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.8} />
                </Button>
              ) : null}
            </span>
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-8">
          <div className="mx-auto grid max-w-[72rem]">
            {source?.status === "FAILED" ? (
              <div className="mt-4 rounded-2xl bg-destructive/5 p-4 text-xs leading-relaxed text-destructive ring-1 ring-destructive/15">
                <p className="font-medium">This source couldn’t be indexed.</p>
                <p className="mt-1 opacity-90">
                  {source.errorMessage ??
                    "Try again or add the content in another format."}
                </p>
              </div>
            ) : null}

            {source && source.kind === "YOUTUBE" ? (
              <YouTubeSourcePanel key={source.id} source={source} />
            ) : null}

            {citation && source ? (
              <div
                ref={excerptRef}
                className="mt-4 grid gap-2 rounded-2xl bg-primary/5 p-4 ring-1 ring-primary/15 scroll-mt-24"
              >
                <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                  <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground ring-1 ring-primary/35">
                    {citation.refId}
                  </span>
                  <span>
                    Linked excerpt · chunk {citation.chunkIndex + 1}
                    {citation.sectionTitle ? ` · ${citation.sectionTitle}` : ""}
                    {typeof citation.pageNumber === "number"
                      ? ` · page ${citation.pageNumber}`
                      : ""}
                  </span>
                </div>
                <MarkdownContent content={citation.excerpt} />
              </div>
            ) : null}

            {fullText ? (
              <MarkdownContent
                content={fullText}
                className="pt-4 text-sm"
              />
            ) : (
              <p className="pt-6 text-sm text-muted-foreground">
                No text was added for this source.
              </p>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}

export function ArtifactViewer({
  artifact,
  workspaceId,
  onOpenSource,
  onSaveNote,
  onDelete,
  onContentSaved,
  onRetryArtifact,
  onOpenChange,
}: {
  artifact: Artifact | null
  workspaceId: string
  onOpenSource?: (sourceId: string) => void
  onSaveNote?: (artifact: Artifact) => void
  onDelete?: (artifact: Artifact) => void
  onContentSaved?: (updated: Artifact) => void
  onRetryArtifact?: (kind: Artifact["kind"]) => void
  onOpenChange: (open: boolean) => void
}) {
  const [sectionValue, setSectionValue] = React.useState("")
  const [editingArtifactId, setEditingArtifactId] = React.useState<string | null>(
    null
  )
  const [draft, setDraft] = React.useState("")
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const editable = Boolean(artifact && isLocalArtifact(artifact) && onSaveNote)
  const editing = Boolean(artifact && editingArtifactId === artifact.id)
  const failed = artifact?.status === "FAILED"
  const unsupported = Boolean(artifact && isUnsupportedArtifact(artifact))
  const sections = React.useMemo(
    () =>
      artifact && !editing && !failed && !unsupported
        ? artifactSections(artifact)
        : [],
    [artifact, editing, failed, unsupported]
  )

  function startEditing() {
    if (!artifact) return
    setDraft(artifact.content)
    setEditingArtifactId(artifact.id)
  }

  function cancelEditing() {
    setEditingArtifactId(null)
    setDraft("")
  }

  function saveNote() {
    if (!artifact || !onSaveNote) return
    onSaveNote({
      ...artifact,
      title: noteTitleFromContent(draft),
      content: draft,
    })
    cancelEditing()
  }

  function goToSection(id: string) {
    if (!artifact) return
    const targetId = `${artifact.id}-${id}`
    scrollRef.current
      ?.querySelector(`[id="${targetId}"]`)
      ?.scrollIntoView({ block: "start", behavior: "smooth" })
  }

  function handleMapSaved(content: MindMapArtifact) {
    if (!artifact || !onContentSaved) return
    onContentSaved({
      ...artifact,
      structuredContent: content,
      content: artifactContentToText(content),
    })
  }

  return (
    <Sheet open={artifact !== null} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-[min(96vw,98rem)]">
        <SheetHeader className="pr-10">
          <div className="flex flex-wrap items-center gap-2 text-[10px]">
            <span className="rounded-full bg-chart-2/10 px-2 py-0.5 font-medium text-chart-4 ring-1 ring-chart-2/20">
              {artifact ? artifactLabel(artifact) : "Artifact"}
            </span>
            {artifact && isLocalArtifact(artifact) ? (
              <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
                Local note
              </span>
            ) : null}
            {artifact && isUnsupportedArtifact(artifact) ? (
              <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
                Unavailable format
              </span>
            ) : null}
            {artifact?.status === "FAILED" ? (
              <span className="rounded-full bg-destructive/10 px-2 py-0.5 font-medium text-destructive ring-1 ring-destructive/20">
                Failed
              </span>
            ) : null}
          </div>
          <SheetDescription>
            Created {artifact ? formatRelativeDate(artifact.createdAt) : ""}
            {artifact && artifact.sourceIds.length > 0
              ? ` · ${artifact.sourceIds.length} ${artifact.sourceIds.length === 1 ? "source" : "sources"}`
              : ""}
          </SheetDescription>
          <SheetTitle className="font-heading">{artifact?.title}</SheetTitle>
        </SheetHeader>

        <div className="flex flex-wrap items-center gap-1 border-y border-foreground/10 px-6 py-2">
          {sections.length > 1 ? (
            <label className="mr-auto flex min-w-0 items-center gap-2 text-[10px] text-muted-foreground">
              <span className="shrink-0">Jump to</span>
              <select
                value={sectionValue}
                onChange={(event) => {
                  const value = event.target.value
                  setSectionValue(value)
                  if (value) goToSection(value)
                }}
                aria-label="Jump to section"
                className="max-w-44 rounded-lg border border-foreground/10 bg-background px-2 py-1 text-[11px] text-foreground"
              >
                <option value="">Section…</option>
                {sections.map((section, index) => (
                  <option key={section.id} value={section.id}>
                    {index + 1}. {section.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {editable && !editing ? (
            <Button variant="ghost" size="sm" onClick={startEditing}>
              <HugeiconsIcon icon={Edit01Icon} strokeWidth={1.8} />
              Edit
            </Button>
          ) : null}
          {editable && editing ? (
            <>
              <Button variant="ghost" size="sm" onClick={cancelEditing}>
                Cancel
              </Button>
              <Button size="sm" onClick={saveNote}>
                Save
              </Button>
            </>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            disabled={failed || editing || unsupported}
            onClick={() =>
              artifact && void copyText(artifact.content, "Artifact copied")
            }
          >
            <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.8} />
            Copy
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={failed || editing || unsupported}
            onClick={() =>
              artifact && downloadMarkdown(artifact.title, artifact.content)
            }
          >
            <HugeiconsIcon icon={Download01Icon} strokeWidth={1.8} />
            Download
          </Button>
          {artifact && onDelete ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={() => onDelete(artifact)}
            >
              <HugeiconsIcon icon={Delete01Icon} strokeWidth={1.8} />
              Delete
            </Button>
          ) : null}
        </div>

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-6 pb-8">
          <div className="mx-auto grid max-w-[86rem]">
            {failed ? (
              <div className="mt-2 grid gap-3 rounded-2xl bg-destructive/5 p-4 text-xs leading-relaxed text-destructive ring-1 ring-destructive/15 sm:grid-cols-[1fr_auto] sm:items-center">
                <div className="min-w-0">
                  <p className="font-medium">Generation didn’t finish.</p>
                  <p className="mt-1 break-words opacity-90">
                    {artifact?.errorMessage ??
                      "Select a ready source and try again."}
                  </p>
                </div>
                {artifact && !isUnsupportedArtifact(artifact) && onRetryArtifact ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="justify-self-start text-destructive sm:justify-self-end"
                    onClick={() => {
                      onRetryArtifact(artifact.kind)
                      onOpenChange(false)
                    }}
                  >
                    <HugeiconsIcon icon={Refresh01Icon} strokeWidth={1.8} />
                    Try again
                  </Button>
                ) : null}
              </div>
            ) : null}

            {editable && editing ? (
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="grid content-start gap-2">
                  <span className="text-[10px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
                    Edit note
                  </span>
                  <Textarea
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    aria-label="Note content"
                    className="min-h-80 resize-y text-[13px] leading-relaxed"
                  />
                </div>
                <div className="grid content-start gap-2">
                  <span className="text-[10px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
                    Live preview
                  </span>
                  <div className="min-h-80 rounded-3xl border border-foreground/10 bg-card/70 p-4">
                    <MarkdownContent
                      content={draft}
                      citations={artifact?.citations}
                      onCitation={(citation) =>
                        onOpenSource?.(citation.sourceId)
                      }
                    />
                  </div>
                </div>
              </div>
            ) : unsupported ? (
              <div className="mt-2 rounded-2xl bg-muted/40 p-4 text-xs leading-relaxed text-muted-foreground ring-1 ring-foreground/10">
                <p className="font-medium text-foreground">
                  This format is no longer available in Studio.
                </p>
                <p className="mt-1">
                  The saved item is kept from your workspace data, but it cannot be
                  regenerated or exported here.
                </p>
              </div>
            ) : artifact?.structuredContent ? (
              <div className="pt-2">
                {"nodes" in artifact.structuredContent ? (
                  <div
                    id={`${artifact.id}-map-overview`}
                    className="h-[min(78vh,46rem)] min-h-[32rem] w-full scroll-mt-24"
                  >
                    <MindMapCanvas
                      workspaceId={workspaceId}
                      artifactId={artifact.id}
                      content={artifact.structuredContent as MindMapArtifact}
                      onOpenSource={onOpenSource}
                      onContentSaved={handleMapSaved}
                    />
                  </div>
                ) : (
                  <StructuredArtifactView
                    artifact={artifact}
                    onOpenSource={onOpenSource}
                  />
                )}
              </div>
            ) : artifact ? (
              <div className="pt-2">
                <MarkdownContent
                  content={artifact.content}
                  citations={artifact.citations}
                  onCitation={(citation) => onOpenSource?.(citation.sourceId)}
                  idPrefix={artifact.id}
                  className="mx-auto max-w-[86rem]"
                />
              </div>
            ) : null}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}












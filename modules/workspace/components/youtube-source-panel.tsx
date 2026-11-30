"use client"

/* avoid-ai-design-ignore-file: K3 (video + transcript surface is deliberate) */

import * as React from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowUpRight01Icon, PlayIcon, Clock01Icon } from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import type { SourceDto } from "@/modules/sources/types"
import { formatTimestamp, youTubeUrlAt } from "@/lib/sources/youtube/url"

type TranscriptSegment = { id: string; startSeconds: number; endSeconds: number; text: string }
type TranscriptPayload = {
  status: string
  kind: string
  language: string | null
  segments: TranscriptSegment[]
  errorMessage: string | null
}

type YouTubeMeta = {
  videoId?: string
  url?: string
  canonicalUrl?: string
  title?: string | null
  channel?: string | null
  thumbnailUrl?: string | null
  durationSeconds?: number | null
  publishedAt?: string | null
  transcriptStatus?: string
  transcriptKind?: string
  transcriptLanguage?: string | null
}

const TRANSCRIPT_STATUS_LABELS: Record<string, string> = {
  READY: "Transcript available",
  UNAVAILABLE: "No transcript available",
  RESTRICTED: "Transcript restricted",
  FAILED: "Transcript couldn’t be loaded",
  NONE: "No transcript",
  PENDING: "Loading transcript…",
}

export function YouTubeSourcePanel({ source }: { source: SourceDto }) {
  const meta = (source.metadata ?? {}) as YouTubeMeta
  const [transcript, setTranscript] = React.useState<TranscriptPayload | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [showAll, setShowAll] = React.useState(false)

  const videoId = meta.videoId ?? null
  const watchUrl = meta.canonicalUrl ?? source.originalUrl ?? (videoId ? youTubeUrlAt(videoId) : null)

  React.useEffect(() => {
    let active = true
    fetch(`/api/workspaces/${encodeURIComponent(source.workspaceId)}/sources/${encodeURIComponent(source.id)}/transcript`)
      .then((r) => r.json())
      .then((payload) => {
        if (active) setTranscript((payload?.data ?? payload) as TranscriptPayload)
      })
      .catch(() => { if (active) setTranscript(null) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [source.workspaceId, source.id])

  const transcriptStatus = transcript?.status ?? meta.transcriptStatus ?? (loading ? "PENDING" : "NONE")
  const segments = transcript?.segments ?? []
  const preview = showAll ? segments : segments.slice(0, 12)

  return (
    <div className="mt-4 grid gap-3 rounded-3xl border border-foreground/10 bg-card/70 p-4">
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <a
          href={watchUrl ?? undefined}
          target="_blank"
          rel="noreferrer"
          className="group relative aspect-video overflow-hidden rounded-2xl bg-muted"
        >
          {meta.thumbnailUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={meta.thumbnailUrl} alt="" className="size-full object-cover" />
          ) : null}
          <span className="absolute inset-0 grid place-items-center bg-black/25 opacity-0 transition-opacity group-hover:opacity-100">
            <span className="grid size-9 place-items-center rounded-full bg-white/90 text-black">
              <HugeiconsIcon icon={PlayIcon} strokeWidth={2} className="size-4" />
            </span>
          </span>
        </a>

        <div className="grid content-start gap-1.5">
          <p className="font-heading text-sm font-semibold leading-tight">{meta.title ?? source.title}</p>
          {meta.channel ? <p className="text-[11px] text-muted-foreground">{meta.channel}</p> : null}
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
            {meta.durationSeconds != null ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-1.5 py-0.5">
                <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.8} className="size-3" />
                {formatTimestamp(meta.durationSeconds)}
              </span>
            ) : null}
            <span className="rounded-full bg-muted px-1.5 py-0.5">
              {TRANSCRIPT_STATUS_LABELS[transcriptStatus] ?? transcriptStatus}
            </span>
            {(transcript?.kind ?? meta.transcriptKind) === "AUTO_GENERATED" ? (
              <span className="rounded-full bg-muted px-1.5 py-0.5">Auto-generated captions</span>
            ) : null}
            {(transcript?.language ?? meta.transcriptLanguage) ? (
              <span className="rounded-full bg-muted px-1.5 py-0.5">{transcript?.language ?? meta.transcriptLanguage}</span>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {watchUrl ? (
              <Button size="sm" variant="secondary" nativeButton={false} render={<a href={watchUrl} target="_blank" rel="noreferrer" />}>
                <HugeiconsIcon icon={PlayIcon} strokeWidth={1.8} />
                Watch on YouTube
                <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.8} />
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {transcriptStatus === "READY" && segments.length > 0 ? (
        <div className="grid gap-1.5">
          <span className="text-[10px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
            Transcript · {segments.length} segments
          </span>
          <div className="max-h-72 overflow-y-auto rounded-2xl border border-foreground/10 bg-background/60">
            <ol className="divide-y divide-foreground/5">
              {preview.map((segment) => {
                const href = videoId ? youTubeUrlAt(videoId, segment.startSeconds) : watchUrl
                return (
                  <li key={segment.id} className="flex gap-2 px-3 py-1.5 text-[11px] leading-relaxed">
                    <a
                      href={href ?? undefined}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-px shrink-0 rounded-md bg-primary/10 px-1.5 py-0.5 font-medium tabular-nums text-primary hover:bg-primary/20"
                      title="Open at this timestamp"
                    >
                      {formatTimestamp(segment.startSeconds)}
                    </a>
                    <span className="min-w-0 text-foreground/85">{segment.text}</span>
                  </li>
                )
              })}
            </ol>
          </div>
          {segments.length > 12 ? (
            <Button size="sm" variant="ghost" onClick={() => setShowAll((v) => !v)}>
              {showAll ? "Show less" : `Show all ${segments.length}`}
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          {TRANSCRIPT_STATUS_LABELS[transcriptStatus] ?? "No transcript"}
          {transcript?.errorMessage ? ` ${transcript.errorMessage}` : ""}
          {transcriptStatus !== "READY" ? " Timestamp-aware answers need captions; title/description are still indexed." : ""}
        </p>
      )}
    </div>
  )
}

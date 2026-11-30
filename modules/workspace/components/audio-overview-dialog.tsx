"use client"

/* avoid-ai-design-ignore-file: K3 (audio studio surface is deliberate) */

import * as React from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { AudioWaveformIcon, StopIcon } from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { errorMessage, streamNdjson } from "@/lib/api/client"
import type { ArtifactItem } from "@/lib/artifact-types"
import type {
  AudioOverviewArtifact,
  AudioOverviewDuration,
  AudioOverviewStyle,
} from "@/lib/ai/artifacts/audio-overview"
import type { ArtifactStreamEvent } from "@/lib/artifact-types"
import { AudioPlayer } from "./audio-player"

type AudioEvent =
  | ArtifactStreamEvent
  | { type: "status"; phase: string; message?: string }
  | { type: "progress"; completedSegments: number; totalSegments: number }
  | { type: "script"; script: AudioOverviewArtifact["script"] }
  | { type: "error"; message: string }

const STYLES: { value: AudioOverviewStyle; label: string; hint: string }[] = [
  { value: "conversational", label: "Conversational", hint: "Two-speaker podcast" },
  { value: "lecture", label: "Lecture", hint: "Single-speaker" },
  { value: "concise", label: "Concise", hint: "Short overview" },
  { value: "detailed", label: "Detailed", hint: "In-depth discussion" },
  { value: "exam-revision", label: "Exam revision", hint: "Revision focus" },
  { value: "topic-explanation", label: "Topic explanation", hint: "Topic-specific" },
]

const DURATIONS: { value: AudioOverviewDuration; label: string }[] = [
  { value: "short", label: "Short (~3 min)" },
  { value: "medium", label: "Medium (~6 min)" },
  { value: "long", label: "Long (~10 min)" },
]

const PHASE_LABELS: Record<string, string> = {
  pending: "Preparing…",
  "loading-context": "Reading your sources…",
  "writing-script": "Writing a grounded script…",
  "validating-script": "Checking source grounding…",
  "formatting-dialogue": "Formatting dialogue…",
  "generating-audio": "Generating speech…",
  "processing-audio": "Processing audio…",
  storing: "Saving…",
  ready: "Ready",
}

export function AudioOverviewDialog({
  workspaceId,
  sourceIds,
  sourceCount,
  open,
  onOpenChange,
  onCreated,
}: {
  workspaceId: string
  sourceIds: string[]
  sourceCount: number
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated?: (artifact: ArtifactItem) => void
}) {
  const [style, setStyle] = React.useState<AudioOverviewStyle>("conversational")
  const [duration, setDuration] = React.useState<AudioOverviewDuration>("medium")
  const [language, setLanguage] = React.useState("English")
  const [focus, setFocus] = React.useState("")
  const [phase, setPhase] = React.useState<string | null>(null)
  const [progress, setProgress] = React.useState<{ completed: number; total: number } | null>(null)
  const [result, setResult] = React.useState<ArtifactItem | null>(null)
  const abortRef = React.useRef<AbortController | null>(null)

  const busy = phase !== null && phase !== "ready"

  async function generate() {
    if (sourceIds.length === 0) {
      toast.error("Select at least one ready source.")
      return
    }
    const controller = new AbortController()
    abortRef.current = controller
    setResult(null)
    setProgress(null)
    setPhase("pending")

    try {
      await streamNdjson<AudioEvent>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/audio-overviews`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceIds,
            config: { style, duration, language: language.trim() || "English", focus: focus.trim() || undefined },
          }),
        },
        (event) => {
          if (event.type === "status") setPhase((event as { phase: string }).phase)
          else if (event.type === "progress") {
            const p = event as { completedSegments: number; totalSegments: number }
            setProgress({ completed: p.completedSegments, total: p.totalSegments })
          } else if (event.type === "artifact") {
            const artifact = (event as { artifact: ArtifactItem }).artifact
            setResult(artifact)
            setPhase("ready")
            onCreated?.(artifact)
            if (artifact.status === "FAILED") toast.error(artifact.errorMessage ?? "Audio overview failed.")
            else if (artifact.status === "CANCELLED") toast("Audio overview stopped")
          } else if (event.type === "error") {
            toast.error((event as { message: string }).message)
          }
        },
        controller.signal
      )
    } catch (cause) {
      if (controller.signal.aborted) toast("Audio overview stopped")
      else toast.error(errorMessage(cause))
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      setPhase((p) => (p === "ready" ? "ready" : null))
    }
  }

  function stop() {
    abortRef.current?.abort()
  }

  const audioContent = result?.content as AudioOverviewArtifact | undefined
  const audioUrl = audioContent?.audio?.url

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-heading">
            <HugeiconsIcon icon={AudioWaveformIcon} strokeWidth={1.8} className="size-4" />
            Audio overview
          </DialogTitle>
          <DialogDescription>
            Turn your {sourceCount} selected {sourceCount === 1 ? "source" : "sources"} into a grounded, spoken overview. Requested length is approximate.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">Style</span>
            <div className="grid grid-cols-2 gap-1.5">
              {STYLES.map((s) => (
                <button
                  key={s.value}
                  type="button"
                  disabled={busy}
                  onClick={() => setStyle(s.value)}
                  className={`rounded-2xl border px-3 py-2 text-left text-[11px] transition-colors ${style === s.value ? "border-primary bg-primary/10" : "border-foreground/10 hover:bg-muted/60"}`}
                >
                  <span className="font-medium">{s.label}</span>
                  <span className="block text-[10px] text-muted-foreground">{s.hint}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-[11px] text-muted-foreground">
              Length
              <select value={duration} onChange={(e) => setDuration(e.target.value as AudioOverviewDuration)} disabled={busy} className="rounded-xl border border-foreground/10 bg-background px-2 py-1.5 text-[12px]">
                {DURATIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-[11px] text-muted-foreground">
              Language
              <Input value={language} onChange={(e) => setLanguage(e.target.value)} disabled={busy} placeholder="English" className="text-[12px]" />
            </label>
          </div>

          <label className="grid gap-1 text-[11px] text-muted-foreground">
            Focus (optional)
            <Textarea value={focus} onChange={(e) => setFocus(e.target.value)} disabled={busy} placeholder="e.g. focus on chapter 3 / exam key terms" className="min-h-14 text-[12px]" maxLength={300} />
          </label>

          {busy ? (
            <div className="grid gap-2 rounded-2xl border border-foreground/10 bg-muted/30 px-3 py-2.5">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>{PHASE_LABELS[phase ?? ""] ?? phase}</span>
                {progress ? <span className="tabular-nums">{progress.completed}/{progress.total}</span> : null}
              </div>
              {progress ? (
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${(progress.completed / Math.max(1, progress.total)) * 100}%` }} />
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2">
            {busy ? (
              <Button variant="secondary" size="sm" onClick={stop}>
                <HugeiconsIcon icon={StopIcon} strokeWidth={1.8} />
                Stop
              </Button>
            ) : null}
            <Button size="sm" disabled={busy || sourceIds.length === 0} onClick={() => void generate()}>
              {result ? "Regenerate" : "Generate audio overview"}
            </Button>
          </div>

          {audioUrl && audioContent ? (
            <div className="grid gap-3 border-t border-foreground/10 pt-3">
              <AudioPlayer src={audioUrl} downloadUrl={`${audioUrl}&download=1`} title={audioContent.title} resumeKey={result?.id} />
              <details className="rounded-2xl border border-foreground/10 bg-card/70 p-3">
                <summary className="cursor-pointer text-[11px] font-medium">Transcript</summary>
                <pre className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-foreground/85">{audioContent.transcript}</pre>
              </details>
              <p className="text-[10px] text-muted-foreground">
                {audioContent.durationSeconds != null ? `Duration ${Math.round(audioContent.durationSeconds)}s · ` : ""}
                {audioContent.estimatedDurationSeconds != null ? `est. ${Math.round(audioContent.estimatedDurationSeconds)}s · ` : ""}
                provider {audioContent.provider} · {audioContent.model} · {audioContent.audioFormat}
                {audioContent.durationTarget ? ` · target ${audioContent.durationTarget}` : ""}
              </p>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}



"use client"

/* avoid-ai-design-ignore-file: K3 (media player is a deliberate dense surface) */

import * as React from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  PlayIcon,
  PauseIcon,
  Download01Icon,
  VolumeHighIcon,
  VolumeOffIcon,
  Forward01Icon,
  Backward01Icon,
} from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"

const SPEEDS = [0.75, 1, 1.25, 1.5, 2]

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0:00"
  const total = Math.max(0, Math.floor(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m)
  const ss = String(s).padStart(2, "0")
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

export function AudioPlayer({
  src,
  downloadUrl,
  title,
  resumeKey,
}: {
  src: string
  downloadUrl?: string
  title?: string
  /** Persist playback position across reloads. */
  resumeKey?: string
}) {
  const audioRef = React.useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = React.useState(false)
  const [duration, setDuration] = React.useState(0)
  const [current, setCurrent] = React.useState(0)
  const [rate, setRate] = React.useState(1)
  const [muted, setMuted] = React.useState(false)
  const [volume, setVolume] = React.useState(1)
  const [error, setError] = React.useState<string | null>(null)

  const storageKey = resumeKey ? `talune:audio-pos:${resumeKey}` : null

  React.useEffect(() => {
    const el = audioRef.current
    if (!el) return
    const onLoaded = () => {
      setDuration(el.duration || 0)
      if (storageKey) {
        try {
          const saved = Number(window.localStorage.getItem(storageKey) ?? "0")
          if (saved > 0 && saved < (el.duration || Infinity) - 2) el.currentTime = saved
        } catch { /* ignore */ }
      }
    }
    const onTime = () => setCurrent(el.currentTime)
    const onEnd = () => { setPlaying(false); if (storageKey) { try { window.localStorage.removeItem(storageKey) } catch {} } }
    const onError = () => setError("Audio couldn’t be loaded.")
    el.addEventListener("loadedmetadata", onLoaded)
    el.addEventListener("timeupdate", onTime)
    el.addEventListener("ended", onEnd)
    el.addEventListener("error", onError)
    return () => {
      el.removeEventListener("loadedmetadata", onLoaded)
      el.removeEventListener("timeupdate", onTime)
      el.removeEventListener("ended", onEnd)
      el.removeEventListener("error", onError)
    }
  }, [src, storageKey])

  // Persist position.
  React.useEffect(() => {
    if (!storageKey) return
    const id = window.setInterval(() => {
      const el = audioRef.current
      if (el && !el.paused && el.currentTime > 0) {
        try { window.localStorage.setItem(storageKey, String(el.currentTime)) } catch {}
      }
    }, 2000)
    return () => window.clearInterval(id)
  }, [storageKey])

  function toggle() {
    const el = audioRef.current
    if (!el) return
    if (el.paused) { void el.play(); setPlaying(true) } else { el.pause(); setPlaying(false) }
  }

  function seek(value: number) {
    const el = audioRef.current
    if (!el) return
    el.currentTime = Math.max(0, Math.min(value, duration || value))
  }

  function skip(delta: number) { seek((audioRef.current?.currentTime ?? 0) + delta) }

  function changeRate(r: number) {
    setRate(r)
    if (audioRef.current) audioRef.current.playbackRate = r
  }

  function changeVolume(v: number) {
    setVolume(v)
    if (audioRef.current) { audioRef.current.volume = v; audioRef.current.muted = v === 0 }
    setMuted(v === 0)
  }

  const progress = duration > 0 ? (current / duration) * 100 : 0

  return (
    <div className="grid gap-3 rounded-3xl border border-foreground/10 bg-card/80 p-4">
      <audio ref={audioRef} src={src} preload="metadata" className="hidden" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
      {title ? <p className="truncate text-xs font-medium text-muted-foreground">{title}</p> : null}

      {/* Seek */}
      <div className="grid gap-1">
        <input
          type="range"
          min={0}
          max={duration || 0}
          step={0.1}
          value={current}
          onChange={(e) => seek(Number(e.target.value))}
          aria-label="Seek"
          className="w-full accent-[var(--primary)]"
          style={{ background: `linear-gradient(to right, var(--primary) ${progress}%, var(--muted) ${progress}%)` }}
        />
        <div className="flex justify-between text-[10px] tabular-nums text-muted-foreground">
          <span>{formatTime(current)}</span>
          <span>{formatTime(duration)}</span>
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button size="icon-sm" variant="ghost" aria-label="Back 10 seconds" onClick={() => skip(-10)}>
          <HugeiconsIcon icon={Backward01Icon} strokeWidth={1.8} />
        </Button>
        <Button size="icon" aria-label={playing ? "Pause" : "Play"} onClick={toggle} className="size-11 rounded-full">
          <HugeiconsIcon icon={playing ? PauseIcon : PlayIcon} strokeWidth={2} className="size-5" />
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="Forward 10 seconds" onClick={() => skip(10)}>
          <HugeiconsIcon icon={Forward01Icon} strokeWidth={1.8} />
        </Button>

        <label className="ml-2 flex items-center gap-1 text-[10px] text-muted-foreground">
          Speed
          <select value={rate} onChange={(e) => changeRate(Number(e.target.value))} className="rounded-lg border border-foreground/10 bg-background px-1.5 py-1" aria-label="Playback speed">
            {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
          </select>
        </label>

        <span className="ml-1 flex items-center gap-1.5">
          <Button size="icon-xs" variant="ghost" aria-label={muted ? "Unmute" : "Mute"} onClick={() => { setMuted((m) => !m); if (audioRef.current) audioRef.current.muted = !muted }}>
            <HugeiconsIcon icon={muted ? VolumeOffIcon : VolumeHighIcon} strokeWidth={1.8} />
          </Button>
          <input type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume} onChange={(e) => changeVolume(Number(e.target.value))} aria-label="Volume" className="w-20 accent-[var(--primary)]" />
        </span>

        {downloadUrl ? (
          <Button size="sm" variant="secondary" nativeButton={false} render={<a href={downloadUrl} download />} className="ml-auto">
            <HugeiconsIcon icon={Download01Icon} strokeWidth={1.8} />
            Download
          </Button>
        ) : null}
      </div>

      {error ? <p className="text-[11px] text-destructive">{error}</p> : null}
    </div>
  )
}

"use client"

import * as React from "react"

import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowLeft02Icon,
  ArrowRight02Icon,
  Refresh01Icon,
  ShuffleIcon,
} from "@hugeicons/core-free-icons"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { MarkdownContent } from "@/components/markdown-content"
import type { ResolvedFlashcardsArtifactContent } from "@/lib/ai/artifacts/schemas"
import { EvidenceRef } from "./artifact-evidence"
import {
  StudyEmpty,
  StudyHint,
  StudyKey,
  StudyLoading,
  StudyMeter,
  StudySegments,
} from "./study-primitives"
import {
  buildStudyOrder,
  countStudyFilters,
  emptyFlashcardProgress,
  flashcardProgressKey,
  parseFlashcardProgress,
  readStudyStorage,
  seededRandom,
  subscribeStudyStorage,
  writeStudyStorage,
  type CardMark,
  type FlashcardProgress,
  type MarkMap,
  type StudyFilter,
} from "./study-session"

const FILTERS: ReadonlyArray<{ value: StudyFilter; label: string; hint: string }> = [
  { value: "all", label: "All cards", hint: "Every card, with cards needing work first" },
  { value: "needs-work", label: "Needs work", hint: "Cards marked again or difficult" },
  { value: "unseen", label: "Unseen", hint: "Cards you have not marked yet" },
  { value: "difficult", label: "Difficult", hint: "Cards marked difficult" },
  { value: "known", label: "Known", hint: "Cards marked known" },
]

const MARK_LABELS: Record<CardMark, string> = {
  again: "Again",
  difficult: "Difficult",
  known: "Known",
}

const getServerStorageSnapshot = () => null

/**
 * Inline 3D card styles. Kept out of the CSS module so the flip never depends
 * on CSS-module scoping surviving the Tailwind/Turbopack pipeline.
 */
const FACE_BASE: React.CSSProperties = {
  position: "absolute",
  inset: 0,
  display: "flex",
  flexDirection: "column",
  padding: "1.25rem",
  borderRadius: 28,
  border: "1px solid var(--border)",
  boxShadow: "0 20px 45px -22px rgb(0 0 0 / 0.4)",
  backfaceVisibility: "hidden",
  WebkitBackfaceVisibility: "hidden",
  cursor: "pointer",
  overflow: "hidden",
}

function FaceHeader({ label, side }: { label: string; side: string }) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-3">
      <span className="rounded-full bg-foreground/5 px-2.5 py-1 text-[10px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
        {label}
      </span>
      <span className="text-[11px] text-muted-foreground">{side}</span>
    </div>
  )
}

function FaceFooter({ text }: { text: string }) {
  return (
    <div className="shrink-0 pt-2 text-center text-[11px] text-muted-foreground">
      {text}
    </div>
  )
}

type PointerStart = { id: number; x: number; y: number; time: number; moved: boolean }

export function FlashcardsViewer({
  content,
  artifactId,
  onOpenSource,
  loading = false,
}: {
  content: ResolvedFlashcardsArtifactContent
  artifactId: string
  onOpenSource?: (sourceId: string) => void
  loading?: boolean
}) {
  const cards = content.cards
  const cardCount = cards.length
  const storageKey = flashcardProgressKey(artifactId)

  const getStorageSnapshot = React.useCallback(
    () => readStudyStorage(storageKey),
    [storageKey]
  )
  const storedRaw = React.useSyncExternalStore(
    subscribeStudyStorage,
    getStorageSnapshot,
    getServerStorageSnapshot
  )
  const progress = React.useMemo(
    () => parseFlashcardProgress(storedRaw),
    [storedRaw]
  )

  const [filter, setFilter] = React.useState<StudyFilter>("all")
  const [shuffle, setShuffle] = React.useState(false)
  const [sessionSnapshot, setSessionSnapshot] = React.useState<MarkMap | null>(null)
  const [sessionSeed, setSessionSeed] = React.useState(0)
  const [position, setPosition] = React.useState(0)
  const [revealed, setRevealed] = React.useState(false)
  const [sessionTally, setSessionTally] = React.useState({
    again: 0,
    difficult: 0,
    known: 0,
  })
  const [dragX, setDragX] = React.useState(0)
  const [dragging, setDragging] = React.useState(false)
  const pointerStart = React.useRef<PointerStart | null>(null)

  const deckMarks = sessionSnapshot ?? progress.marks
  const order = React.useMemo(
    () =>
      buildStudyOrder({
        total: cardCount,
        marks: deckMarks,
        filter,
        shuffle,
        random: seededRandom(sessionSeed),
      }),
    [cardCount, deckMarks, filter, sessionSeed, shuffle]
  )

  const counts = React.useMemo(
    () => countStudyFilters(cardCount, progress.marks),
    [cardCount, progress.marks]
  )
  const currentIndex = order[position]
  const current = currentIndex === undefined ? undefined : cards[currentIndex]
  const completed = order.length > 0 && position >= order.length
  const emptySubset = order.length === 0 && cardCount > 0

  const restart = React.useCallback(
    (options?: { filter?: StudyFilter; shuffle?: boolean; marks?: MarkMap }) => {
      const nextFilter = options?.filter ?? filter
      const nextShuffle = options?.shuffle ?? shuffle
      const marks = options?.marks ?? progress.marks
      setFilter(nextFilter)
      setShuffle(nextShuffle)
      setSessionSnapshot(marks)
      setSessionSeed((seed) => seed + 1)
      setPosition(0)
      setRevealed(false)
      setSessionTally({ again: 0, difficult: 0, known: 0 })
    },
    [filter, shuffle, progress.marks]
  )

  const chooseFilter = React.useCallback(
    (next: StudyFilter) => restart({ filter: next }),
    [restart]
  )

  const toggleShuffle = React.useCallback(
    () => restart({ shuffle: !shuffle }),
    [restart, shuffle]
  )

  const goBack = React.useCallback(() => {
    setPosition((currentPosition) => Math.max(0, currentPosition - 1))
    setRevealed(false)
  }, [])

  const goForward = React.useCallback(() => {
    setPosition((currentPosition) => Math.min(order.length, currentPosition + 1))
    setRevealed(false)
  }, [order.length])

  const toggleReveal = React.useCallback(() => setRevealed((value) => !value), [])

  const markCurrent = React.useCallback(
    (mark: CardMark) => {
      if (currentIndex === undefined || position >= order.length) return

      const nextMarks: MarkMap = {
        ...deckMarks,
        [String(currentIndex)]: mark,
      }
      setSessionSnapshot(nextMarks)

      const next: FlashcardProgress = {
        version: 1,
        marks: nextMarks,
        updatedAt: Date.now(),
      }
      writeStudyStorage(storageKey, JSON.stringify(next))
      setSessionTally((currentTally) => ({
        ...currentTally,
        [mark]: currentTally[mark] + 1,
      }))
      goForward()
    },
    [
      currentIndex,
      deckMarks,
      goForward,
      order.length,
      position,
      storageKey,
    ]
  )

  const clearProgress = React.useCallback(() => {
    writeStudyStorage(storageKey, null)
    const cleared = emptyFlashcardProgress()
    restart({ filter: "all", shuffle: false, marks: cleared.marks })
  }, [restart, storageKey])

  React.useEffect(() => {
    if (loading || cardCount === 0 || completed) return

    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return

      const interactive = Boolean(target?.closest("button, a"))
      const key = event.key.toLowerCase()

      if (key === "arrowleft") {
        event.preventDefault()
        goBack()
        return
      }
      if (key === "arrowright") {
        event.preventDefault()
        goForward()
        return
      }
      if (interactive && (key === " " || key === "enter")) return

      if (key === " " || key === "enter") {
        event.preventDefault()
        toggleReveal()
      } else if (key === "k" || key === "3") {
        event.preventDefault()
        markCurrent("known")
      } else if (key === "d" || key === "2") {
        event.preventDefault()
        markCurrent("difficult")
      } else if (key === "a" || key === "1") {
        event.preventDefault()
        markCurrent("again")
      } else if (key === "f") {
        event.preventDefault()
        toggleReveal()
      } else if (key === "s") {
        event.preventDefault()
        toggleShuffle()
      } else if (key === "r") {
        event.preventDefault()
        restart()
      }
    }

    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [
    cardCount,
    completed,
    goBack,
    goForward,
    loading,
    markCurrent,
    restart,
    toggleReveal,
    toggleShuffle,
  ])

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return
    if ((event.target as HTMLElement).closest("button, a")) return
    pointerStart.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      time: Date.now(),
      moved: false,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const start = pointerStart.current
    if (!start || start.id !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (!start.moved && Math.abs(dy) > Math.abs(dx)) return
    start.moved = true
    setDragX(Math.max(-120, Math.min(120, dx)))
  }

  function handlePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const start = pointerStart.current
    if (!start || start.id !== event.pointerId) return
    pointerStart.current = null
    setDragging(false)
    setDragX(0)

    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    const velocity = Math.abs(dx) / Math.max(1, Date.now() - start.time)

    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) {
      toggleReveal()
      return
    }
    if (Math.abs(dy) > Math.abs(dx)) return
    if (Math.abs(dx) >= 64 || velocity > 0.35) {
      if (dx < 0) goForward()
      else goBack()
    }
  }

  function handlePointerCancel() {
    pointerStart.current = null
    setDragging(false)
    setDragX(0)
  }

  if (loading) return <StudyLoading label="Preparing your deck…" />

  if (cardCount === 0) {
    return (
      <StudyEmpty
        title="No cards to study yet"
        description="This deck is empty. Generate cards with a ready source to start a session."
      />
    )
  }

  return (
    <div className="grid min-w-0 gap-4">
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="grid gap-0.5">
            <span className="text-[11px] text-muted-foreground">Study set</span>
            <p className="font-heading text-base font-semibold tracking-tight">
              {completed
                ? "Session complete"
                : emptySubset
                  ? "Empty study set"
                  : `Card ${position + 1} of ${order.length}`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <Button
              type="button"
              size="xs"
              variant={shuffle ? "secondary" : "ghost"}
              aria-pressed={shuffle}
              onClick={toggleShuffle}
            >
              <HugeiconsIcon icon={ShuffleIcon} strokeWidth={1.8} />
              Shuffle
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={() => restart()}>
              <HugeiconsIcon icon={Refresh01Icon} strokeWidth={1.8} />
              Restart
            </Button>
          </div>
        </div>

        <StudyMeter
          value={completed ? order.length : position}
          max={order.length}
          label="Cards completed in this session"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <StudySegments
            label="Cards to study"
            options={FILTERS.map((option) => ({
              ...option,
              label: `${option.label} (${counts[option.value]})`,
            }))}
            value={filter}
            onChange={chooseFilter}
          />
          <span className="text-[11px] text-muted-foreground">
            Saved: {counts.known} known, {counts.difficult} difficult,{" "}
            {counts["needs-work"] - counts.difficult} again
          </span>
        </div>
      </div>

      {emptySubset ? (
        <StudyEmpty
          title="No cards in this set"
          description="Nothing is marked in this subset yet. Switch to all cards or choose another filter."
          action={
            <Button type="button" onClick={() => chooseFilter("all")}>
              Study all cards
            </Button>
          }
        />
      ) : completed ? (
        <div className="grid justify-items-center gap-4 rounded-3xl bg-muted/25 px-6 py-12 text-center">
          <div className="grid gap-1">
            <span className="text-[11px] text-muted-foreground">Session complete</span>
            <h3 className="font-heading text-lg font-semibold tracking-tight">
              You covered {order.length} {order.length === 1 ? "card" : "cards"}
            </h3>
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              Marks are saved on this device and shape the order of your next session.
            </p>
          </div>
          <div className="grid w-full max-w-sm grid-cols-3 gap-2 text-center">
            {(Object.keys(MARK_LABELS) as CardMark[]).map((mark) => (
              <div key={mark} className="rounded-2xl bg-background/60 px-2 py-3">
                <p className="font-heading text-lg font-semibold tabular-nums">
                  {sessionTally[mark]}
                </p>
                <p className="text-[11px] text-muted-foreground">{MARK_LABELS[mark]}</p>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <Button type="button" onClick={() => restart()}>
              Study this set again
            </Button>
            <Button type="button" variant="outline" onClick={() => chooseFilter("needs-work")}>
              Review flagged cards
            </Button>
            <Button type="button" variant="ghost" onClick={clearProgress}>
              Clear saved marks
            </Button>
          </div>
        </div>
      ) : current ? (
        <>
          <div
            className="relative mx-auto w-full max-w-2xl select-none"
            style={{ perspective: 1400, touchAction: "pan-y", height: "clamp(19rem, 52vh, 32rem)" }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
          >
            {/* Stacked deck behind the active card. */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-4 -bottom-2 rounded-[28px] bg-muted/50 ring-1 ring-foreground/10"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-2 -bottom-1 rounded-[28px] bg-card ring-1 ring-foreground/10"
            />

            <div
              style={{
                height: "100%",
                transform: dragX ? `translateX(${dragX}px)` : undefined,
                transition: dragging ? "none" : "transform 180ms cubic-bezier(0.23,1,0.32,1)",
              }}
            >
              <div
                data-flipped={revealed}
                style={{
                  position: "relative",
                  width: "100%",
                  height: "100%",
                  transformStyle: "preserve-3d",
                  transition: "transform 420ms cubic-bezier(0.23,1,0.32,1)",
                  transform: revealed ? "rotateY(180deg)" : "rotateY(0deg)",
                }}
              >
                {/* FRONT */}
                <div
                  role="button"
                  tabIndex={revealed ? -1 : 0}
                  inert={revealed}
                  aria-label={`Card ${position + 1} front. Activate to reveal the answer.`}
                  onClick={toggleReveal}
                  onKeyDown={(event) => {
                    if (event.key !== " " && event.key !== "Enter") return
                    event.preventDefault()
                    event.stopPropagation()
                    toggleReveal()
                  }}
                  style={{
                    ...FACE_BASE,
                    background:
                      "linear-gradient(160deg, var(--card), color-mix(in oklch, var(--chart-2) 12%, var(--card)))",
                    borderColor: "color-mix(in oklch, var(--chart-2) 45%, transparent)",
                  }}
                >
                  <FaceHeader label="Front" side={revealed ? "Answer showing" : "Tap to flip"} />
                  <div className="grid flex-1 place-items-center overflow-y-auto px-1 py-6 text-center">
                    <MarkdownContent
                      content={current.front}
                      className="text-lg leading-relaxed font-medium text-foreground sm:text-xl"
                    />
                  </div>
                  <FaceFooter text="Space / tap to reveal" />
                </div>

                {/* BACK */}
                <div
                  role="button"
                  tabIndex={revealed ? 0 : -1}
                  inert={!revealed}
                  aria-label={`Card ${position + 1} back. Activate to show the front.`}
                  onClick={toggleReveal}
                  onKeyDown={(event) => {
                    if (event.key !== " " && event.key !== "Enter") return
                    event.preventDefault()
                    event.stopPropagation()
                    toggleReveal()
                  }}
                  style={{
                    ...FACE_BASE,
                    transform: "rotateY(180deg)",
                    background:
                      "linear-gradient(160deg, var(--card), color-mix(in oklch, var(--chart-4) 14%, var(--card)))",
                    borderColor: "color-mix(in oklch, var(--chart-4) 45%, transparent)",
                  }}
                >
                  <FaceHeader label="Back" side="Tap to flip back" />
                  <div className="grid flex-1 place-items-center overflow-y-auto px-1 py-6 text-center">
                    <MarkdownContent
                      content={current.back}
                      className="text-base leading-relaxed text-foreground sm:text-lg"
                    />
                  </div>
                  <FaceFooter text="Space / tap to flip back" />
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={position === 0}
                onClick={goBack}
              >
                <HugeiconsIcon icon={ArrowLeft02Icon} strokeWidth={1.8} />
                Previous
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={position >= order.length - 1}
                onClick={goForward}
              >
                Next
                <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={1.8} />
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { mark: "again" as CardMark, key: "1", className: "border-destructive/30 text-destructive hover:bg-destructive/10" },
                  { mark: "difficult" as CardMark, key: "2", className: "border-chart-4/30 text-chart-4 hover:bg-chart-4/10" },
                  { mark: "known" as CardMark, key: "3", className: "border-chart-2/30 text-chart-2 hover:bg-chart-2/10" },
                ]
              ).map(({ mark, key, className }) => {
                const active = deckMarks[String(currentIndex)] === mark
                return (
                  <Button
                    key={mark}
                    type="button"
                    size="sm"
                    variant={active ? "secondary" : "outline"}
                    className={cn(active && "ring-1 ring-primary/30", className)}
                    aria-pressed={active}
                    aria-label={`${MARK_LABELS[mark]} — key ${key}`}
                    onClick={() => markCurrent(mark)}
                  >
                    <StudyKey>{key}</StudyKey>
                    {MARK_LABELS[mark]}
                  </Button>
                )
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <EvidenceRef evidence={current} onOpenSource={onOpenSource} />
              <span
                className="min-w-0 max-w-full truncate text-[11px] text-muted-foreground"
                title={current.sourceTitle}
              >
                {current.sourceTitle}
              </span>
            </div>
            <StudyHint>
              <StudyKey>Space</StudyKey> flip
              <StudyKey>←</StudyKey>
              <StudyKey>→</StudyKey> move
              <StudyKey>1</StudyKey>
              <StudyKey>2</StudyKey>
              <StudyKey>3</StudyKey> grade
            </StudyHint>
          </div>

          <p className="text-[11px] text-muted-foreground">
            Marking a card saves it and moves to the next one. Your next session starts
            with cards marked again or difficult.
          </p>
        </>
      ) : null}
    </div>
  )
}





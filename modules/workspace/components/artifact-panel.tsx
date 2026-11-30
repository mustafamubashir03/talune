"use client"

/* avoid-ai-design-ignore-file: K3 (quiet studio surfaces are deliberate) */

import * as React from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  BookOpen01Icon,
  File01Icon,
  LightbulbIcon,
  ListIcon,
  ListTreeIcon,
  Note01Icon,
  Refresh01Icon,
  SparklesIcon,
  StopIcon,
} from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  FLASHCARD_COUNT,
  GLOSSARY_COUNT,
  QUIZ_COUNT,
  type GenerationDifficulty,
} from "@/lib/ai/artifacts/constants"
import {
  ARTIFACT_PHASE_LABELS,
  type ArtifactGenerationPhase,
} from "@/lib/artifact-types"
import { formatRelativeDate } from "@/lib/format"
import type { SourceDto } from "@/modules/sources/types"
import {
  artifactKindLabels,
  artifactLabel,
  artifactPreview,
  artifactSummary,
  isUnsupportedArtifact,
} from "@/modules/workspace/studio-utils"
import type {
  Artifact,
  ArtifactGenerationConfig,
  ArtifactKind,
} from "@/modules/workspace/types"

const tiles: {
  kind: ArtifactKind
  hint: string
  icon: typeof File01Icon
}[] = [
  { kind: "SUMMARY", hint: "Overview + key points", icon: File01Icon },
  { kind: "STUDY_GUIDE", hint: "Sections + takeaways", icon: LightbulbIcon },
  { kind: "FLASHCARDS", hint: "Question and answer cards", icon: ListIcon },
  { kind: "QUIZ", hint: "Multiple-choice recall check", icon: SparklesIcon },
  { kind: "MIND_MAP", hint: "Explore connected concepts", icon: ListTreeIcon },
  { kind: "GLOSSARY", hint: "Quick definitions", icon: BookOpen01Icon },
  { kind: "NOTE", hint: "Write it yourself", icon: Note01Icon },
]

const phaseSteps: { label: string; phases: ArtifactGenerationPhase[] }[] = [
  { label: "Sources", phases: ["loading-context", "no-context"] },
  { label: "Draft", phases: ["generating", "retrying"] },
  { label: "Check", phases: ["validating", "revising", "validation-failed"] },
  { label: "Links", phases: ["linking-sources"] },
]

type CountedKind = "FLASHCARDS" | "QUIZ" | "GLOSSARY"

const difficulties: { value: GenerationDifficulty; label: string }[] = [
  { value: "easy", label: "Easy" },
  { value: "medium", label: "Medium" },
  { value: "hard", label: "Hard" },
  { value: "mixed", label: "Mixed" },
]

function limitsFor(kind: CountedKind) {
  if (kind === "FLASHCARDS") return FLASHCARD_COUNT
  if (kind === "QUIZ") return QUIZ_COUNT
  return GLOSSARY_COUNT
}

function presetsFor(kind: CountedKind) {
  if (kind === "FLASHCARDS") {
    return [
      { label: "Quick", count: FLASHCARD_COUNT.quick },
      { label: "Standard", count: FLASHCARD_COUNT.standard },
      { label: "Comprehensive", count: FLASHCARD_COUNT.comprehensive },
    ]
  }
  if (kind === "QUIZ") {
    return [
      { label: "Short", count: QUIZ_COUNT.quick },
      { label: "Standard", count: QUIZ_COUNT.default },
      { label: "Long", count: QUIZ_COUNT.long },
    ]
  }
  return [
    { label: "Quick", count: GLOSSARY_COUNT.quick },
    { label: "Standard", count: GLOSSARY_COUNT.standard },
    { label: "Comprehensive", count: GLOSSARY_COUNT.comprehensive },
  ]
}

function itemLabel(kind: CountedKind) {
  return kind === "FLASHCARDS" ? "cards" : kind === "QUIZ" ? "questions" : "terms"
}

function artifactNoun(kind: CountedKind) {
  return kind === "FLASHCARDS" ? "flashcards" : kind === "QUIZ" ? "quiz" : "glossary"
}

function promptsFrom(artifact: Artifact): string[] {
  const content = artifact.structuredContent
  if (!content) return []
  if (artifact.kind === "FLASHCARDS" && "cards" in content) {
    return content.cards.map((card) => card.front)
  }
  if (artifact.kind === "QUIZ" && "questions" in content) {
    return content.questions.map((question) => question.question)
  }
  return []
}

export function ArtifactPanel({
  sources,
  artifacts,
  generationPhase,
  generationProgress,
  loading = false,
  error = null,
  onRetry,
  onStop,
  onGenerate,
  onOpen,
}: {
  sources: SourceDto[]
  artifacts: Artifact[]
  generationPhase?: ArtifactGenerationPhase | null
  generationProgress?: { completed: number; total: number } | null
  loading?: boolean
  error?: string | null
  onRetry?: () => void
  onStop?: () => void
  onGenerate: (kind: ArtifactKind, config?: ArtifactGenerationConfig) => void
  onOpen: (artifact: Artifact) => void
}) {
  const [configKind, setConfigKind] = React.useState<CountedKind | null>(null)
  const [appendTarget, setAppendTarget] = React.useState<Artifact | null>(null)
  const [count, setCount] = React.useState<number>(FLASHCARD_COUNT.default)
  const [difficulty, setDifficulty] =
    React.useState<GenerationDifficulty>("mixed")
  const [focus, setFocus] = React.useState("")

  const selectedCount = sources.length
  const canGenerate = selectedCount > 0 && !generationPhase
  const activeStep = phaseSteps.findIndex((step) =>
    generationPhase ? step.phases.includes(generationPhase) : false
  )

  function openConfig(kind: CountedKind, target: Artifact | null = null) {
    setConfigKind(kind)
    setAppendTarget(target)
    setCount(target ? limitsFor(kind).quick : limitsFor(kind).default)
    setDifficulty("mixed")
    setFocus("")
  }

  function closeConfig() {
    setConfigKind(null)
    setAppendTarget(null)
  }

  function submitConfig() {
    if (!configKind || !canGenerate) return
    const limits = limitsFor(configKind)
    const safeCount = Math.min(limits.max, Math.max(limits.min, count || limits.default))
    onGenerate(configKind, {
      itemCount: safeCount,
      difficulty,
      focus: focus.trim() || undefined,
      appendToId: appendTarget?.id,
      avoidPrompts: appendTarget ? promptsFrom(appendTarget) : undefined,
    })
    closeConfig()
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="grid gap-0.5 px-4 pt-4 pb-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-heading text-sm font-semibold">Studio</h2>
          <p className="text-[11px] text-muted-foreground">
            {selectedCount === 0
              ? "No sources selected"
              : `${selectedCount} ${selectedCount === 1 ? "source" : "sources"} selected`}
          </p>
        </div>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          {selectedCount === 0
            ? "Select ready sources to generate. Notes work anytime."
            : "Everything you create from those sources lives here."}
        </p>
      </div>

      <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-3 pb-4">
        <div className="grid gap-5">
          {generationPhase ? (
            <section className="grid gap-2.5 rounded-2xl border border-chart-2/20 bg-chart-2/5 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2 text-[11px] font-medium">
                  <HugeiconsIcon
                    icon={SparklesIcon}
                    strokeWidth={1.8}
                    className="size-3.5 shrink-0 text-chart-4"
                  />
                  <span className="truncate">
                    {ARTIFACT_PHASE_LABELS[generationPhase]}…
                    {generationProgress
                      ? ` ${generationProgress.completed}/${generationProgress.total}`
                      : ""}
                  </span>
                </span>
                {onStop ? (
                  <Button size="sm" variant="ghost" onClick={onStop}>
                    <HugeiconsIcon icon={StopIcon} strokeWidth={1.8} />
                    Stop
                  </Button>
                ) : null}
              </div>
              <div className="flex items-center gap-1" aria-hidden="true">
                {phaseSteps.map((step, index) => (
                  <span
                    key={step.label}
                    className={`h-1 flex-1 rounded-full ${
                      index <= activeStep
                        ? "bg-chart-2/60"
                        : "bg-foreground/10"
                    }`}
                  />
                ))}
              </div>
            </section>
          ) : null}

          <section className="grid gap-2">
            <h3 className="px-1 text-[10px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
              Create
            </h3>
            <div className="grid grid-cols-2 gap-1.5">
              {tiles.map((tile) => {
                const disabled = tile.kind !== "NOTE" && !canGenerate
                return (
                  <Tooltip key={tile.kind}>
                    <TooltipTrigger
                      render={
                        <button
                          type="button"
                          onClick={() =>
                            tile.kind === "FLASHCARDS" ||
                            tile.kind === "QUIZ" ||
                            tile.kind === "GLOSSARY"
                              ? openConfig(tile.kind)
                              : onGenerate(tile.kind)
                          }
                          disabled={disabled}
                          className="flex min-w-0 items-center gap-2 rounded-xl border border-foreground/10 bg-card/80 px-2.5 py-2 text-left transition-colors hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-chart-2/10 text-chart-4">
                            <HugeiconsIcon
                              icon={tile.icon}
                              strokeWidth={1.8}
                              className="size-3.5"
                            />
                          </span>
                          <span className="min-w-0 truncate text-[11px] font-medium">
                            {artifactKindLabels[tile.kind]}
                          </span>
                        </button>
                      }
                    />
                    <TooltipContent>
                      {disabled && selectedCount === 0
                        ? "Select at least one ready source first"
                        : tile.hint}
                    </TooltipContent>
                  </Tooltip>
                )
              })}
            </div>
          </section>

          {configKind ? (
            <section className="grid gap-3 rounded-2xl border border-foreground/10 bg-muted/25 p-3">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-[12px] font-medium">
                  {appendTarget ? "Add to " : "Set up "}
                  {artifactNoun(configKind)}
                </h3>
                <Button size="xs" variant="ghost" onClick={closeConfig}>
                  Cancel
                </Button>
              </div>

              <div className="flex flex-wrap gap-1" aria-label="Set size">
                {presetsFor(configKind).map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setCount(preset.count)}
                    className={`rounded-full border px-2.5 py-1 text-[10px] transition-colors ${
                      count === preset.count
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : "border-foreground/10 bg-card/70 text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    {preset.label} · {preset.count}
                  </button>
                ))}
              </div>

              <label className="grid gap-1 text-[10px] text-muted-foreground">
                Exact count ({limitsFor(configKind).min}–{limitsFor(configKind).max})
                <input
                  type="number"
                  min={limitsFor(configKind).min}
                  max={limitsFor(configKind).max}
                  value={count}
                  onChange={(event) => setCount(Number(event.target.value))}
                  className="h-8 w-full rounded-lg border border-foreground/10 bg-background px-2 text-[12px] text-foreground outline-none focus:border-primary/40"
                />
              </label>

              <div className="flex flex-wrap gap-1" aria-label="Difficulty">
                {difficulties.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setDifficulty(item.value)}
                    className={`rounded-full border px-2.5 py-1 text-[10px] transition-colors ${
                      difficulty === item.value
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : "border-foreground/10 bg-card/70 text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <label className="grid gap-1 text-[10px] text-muted-foreground">
                Focus topic (optional)
                <input
                  type="text"
                  maxLength={200}
                  value={focus}
                  onChange={(event) => setFocus(event.target.value)}
                  placeholder="e.g. replication and consistency"
                  className="h-8 w-full rounded-lg border border-foreground/10 bg-background px-2 text-[12px] text-foreground outline-none placeholder:text-muted-foreground/70 focus:border-primary/40"
                />
              </label>

              <Button size="sm" onClick={submitConfig} disabled={!canGenerate}>
                Generate {count} {itemLabel(configKind)}
              </Button>
            </section>
          ) : null}

          <section className="grid gap-2">
            <div className="flex items-baseline justify-between gap-2 px-1">
              <h3 className="text-[10px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
                Created here
              </h3>
              {artifacts.length > 0 ? (
                <span className="text-[10px] tabular-nums text-muted-foreground">
                  {artifacts.length}
                </span>
              ) : null}
            </div>

            {loading ? (
              <div className="grid gap-2" role="status">
                <Skeleton className="h-[4.5rem] rounded-2xl" />
                <Skeleton className="h-[4.5rem] rounded-2xl" />
              </div>
            ) : null}

            {error ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-foreground/10 bg-muted/25 px-3 py-2.5">
                <p className="text-[11px] text-muted-foreground">{error}</p>
                {onRetry ? (
                  <Button size="sm" variant="ghost" onClick={onRetry}>
                    Try again
                  </Button>
                ) : null}
              </div>
            ) : null}

            {!loading && artifacts.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-foreground/15 bg-muted/25 px-3 py-5 text-center">
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  Pick a format above. It will show up here with a preview and
                  its sources.
                </p>
              </div>
            ) : (
              <div className="grid gap-2">
                {artifacts.map((artifact) => {
                  const Icon =
                    tiles.find((tile) => tile.kind === artifact.kind)?.icon ??
                    File01Icon
                  const unavailable = isUnsupportedArtifact(artifact)
                  const failed = artifact.status === "FAILED"
                  const countable =
                    artifact.kind === "FLASHCARDS" || artifact.kind === "QUIZ"

                  return (
                    <div
                      key={artifact.id}
                      className="group grid min-w-0 gap-2 rounded-2xl border border-foreground/10 bg-card/80 p-3 transition-colors hover:bg-muted/60"
                    >
                      <button
                        type="button"
                        onClick={() => onOpen(artifact)}
                        className="grid min-w-0 gap-2 text-left"
                      >
                        <div className="flex min-w-0 items-start gap-2.5">
                          <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-chart-2/10 text-chart-4">
                            <HugeiconsIcon icon={Icon} strokeWidth={1.8} className="size-4" />
                          </span>
                          <span className="grid min-w-0 flex-1 gap-1">
                            <span className="flex min-w-0 items-center gap-2">
                              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                                {artifact.title}
                              </span>
                              {failed ? (
                                <span className="shrink-0 rounded-full bg-destructive/10 px-1.5 py-0.5 text-[9px] font-medium text-destructive">
                                  Failed
                                </span>
                              ) : null}
                              {unavailable ? (
                                <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground">
                                  Unavailable
                                </span>
                              ) : null}
                            </span>
                            <span className="line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                              {failed
                                ? artifact.errorMessage ?? "Generation didn’t finish."
                                : artifactPreview(artifact)}
                            </span>
                          </span>
                        </div>
                        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 pl-[2.625rem] text-[10px] text-muted-foreground">
                          <span className="truncate">{artifactLabel(artifact)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{artifactSummary(artifact)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="shrink-0">
                            {formatRelativeDate(artifact.createdAt)}
                          </span>
                        </div>
                      </button>
                      {failed && !unavailable ? (
                        <div className="flex min-w-0 items-center justify-between gap-2 pl-[2.625rem]">
                          <span className="min-w-0 truncate text-[10px] text-muted-foreground">
                            Retry with selected sources
                          </span>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={!canGenerate}
                            onClick={() => onGenerate(artifact.kind)}
                          >
                            <HugeiconsIcon icon={Refresh01Icon} strokeWidth={1.8} />
                            Try again
                          </Button>
                        </div>
                      ) : countable && !unavailable ? (
                        <div className="flex min-w-0 items-center justify-between gap-2 pl-[2.625rem]">
                          <span className="min-w-0 truncate text-[10px] text-muted-foreground">
                            Keep your study progress
                          </span>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={!canGenerate}
                            onClick={() => openConfig(artifact.kind as CountedKind, artifact)}
                          >
                            Add more
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

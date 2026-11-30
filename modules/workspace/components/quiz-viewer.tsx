"use client"

import * as React from "react"

import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowLeft02Icon,
  ArrowRight02Icon,
  Flag01Icon,
  Refresh01Icon,
} from "@hugeicons/core-free-icons"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import type { ResolvedQuizArtifactContent } from "@/lib/ai/artifacts/schemas"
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
  formatStudyTime,
  parseQuizDifficulties,
  quizDifficultyKey,
  readStudyStorage,
  subscribeStudyStorage,
  writeStudyStorage,
  type QuizDifficulty,
} from "./study-session"

type QuizMode = "practice" | "exam"
type QuizTiming = "untimed" | "5m" | "10m"
type QuizPhase = "setup" | "active" | "results"
type ResultsView = "all" | "mistakes"

const DURATIONS: Record<Exclude<QuizTiming, "untimed">, number> = {
  "5m": 5 * 60 * 1000,
  "10m": 10 * 60 * 1000,
}

const DIFFICULTIES: readonly QuizDifficulty[] = ["easy", "medium", "hard"]
const getServerStorageSnapshot = () => null

function DifficultyChip({ difficulty }: { difficulty?: QuizDifficulty }) {
  return (
    <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground ring-1 ring-foreground/10">
      {difficulty ? `Difficulty: ${difficulty}` : "Difficulty: not rated"}
    </span>
  )
}

export function QuizViewer({
  content,
  artifactId,
  onOpenSource,
  loading = false,
}: {
  content: ResolvedQuizArtifactContent
  artifactId: string
  onOpenSource?: (sourceId: string) => void
  loading?: boolean
}) {
  const questions = content.questions
  const questionCount = questions.length
  const difficultyStorageKey = quizDifficultyKey(artifactId)

  const getStorageSnapshot = React.useCallback(
    () => readStudyStorage(difficultyStorageKey),
    [difficultyStorageKey]
  )
  const storedDifficulties = React.useSyncExternalStore(
    subscribeStudyStorage,
    getStorageSnapshot,
    getServerStorageSnapshot
  )
  const difficulties = React.useMemo(
    () => parseQuizDifficulties(storedDifficulties),
    [storedDifficulties]
  )

  const [mode, setMode] = React.useState<QuizMode>("practice")
  const [timing, setTiming] = React.useState<QuizTiming>("untimed")
  const [phase, setPhase] = React.useState<QuizPhase>("setup")
  const [indices, setIndices] = React.useState<number[]>([])
  const [answers, setAnswers] = React.useState<Record<number, number>>({})
  const [cursor, setCursor] = React.useState(0)
  const [flags, setFlags] = React.useState<Set<number>>(new Set())
  const [deadline, setDeadline] = React.useState<number | null>(null)
  const [now, setNow] = React.useState<number | null>(null)
  const [startedAt, setStartedAt] = React.useState<number | null>(null)
  const [completedAt, setCompletedAt] = React.useState<number | null>(null)
  const [resultsView, setResultsView] = React.useState<ResultsView>("all")
  const submitted = React.useRef(false)

  const submit = React.useCallback(() => {
    if (submitted.current) return
    submitted.current = true
    setDeadline(null)
    setCompletedAt(Date.now())
    setPhase("results")
  }, [])

  React.useEffect(() => {
    if (deadline === null || phase !== "active") return

    const interval = window.setInterval(() => {
      const tick = Date.now()
      setNow(tick)
      if (tick >= deadline) submit()
    }, 250)
    return () => window.clearInterval(interval)
  }, [deadline, phase, submit])

  const startSession = React.useCallback(
    (nextIndices: number[], nextMode: QuizMode, nextTiming: QuizTiming) => {
      submitted.current = false
      setIndices(nextIndices)
      setMode(nextMode)
      setTiming(nextTiming)
      setAnswers({})
      setCursor(0)
      setFlags(new Set())
      setResultsView("all")
      const start = Date.now()
      setStartedAt(start)
      setNow(start)
      setCompletedAt(null)
      setDeadline(
        nextTiming === "untimed" ? null : start + DURATIONS[nextTiming]
      )
      setPhase("active")
    },
    []
  )

  const goToQuestion = React.useCallback(
    (next: number) => {
      setCursor(Math.max(0, Math.min(indices.length - 1, next)))
    },
    [indices.length]
  )

  const selectOption = React.useCallback(
    (optionIndex: number) => {
      const questionIndex = indices[cursor]
      if (questionIndex === undefined || optionIndex < 0 || optionIndex > 3) return
      if (mode === "practice" && answers[questionIndex] !== undefined) return
      setAnswers((current) => ({ ...current, [questionIndex]: optionIndex }))
    },
    [answers, cursor, indices, mode]
  )

  const toggleFlag = React.useCallback(() => {
    const questionIndex = indices[cursor]
    if (questionIndex === undefined) return
    setFlags((current) => {
      const next = new Set(current)
      if (next.has(questionIndex)) next.delete(questionIndex)
      else next.add(questionIndex)
      return next
    })
  }, [cursor, indices])

  React.useEffect(() => {
    if (phase !== "active") return

    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return

      const key = event.key.toLowerCase()
      if (["1", "2", "3", "4"].includes(key)) {
        event.preventDefault()
        selectOption(Number(key) - 1)
        return
      }
      if (key === "arrowright") {
        event.preventDefault()
        goToQuestion(cursor + 1)
        return
      }
      if (key === "arrowleft") {
        event.preventDefault()
        goToQuestion(cursor - 1)
        return
      }
      if (key === "f") {
        event.preventDefault()
        toggleFlag()
        return
      }
      if (key === "enter" && !target?.closest("button, a")) {
        event.preventDefault()
        if (cursor === indices.length - 1) submit()
        else goToQuestion(cursor + 1)
      }
    }

    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [cursor, goToQuestion, indices.length, phase, selectOption, submit, toggleFlag])

  function rateDifficulty(questionIndex: number, difficulty: QuizDifficulty) {
    const next = { ...difficulties, [String(questionIndex)]: difficulty }
    writeStudyStorage(difficultyStorageKey, JSON.stringify(next))
  }

  const correctCount = indices.reduce(
    (total, index) =>
      questions[index] && answers[index] === questions[index].answerIndex
        ? total + 1
        : total,
    0
  )
  const missedIndices = indices.filter(
    (index) => questions[index] && answers[index] !== questions[index].answerIndex
  )
  const resultIndices = resultsView === "mistakes" ? missedIndices : indices
  const elapsed = startedAt && completedAt ? completedAt - startedAt : 0
  const nowTick = now ?? startedAt
  const remaining =
    deadline !== null && nowTick !== null ? Math.max(0, deadline - nowTick) : null

  if (loading) return <StudyLoading label="Preparing your assessment…" />

  if (questionCount === 0) {
    return (
      <StudyEmpty
        title="No questions to answer yet"
        description="This quiz is empty. Generate questions from a ready source to start an assessment."
      />
    )
  }

  if (phase === "setup") {
    return (
      <div className="grid min-w-0 gap-5">
        <div className="grid gap-1">
          <span className="text-[11px] text-muted-foreground">
            {questionCount} multiple-choice {questionCount === 1 ? "question" : "questions"}
          </span>
          <h3 className="font-heading text-lg font-semibold tracking-tight">
            Set up your assessment
          </h3>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            Practice shows feedback after each answer. Exam saves feedback until you
            submit. Timed runs count down and submit automatically.
          </p>
        </div>

        <div className="grid gap-2">
          <span className="text-[11px] text-muted-foreground">Mode</span>
          <StudySegments
            label="Assessment mode"
            options={[
              { value: "practice", label: "Practice", hint: "Feedback after each answer" },
              { value: "exam", label: "Exam", hint: "Feedback after submission" },
            ]}
            value={mode}
            onChange={setMode}
          />
          <p className="text-[11px] text-muted-foreground">
            {mode === "practice"
              ? "Answers lock as you go so you can see what was right."
              : "You can change answers until you submit."}
          </p>
        </div>

        <div className="grid gap-2">
          <span className="text-[11px] text-muted-foreground">Timing</span>
          <StudySegments
            label="Time limit"
            options={[
              { value: "untimed", label: "Untimed", hint: "No countdown" },
              { value: "5m", label: "5 minutes", hint: "Auto-submits at zero" },
              { value: "10m", label: "10 minutes", hint: "Auto-submits at zero" },
            ]}
            value={timing}
            onChange={setTiming}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" onClick={() => startSession(indicesDefault(questionCount), mode, timing)}>
            Start {mode === "practice" ? "practicing" : "exam"}
          </Button>
          <StudyHint>
            <StudyKey>1</StudyKey>–<StudyKey>4</StudyKey> choose
            <StudyKey>←</StudyKey>
            <StudyKey>→</StudyKey> move
          </StudyHint>
        </div>
      </div>
    )
  }

  if (phase === "results") {
    return (
      <div className="grid min-w-0 gap-4">
        <div className="grid gap-1">
          <span className="text-[11px] text-muted-foreground">
            {mode === "exam" ? "Exam submitted" : "Practice complete"}
          </span>
          <h3 className="font-heading text-lg font-semibold tracking-tight">
            {correctCount} of {indices.length} correct
          </h3>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            {missedIndices.length === 0
              ? "No missed questions in this attempt."
              : `${missedIndices.length} ${missedIndices.length === 1 ? "question needs" : "questions need"} another look.`}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <ResultStat label="Score" value={`${Math.round((correctCount / Math.max(1, indices.length)) * 100)}%`} />
          <ResultStat label="Correct" value={`${correctCount}/${indices.length}`} />
          <ResultStat label="Time" value={formatStudyTime(elapsed)} />
          <ResultStat label="Timing" value={timing === "untimed" ? "Untimed" : timing === "5m" ? "5 min" : "10 min"} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <StudySegments
            label="Review questions"
            options={[
              { value: "all", label: `All (${indices.length})` },
              { value: "mistakes", label: `Mistakes (${missedIndices.length})` },
            ]}
            value={resultsView}
            onChange={setResultsView}
          />
          <div className="flex flex-wrap gap-1">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={missedIndices.length === 0}
              onClick={() => startSession(missedIndices, mode, timing)}
            >
              Retry missed
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => startSession(indicesDefault(questionCount), mode, timing)}
            >
              <HugeiconsIcon icon={Refresh01Icon} strokeWidth={1.8} />
              Retake full quiz
            </Button>
          </div>
        </div>

        <StudyMeter
          value={correctCount}
          max={indices.length}
          label="Correct answers in this attempt"
        />

        {resultIndices.length === 0 ? (
          <StudyEmpty
            title="Nothing to review here"
            description="Every question in this attempt was answered correctly."
          />
        ) : (
          resultIndices.map((questionIndex) => {
            const question = questions[questionIndex]
            if (!question) return null
            const selected = answers[questionIndex]
            const isCorrect = selected === question.answerIndex
            const difficulty = difficulties[String(questionIndex)]

            return (
              <article
                key={questionIndex}
                className="grid gap-3 rounded-3xl bg-muted/25 p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-muted-foreground">
                      Question {questionIndex + 1} of {questionCount}
                    </span>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-medium ring-1",
                        isCorrect
                          ? "bg-chart-2/10 text-chart-4 ring-chart-2/25"
                          : selected === undefined
                            ? "bg-muted text-muted-foreground ring-foreground/10"
                            : "bg-destructive/10 text-destructive ring-destructive/20"
                      )}
                    >
                      {isCorrect
                        ? "Correct"
                        : selected === undefined
                          ? "Unanswered"
                          : "Incorrect"}
                    </span>
                    {flags.has(questionIndex) ? (
                      <span className="text-[10px] text-muted-foreground">Flagged</span>
                    ) : null}
                  </div>
                  <DifficultyChip difficulty={difficulty} />
                </div>

                <p className="text-[13px] font-medium leading-relaxed">
                  {question.question}
                </p>

                <div className="grid gap-1.5">
                  {question.options.map((option, optionIndex) => {
                    const isAnswer = optionIndex === question.answerIndex
                    const isChoice = optionIndex === selected
                    return (
                      <div
                        key={optionIndex}
                        className={cn(
                          "flex items-start gap-2 rounded-2xl px-3 py-2 text-[12px] leading-relaxed ring-1",
                          isAnswer
                            ? "bg-chart-2/10 text-foreground ring-chart-2/25"
                            : isChoice
                              ? "bg-destructive/5 text-destructive ring-destructive/20"
                              : "bg-background/50 text-muted-foreground ring-foreground/10"
                        )}
                      >
                        <span className="font-medium">{String.fromCharCode(65 + optionIndex)}.</span>
                        <span className="min-w-0 break-words [overflow-wrap:anywhere]">{option}</span>
                        {isChoice && !isAnswer ? (
                          <span className="ml-auto shrink-0 text-[10px]">Your answer</span>
                        ) : null}
                      </div>
                    )
                  })}
                </div>

                <p className="rounded-2xl bg-background/60 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
                  {question.explanation || "No explanation was provided for this question."}
                </p>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <EvidenceRef evidence={question} onOpenSource={onOpenSource} />
                    <span
                      className="min-w-0 max-w-full truncate text-[11px] text-muted-foreground"
                      title={question.sourceTitle}
                    >
                      {question.sourceTitle}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[10px] text-muted-foreground">Rate difficulty</span>
                    {DIFFICULTIES.map((value) => (
                      <Button
                        key={value}
                        type="button"
                        size="xs"
                        variant="ghost"
                        aria-pressed={difficulty === value}
                        onClick={() => rateDifficulty(questionIndex, value)}
                        className={
                          difficulty === value
                            ? "bg-muted text-foreground"
                            : "text-muted-foreground"
                        }
                      >
                        {value}
                      </Button>
                    ))}
                  </div>
                </div>
              </article>
            )
          })
        )}
      </div>
    )
  }

  const questionIndex = indices[cursor]
  const question = questionIndex === undefined ? undefined : questions[questionIndex]
  if (!question) return <StudyLoading label="Loading question…" />

  const selected = answers[questionIndex]
  const feedbackVisible = mode === "practice" && selected !== undefined
  const isCorrect = selected === question.answerIndex
  const difficulty = difficulties[String(questionIndex)]
  const answeredCount = indices.filter((index) => answers[index] !== undefined).length

  return (
    <div className="grid min-w-0 gap-4">
      <div className="grid gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-0.5">
            <span className="text-[11px] text-muted-foreground">
              Question {cursor + 1} of {indices.length}
            </span>
            <p className="font-heading text-base font-semibold tracking-tight">
              {mode === "practice" ? "Practice" : "Exam"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {remaining !== null ? (
              <span
                role="timer"
                aria-label="Time remaining"
                className={cn(
                  "rounded-full bg-muted px-2.5 py-1 font-mono text-[12px] tabular-nums",
                  remaining < 30_000 && "text-destructive"
                )}
              >
                {formatStudyTime(remaining)}
              </span>
            ) : (
              <span className="text-[11px] text-muted-foreground">Untimed</span>
            )}
            <DifficultyChip difficulty={difficulty} />
          </div>
        </div>

        <StudyMeter
          value={answeredCount}
          max={indices.length}
          label="Questions answered"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-muted-foreground">
            {answeredCount} answered,{" "}
            {mode === "exam" ? "feedback after submit" : "feedback is immediate"}
          </span>
          <Button
            type="button"
            size="xs"
            variant={flags.has(questionIndex) ? "secondary" : "ghost"}
            aria-pressed={flags.has(questionIndex)}
            onClick={toggleFlag}
          >
            <HugeiconsIcon icon={Flag01Icon} strokeWidth={1.8} />
            {flags.has(questionIndex) ? "Flagged" : "Flag"}
          </Button>
        </div>
      </div>

      <div className="grid gap-3 rounded-3xl bg-muted/25 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="min-w-0 text-[14px] font-medium leading-relaxed">
            {question.question}
          </p>
          {flags.has(questionIndex) ? (
            <span className="shrink-0 text-[10px] text-muted-foreground">Flagged</span>
          ) : null}
        </div>

        <div
          role="group"
          aria-label={`Answer choices for question ${cursor + 1}`}
          className="grid gap-1.5"
        >
          {question.options.map((option, optionIndex) => {
            const chosen = selected === optionIndex
            const showCorrect = feedbackVisible && optionIndex === question.answerIndex
            const showWrong = feedbackVisible && chosen && !isCorrect
            return (
              <Button
                key={optionIndex}
                type="button"
                variant="ghost"
                aria-pressed={chosen}
                disabled={mode === "practice" && selected !== undefined}
                onClick={() => selectOption(optionIndex)}
                className={cn(
                  "h-auto min-h-11 w-full justify-start gap-2 rounded-2xl px-3 py-2 text-left text-[12px] leading-relaxed whitespace-normal ring-1",
                  showCorrect
                    ? "bg-chart-2/10 text-foreground ring-chart-2/30 hover:bg-chart-2/10"
                    : showWrong
                      ? "bg-destructive/10 text-destructive ring-destructive/25 hover:bg-destructive/10"
                      : chosen
                        ? "bg-secondary text-secondary-foreground ring-primary/30 hover:bg-secondary"
                        : "bg-background/50 text-foreground ring-foreground/10 hover:bg-muted/60"
                )}
              >
                <span className="shrink-0 font-medium">
                  {String.fromCharCode(65 + optionIndex)}.
                </span>
                <span className="min-w-0 break-words [overflow-wrap:anywhere]">{option}</span>
                {showCorrect ? (
                  <span className="ml-auto shrink-0 text-[10px] text-chart-4">Correct</span>
                ) : null}
                {showWrong ? (
                  <span className="ml-auto shrink-0 text-[10px]">Your answer</span>
                ) : null}
              </Button>
            )
          })}
        </div>

        {feedbackVisible ? (
          <div
            role="status"
            className={cn(
              "grid gap-1 rounded-2xl px-3 py-2 text-[11px] leading-relaxed",
              isCorrect
                ? "bg-chart-2/10 text-foreground/85"
                : "bg-destructive/5 text-destructive"
            )}
          >
            <span className="font-medium">
              {isCorrect ? "Correct." : "Not quite."}
            </span>
            <span>
              {question.explanation || "No explanation was provided for this question."}
            </span>
          </div>
        ) : mode === "exam" && selected !== undefined ? (
          <p className="text-[11px] text-muted-foreground">
            Answer saved. You can change it before submitting.
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={cursor === 0}
            onClick={() => goToQuestion(cursor - 1)}
          >
            <HugeiconsIcon icon={ArrowLeft02Icon} strokeWidth={1.8} />
            Previous
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={cursor >= indices.length - 1}
            onClick={() => goToQuestion(cursor + 1)}
          >
            Next
            <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={1.8} />
          </Button>
        </div>
        <Button type="button" size="sm" onClick={submit}>
          Submit quiz
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <EvidenceRef evidence={question} onOpenSource={onOpenSource} />
          <span
            className="min-w-0 max-w-full truncate text-[11px] text-muted-foreground"
            title={question.sourceTitle}
          >
            {question.sourceTitle}
          </span>
        </div>
        <StudyHint>
          <StudyKey>1</StudyKey>–<StudyKey>4</StudyKey> answer
          <StudyKey>←</StudyKey>
          <StudyKey>→</StudyKey> move
          <StudyKey>F</StudyKey> flag
        </StudyHint>
      </div>
    </div>
  )
}

function ResultStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-0.5 rounded-2xl bg-muted/25 px-3 py-2">
      <span className="text-[10px] text-muted-foreground">{label}</span>
      <span className="font-heading text-sm font-semibold tabular-nums">{value}</span>
    </div>
  )
}

function indicesDefault(count: number) {
  return Array.from({ length: count }, (_, index) => index)
}

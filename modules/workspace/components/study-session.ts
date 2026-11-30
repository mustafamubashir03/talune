export const CARD_MARKS = ["again", "difficult", "known"] as const

export type CardMark = (typeof CARD_MARKS)[number]
export type StudyFilter = "all" | "needs-work" | "unseen" | "difficult" | "known"
export type QuizDifficulty = "easy" | "medium" | "hard"
export type MarkMap = Record<string, CardMark>
export type DifficultyMap = Record<string, QuizDifficulty>

export type FlashcardProgress = {
  version: 1
  marks: MarkMap
  updatedAt: number
}

export function flashcardProgressKey(artifactId: string) {
  return `talune:flashcards:${artifactId}:progress:v1`
}

export function quizDifficultyKey(artifactId: string) {
  return `talune:quiz:${artifactId}:difficulty:v1`
}

/** Storage is optional: private browsing or a full quota never blocks study. */
export function readStudyStorage(key: string) {
  try {
    if (typeof window === "undefined") return null
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

type StorageListener = () => void
const storageListeners = new Set<StorageListener>()

export function subscribeStudyStorage(listener: StorageListener) {
  storageListeners.add(listener)
  return () => storageListeners.delete(listener)
}

export function writeStudyStorage(key: string, value: string | null) {
  try {
    if (typeof window !== "undefined") {
      if (value === null) window.localStorage.removeItem(key)
      else window.localStorage.setItem(key, value)
    }
  } catch {
    // Ignore storage failures; the in-memory session still works.
  }
  for (const listener of storageListeners) listener()
}

export function emptyFlashcardProgress(): FlashcardProgress {
  return { version: 1, marks: {}, updatedAt: 0 }
}

function isCardMark(value: unknown): value is CardMark {
  return typeof value === "string" && (CARD_MARKS as readonly string[]).includes(value)
}

function isDifficulty(value: unknown): value is QuizDifficulty {
  return value === "easy" || value === "medium" || value === "hard"
}

/** Storage is best-effort: a corrupt or unavailable value never blocks study. */
export function parseFlashcardProgress(raw: string | null | undefined): FlashcardProgress {
  if (!raw) return emptyFlashcardProgress()

  try {
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return emptyFlashcardProgress()
    }

    const record = value as Record<string, unknown>
    const marks: MarkMap = {}
    if (record.marks && typeof record.marks === "object" && !Array.isArray(record.marks)) {
      for (const [key, mark] of Object.entries(record.marks)) {
        if (isCardMark(mark)) marks[key] = mark
      }
    }

    return {
      version: 1,
      marks,
      updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : 0,
    }
  } catch {
    return emptyFlashcardProgress()
  }
}

export function parseQuizDifficulties(raw: string | null | undefined): DifficultyMap {
  if (!raw) return {}

  try {
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}

    const result: DifficultyMap = {}
    for (const [key, difficulty] of Object.entries(value as Record<string, unknown>)) {
      if (isDifficulty(difficulty)) result[key] = difficulty
    }
    return result
  } catch {
    return {}
  }
}

export function countStudyFilters(total: number, marks: MarkMap): Record<StudyFilter, number> {
  let needsWork = 0
  let unseen = 0
  let difficult = 0
  let known = 0

  for (let index = 0; index < total; index += 1) {
    const mark = marks[String(index)]
    if (!mark) unseen += 1
    else if (mark === "known") known += 1
    else {
      needsWork += 1
      if (mark === "difficult") difficult += 1
    }
  }

  return {
    all: total,
    "needs-work": needsWork,
    unseen,
    difficult,
    known,
  }
}

function priority(mark: CardMark | undefined) {
  if (mark === "again") return 0
  if (mark === "difficult") return 1
  if (!mark) return 2
  return 3
}

function shuffled<T>(items: T[], random: () => number): T[] {
  const result = [...items]
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1))
    const safeIndex = Math.min(index, Math.max(0, swapIndex))
    ;[result[index], result[safeIndex]] = [result[safeIndex], result[index]]
  }
  return result
}

/** Stable shuffle for a session so re-renders do not reshuffle the deck. */
export function seededRandom(seed: number) {
  let value = seed + 1
  return () => {
    value = (value * 1664525 + 1013904223) % 4294967296
    return value / 4294967296
  }
}

/**
 * Build an actual study deck. Marks saved from earlier sessions decide the
 * default order and which subsets are available — no simulated scheduling.
 */
export function buildStudyOrder({
  total,
  marks,
  filter = "all",
  shuffle = false,
  random = Math.random,
}: {
  total: number
  marks: MarkMap
  filter?: StudyFilter
  shuffle?: boolean
  random?: () => number
}): number[] {
  const indices: number[] = []
  for (let index = 0; index < total; index += 1) {
    const mark = marks[String(index)]
    const included =
      filter === "all" ||
      (filter === "needs-work" && (mark === "again" || mark === "difficult")) ||
      (filter === "unseen" && !mark) ||
      (filter === "difficult" && mark === "difficult") ||
      (filter === "known" && mark === "known")
    if (included) indices.push(index)
  }

  if (shuffle) return shuffled(indices, random)

  return indices.sort((left, right) => {
    const byPriority = priority(marks[String(left)]) - priority(marks[String(right)])
    return byPriority || left - right
  })
}

export function formatStudyTime(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  const minutes = Math.floor(seconds / 60)
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`
}

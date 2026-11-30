export const MAX_ARTIFACT_SOURCE_CHARS = 12_000
export const MAX_ARTIFACT_CONTEXT_CHARS = 48_000
export const MAX_ARTIFACT_REVISIONS = 1

export const GENERATION_DIFFICULTIES = [
  "easy",
  "medium",
  "hard",
  "mixed",
] as const
export type GenerationDifficulty = (typeof GENERATION_DIFFICULTIES)[number]

export type GenerationOptions = {
  /** Flashcard, quiz, or glossary item count. */
  itemCount?: number
  difficulty?: GenerationDifficulty
  /** Optional concept/topic focus; still grounded in the selected sources. */
  focus?: string
  /** Existing prompts to avoid when adding to a deck/quiz. */
  avoidPrompts?: string[]
}

export const FLASHCARD_COUNT = {
  min: 3,
  max: 60,
  default: 12,
  quick: 6,
  standard: 12,
  comprehensive: 30,
  chunkSize: 15,
} as const

export const QUIZ_COUNT = {
  min: 3,
  max: 30,
  default: 5,
  quick: 5,
  long: 20,
  chunkSize: 10,
} as const

export const GLOSSARY_COUNT = {
  min: 3,
  max: 60,
  default: 12,
  quick: 6,
  standard: 12,
  comprehensive: 30,
  chunkSize: 12,
} as const

export function clampGenerationCount(
  type: "FLASHCARDS" | "QUIZ" | "GLOSSARY",
  value?: number
) {
  const limits =
    type === "FLASHCARDS"
      ? FLASHCARD_COUNT
      : type === "QUIZ"
        ? QUIZ_COUNT
        : GLOSSARY_COUNT
  if (!Number.isFinite(value)) return limits.default
  return Math.min(limits.max, Math.max(limits.min, Math.round(value ?? limits.default)))
}

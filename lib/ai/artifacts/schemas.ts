import { z } from "zod"

const sourceRefSchema = z
  .string()
  .regex(/^S\d+$/, "Use a source label such as S1 or S2")

export const GLOSSARY_IMPORTANCES = ["core", "supporting", "advanced"] as const
export type GlossaryImportance = (typeof GLOSSARY_IMPORTANCES)[number]

type SourceLabelLike = { refId: string; sourceTitle?: string }
type JsonRecord = Record<string, unknown>
type SimpleArtifactType =
  | "SUMMARY"
  | "FLASHCARDS"
  | "QUIZ"
  | "STUDY_GUIDE"
  | "GLOSSARY"

const wrapperKeys = [
  "data",
  "result",
  "output",
  "artifact",
  "content",
  "response",
  "value",
]

const itemKeys: Record<SimpleArtifactType, string[]> = {
  SUMMARY: ["keyPoints", "points", "key_points", "bullets", "items"],
  FLASHCARDS: ["cards", "flashcards", "questions", "items"],
  QUIZ: ["questions", "items"],
  STUDY_GUIDE: ["sections", "studyGuide", "notes", "chapters", "items"],
  GLOSSARY: ["terms", "glossary", "definitions", "items"],
}

function asRecord(value: unknown): JsonRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  return value as JsonRecord
}

/** Unwrap the extra envelope some models add around the requested object. */
function unwrapValue(value: unknown, contentKeys: string[]): unknown {
  let current = value

  for (let depth = 0; depth < 4; depth += 1) {
    if (Array.isArray(current)) return current
    const objectValue = asRecord(current)
    if (!objectValue) return current

    const alreadyUnwrapped = contentKeys.some(
      (key) => Array.isArray(objectValue[key]) || asRecord(objectValue[key])
    )
    if (alreadyUnwrapped) return current

    const next = wrapperKeys
      .map((key) => objectValue[key])
      .find((candidate) => candidate !== undefined)
    if (next === undefined) return current
    current = next
  }

  return current
}

function listValue(value: unknown, keys: string[]): unknown[] {
  const unwrapped = unwrapValue(value, keys)
  if (Array.isArray(unwrapped)) return unwrapped

  const objectValue = asRecord(unwrapped)
  if (!objectValue) return []

  for (const key of keys) {
    if (Array.isArray(objectValue[key])) return objectValue[key] as unknown[]
  }
  for (const candidate of Object.values(objectValue)) {
    if (Array.isArray(candidate)) return candidate
  }
  return []
}

function textValue(value: unknown, keys: string[]): string {
  if (typeof value === "string") return value.trim()
  if (Array.isArray(value)) {
    return value
      .map((item) => textValue(item, keys))
      .filter(Boolean)
      .join("\n")
  }

  const objectValue = asRecord(value)
  if (!objectValue) return ""

  for (const key of keys) {
    const candidate = objectValue[key]
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim()
  }
  return ""
}

function refValue(
  value: unknown,
  sourceLabels: SourceLabelLike[]
): string | undefined {
  if (Array.isArray(value)) {
    for (const item of value) {
      const ref = refValue(item, sourceLabels)
      if (ref) return ref
    }
    return undefined
  }

  if (typeof value === "number") {
    return Number.isInteger(value) ? `S${value}` : undefined
  }

  if (typeof value === "string") {
    const direct = value.match(/\bS\d+\b/i)?.[0]
    if (direct) return direct.toUpperCase()

    const normalized = value.trim().toLowerCase()
    const label = sourceLabels.find(
      (item) =>
        item.refId.toLowerCase() === normalized ||
        item.sourceTitle?.trim().toLowerCase() === normalized
    )
    if (label) return label.refId

    const numeric = value.match(/^(\d+)$/)?.[1]
    if (numeric) return `S${numeric}`
    return undefined
  }

  const objectValue = asRecord(value)
  if (!objectValue) return undefined

  for (const key of [
    "sourceRefs",
    "sourceRef",
    "refId",
    "ref",
    "label",
    "value",
    "source",
    "sourceTitle",
  ]) {
    const ref = refValue(objectValue[key], sourceLabels)
    if (ref) return ref
  }
  return undefined
}

function stringListValue(value: unknown, keys: string[]): string[] {
  const objectValue = asRecord(value)
  if (!objectValue) return []
  for (const key of keys) {
    const candidate = objectValue[key]
    if (!Array.isArray(candidate)) continue
    const items = candidate
      .map((item) =>
        textValue(item, ["text", "label", "example", "term", "value", "name"]) ||
        (typeof item === "string" ? item.trim() : "")
      )
      .filter(Boolean)
      .slice(0, 6)
    if (items.length) return items
  }
  return []
}

function importanceValue(value: unknown): GlossaryImportance | undefined {
  const candidate =
    typeof value === "string"
      ? value
      : asRecord(value)?.importance ?? asRecord(value)?.priority
  const normalized =
    typeof candidate === "string" ? candidate.trim().toLowerCase() : ""
  return GLOSSARY_IMPORTANCES.find((item) => item === normalized)
}

function optionValues(value: unknown): string[] {
  return listValue(value, ["options", "choices", "answers"])
    .map(
      (option) =>
        textValue(option, ["text", "label", "option", "value", "content"]) ||
        (typeof option === "string" ? option.trim() : "")
    )
    .filter(Boolean)
    .slice(0, 4)
}

function answerIndexValue(value: unknown, options: string[]): number {
  if (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value < options.length
  ) {
    return value
  }

  if (typeof value === "string") {
    const trimmed = value.trim()
    const letterIndex = ["A", "B", "C", "D"].indexOf(trimmed.toUpperCase())
    if (letterIndex >= 0) return letterIndex

    const numeric = Number(trimmed)
    if (Number.isInteger(numeric) && numeric >= 0 && numeric < options.length) {
      return numeric
    }

    const matched = options.findIndex(
      (option) => option.toLowerCase() === trimmed.toLowerCase()
    )
    if (matched >= 0) return matched
  }

  const objectValue = asRecord(value)
  if (objectValue) {
    return answerIndexValue(
      objectValue.answerIndex ??
        objectValue.index ??
        objectValue.answer ??
        objectValue.correctAnswer,
      options
    )
  }
  return 0
}

/** Repair common model shorthand before the strict artifact schema validates. */
export function normalizeArtifactOutput(
  type: SimpleArtifactType,
  value: unknown,
  sourceLabels: SourceLabelLike[] = []
): unknown {
  const fallbackRef = sourceLabels[0]?.refId ?? ""
  const refFor = (item: unknown) => refValue(item, sourceLabels) ?? fallbackRef
  const unwrapped = unwrapValue(value, itemKeys[type])
  const root = asRecord(unwrapped) ?? {}

  switch (type) {
    case "SUMMARY": {
      const overview =
        textValue(unwrapped, ["overview", "summary", "intro", "introduction"]) ||
        ""
      const keyPoints = listValue(unwrapped, itemKeys.SUMMARY)
        .map((point) => ({
          text: textValue(point, [
            "text",
            "point",
            "content",
            "summary",
            "description",
          ]),
          sourceRefs: refFor(point),
        }))
        .filter((point) => point.text)
      if (keyPoints.length === 0) {
        const text = overview || textValue(root, ["title"])
        if (text) keyPoints.push({ text, sourceRefs: fallbackRef })
      }
      return {
        overview: overview || keyPoints[0]?.text || "",
        keyPoints,
      }
    }
    case "FLASHCARDS":
      return {
        cards: listValue(unwrapped, itemKeys.FLASHCARDS)
          .map((card) => ({
            front: textValue(card, [
              "front",
              "question",
              "prompt",
              "term",
              "title",
            ]),
            back: textValue(card, [
              "back",
              "answer",
              "response",
              "definition",
              "content",
              "text",
            ]),
            sourceRefs: refFor(card),
          }))
          .filter((card) => card.front && card.back),
      }
    case "QUIZ":
      return {
        questions: listValue(unwrapped, itemKeys.QUIZ)
          .map((question) => {
            const options = optionValues(question)
            const raw = asRecord(question) ?? {}
            return {
              question: textValue(question, ["question", "prompt", "text"]),
              options,
              answerIndex: answerIndexValue(
                raw.answerIndex ??
                  raw.index ??
                  raw.answer ??
                  raw.correctAnswer,
                options
              ),
              explanation: textValue(question, [
                "explanation",
                "why",
                "rationale",
                "description",
              ]),
              sourceRefs: refFor(question),
            }
          })
          .filter((question) => question.question && question.options.length === 4),
      }
    case "STUDY_GUIDE":
      return {
        sections: listValue(unwrapped, itemKeys.STUDY_GUIDE)
          .map((section) => ({
            title:
              textValue(section, ["title", "heading", "name", "label"]) ||
              "Section",
            content: textValue(section, [
              "content",
              "body",
              "text",
              "notes",
              "summary",
              "details",
              "description",
            ]),
            sourceRefs: refFor(section),
          }))
          .filter((section) => section.content),
      }
    case "GLOSSARY":
      return { terms: glossaryTerms(unwrapped, sourceLabels).terms }
  }
}

/**
 * Recover as many glossary entries as possible from one model response.
 * A single malformed item is skipped, while usable aliases, contextual
 * explanations and optional metadata are retained.
 */
export function normalizeGlossaryOutput(
  value: unknown,
  sourceLabels: SourceLabelLike[] = []
): GlossaryNormalizationResult {
  return glossaryTerms(value, sourceLabels)
}

function glossaryTerms(
  value: unknown,
  sourceLabels: SourceLabelLike[]
): GlossaryNormalizationResult {
  const fallbackRef = sourceLabels[0]?.refId ?? ""
  const seen = new Set<string>()
  const terms: GlossaryArtifactContent["terms"] = []
  let skipped = 0
  let recovered = 0

  for (const candidate of listValue(value, itemKeys.GLOSSARY)) {
    const record = asRecord(candidate)
    const term = textValue(candidate, ["term", "word", "name", "title"])
    if (!term) {
      skipped += 1
      continue
    }

    const definition =
      textValue(candidate, [
        "definition",
        "meaning",
        "description",
        "text",
        "content",
        "back",
        "answer",
      ]) ||
      textValue(candidate, [
        "contextualExplanation",
        "context",
        "explanation",
        "summary",
      ])
    if (!definition) {
      skipped += 1
      continue
    }

    const key = term.replace(/\s+/g, " ").trim().toLowerCase()
    if (seen.has(key)) {
      skipped += 1
      continue
    }
    seen.add(key)
    if (record && !textValue(candidate, ["definition", "meaning", "description"])) {
      recovered += 1
    }

    const contextualExplanation = textValue(candidate, [
      "contextualExplanation",
      "context",
      "explanation",
    ])
    const examples = stringListValue(candidate, ["examples", "example", "usage"])
    const relatedTerms = stringListValue(candidate, ["relatedTerms", "related", "seeAlso"])
    const importance = importanceValue(candidate)

    terms.push({
      term,
      definition,
      ...(contextualExplanation && contextualExplanation !== definition
        ? { contextualExplanation }
        : {}),
      ...(examples.length ? { examples } : {}),
      ...(relatedTerms.length ? { relatedTerms } : {}),
      ...(importance ? { importance } : {}),
      sourceRefs: refValue(candidate, sourceLabels) ?? fallbackRef,
    })
  }

  return { terms, skipped, recovered }
}

export type GlossaryNormalizationResult = {
  terms: GlossaryArtifactContent["terms"]
  skipped: number
  recovered: number
}

export const artifactJsonShapes = {
  SUMMARY:
    '{"overview":"string","keyPoints":[{"text":"string","sourceRefs":"S1"}]}',
  FLASHCARDS:
    '{"cards":[{"front":"question","back":"answer","sourceRefs":"S1"}]}',
  QUIZ:
    '{"questions":[{"question":"string","options":["a","b","c","d"],"answerIndex":0,"explanation":"string","sourceRefs":"S1"}]}',
  STUDY_GUIDE:
    '{"sections":[{"title":"string","content":"string","sourceRefs":"S1"}]}',
  GLOSSARY:
    '{"terms":[{"term":"string","definition":"string","contextualExplanation":"string (optional)","examples":["string (optional)"],"relatedTerms":["string (optional)"],"importance":"core|supporting|advanced (optional)","sourceRefs":"S1"}]}',
} as const

const resolvedEvidence = {
  sourceRefs: sourceRefSchema,
  sourceTitle: z.string(),
  sourceId: z.string(),
} as const

export const summaryArtifactSchema = z.object({
  overview: z.string(),
  keyPoints: z
    .array(
      z.object({
        text: z.string(),
        sourceRefs: sourceRefSchema,
      })
    )
    .min(1),
})

const flashcardItemSchema = z.object({
  front: z.string(),
  back: z.string(),
  sourceRefs: sourceRefSchema,
})

const quizQuestionSchema = z.object({
  question: z.string(),
  options: z.tuple([z.string(), z.string(), z.string(), z.string()]),
  answerIndex: z.number().int().min(0).max(3),
  explanation: z.string(),
  sourceRefs: sourceRefSchema,
})

export function flashcardsArtifactSchemaFor(min = 1, max?: number) {
  const list = z.array(flashcardItemSchema).min(Math.max(1, min))
  return z.object({ cards: max === undefined ? list : list.max(max) })
}

export function quizArtifactSchemaFor(count: number) {
  return z.object({ questions: z.array(quizQuestionSchema).length(count) })
}

export const flashcardsArtifactSchema = flashcardsArtifactSchemaFor(1)
export const quizArtifactSchema = quizArtifactSchemaFor(5)

export const studyGuideArtifactSchema = z.object({
  sections: z
    .array(
      z.object({
        title: z.string(),
        content: z.string(),
        sourceRefs: sourceRefSchema,
      })
    )
    .min(1),
})

const glossaryTermSchema = z.object({
  term: z.string(),
  definition: z.string(),
  contextualExplanation: z.string().optional(),
  examples: z.array(z.string()).optional(),
  relatedTerms: z.array(z.string()).optional(),
  importance: z.enum(GLOSSARY_IMPORTANCES).optional(),
  sourceRefs: sourceRefSchema,
})

export function glossaryArtifactSchemaFor(min = 1, max?: number) {
  const list = z.array(glossaryTermSchema).min(Math.max(1, min))
  return z.object({ terms: max === undefined ? list : list.max(max) })
}

export const glossaryArtifactSchema = glossaryArtifactSchemaFor(1)

export const resolvedSummaryArtifactSchema = z.object({
  overview: z.string(),
  keyPoints: z.array(
    z.object({
      text: z.string(),
      ...resolvedEvidence,
    })
  ),
})

export const resolvedFlashcardsArtifactSchema = z.object({
  cards: z.array(
    z.object({
      front: z.string(),
      back: z.string(),
      ...resolvedEvidence,
    })
  ),
})

export const resolvedQuizArtifactSchema = z.object({
  questions: z.array(
    z.object({
      question: z.string(),
      options: z.tuple([z.string(), z.string(), z.string(), z.string()]),
      answerIndex: z.number().int().min(0).max(3),
      explanation: z.string(),
      ...resolvedEvidence,
    })
  ),
})

export const resolvedStudyGuideArtifactSchema = z.object({
  sections: z.array(
    z.object({
      title: z.string(),
      content: z.string(),
      ...resolvedEvidence,
    })
  ),
})

export const resolvedGlossaryArtifactSchema = z.object({
  terms: z.array(
    z.object({
      ...glossaryTermSchema.shape,
      ...resolvedEvidence,
    })
  ),
})

import { emptyMindMap, mindMapArtifactSchema, type MindMapArtifact } from "./mind-map"
import { emptyAudioOverviewArtifact, audioOverviewArtifactSchema, type AudioOverviewArtifact } from "./audio-overview"
import { emptyVideoArtifact, videoArtifactSchema, type VideoArtifact } from "./video-artifact"

export const artifactGenerationSchemas = {
  SUMMARY: summaryArtifactSchema,
  FLASHCARDS: flashcardsArtifactSchema,
  QUIZ: quizArtifactSchema,
  STUDY_GUIDE: studyGuideArtifactSchema,
  GLOSSARY: glossaryArtifactSchema,
  MIND_MAP: mindMapArtifactSchema,
  AUDIO_OVERVIEW: audioOverviewArtifactSchema,
  VIDEO: videoArtifactSchema,
} as const

/** Use count-aware schemas so large decks/quizzes are not rejected at resolve time. */
export function generationSchemaFor(
  type: keyof typeof artifactGenerationSchemas,
  options?: { itemCount?: number }
) {
  if (type === "FLASHCARDS" && options?.itemCount) {
    return flashcardsArtifactSchemaFor(options.itemCount, options.itemCount)
  }
  if (type === "QUIZ" && options?.itemCount) {
    return quizArtifactSchemaFor(options.itemCount)
  }
  if (type === "GLOSSARY" && options?.itemCount) {
    return glossaryArtifactSchemaFor(1, options.itemCount)
  }
  return artifactGenerationSchemas[type]
}

export const resolvedArtifactSchemas = {
  SUMMARY: resolvedSummaryArtifactSchema,
  FLASHCARDS: resolvedFlashcardsArtifactSchema,
  QUIZ: resolvedQuizArtifactSchema,
  STUDY_GUIDE: resolvedStudyGuideArtifactSchema,
  GLOSSARY: resolvedGlossaryArtifactSchema,
  MIND_MAP: mindMapArtifactSchema,
  AUDIO_OVERVIEW: audioOverviewArtifactSchema,
  VIDEO: videoArtifactSchema,
} as const

export type SummaryArtifactContent = z.infer<typeof summaryArtifactSchema>
export type FlashcardsArtifactContent = z.infer<typeof flashcardsArtifactSchema>
export type QuizArtifactContent = z.infer<typeof quizArtifactSchema>
export type StudyGuideArtifactContent = z.infer<typeof studyGuideArtifactSchema>
export type GlossaryArtifactContent = z.infer<typeof glossaryArtifactSchema>

export type ResolvedSummaryArtifactContent = z.infer<
  typeof resolvedSummaryArtifactSchema
>
export type ResolvedFlashcardsArtifactContent = z.infer<
  typeof resolvedFlashcardsArtifactSchema
>
export type ResolvedQuizArtifactContent = z.infer<
  typeof resolvedQuizArtifactSchema
>
export type ResolvedStudyGuideArtifactContent = z.infer<
  typeof resolvedStudyGuideArtifactSchema
>
export type ResolvedGlossaryArtifactContent = z.infer<
  typeof resolvedGlossaryArtifactSchema
>

export type ArtifactGenerationResult =
  | SummaryArtifactContent
  | FlashcardsArtifactContent
  | QuizArtifactContent
  | StudyGuideArtifactContent
  | GlossaryArtifactContent
  | MindMapArtifact
  | AudioOverviewArtifact
  | VideoArtifact

/** Every generated item carries exactly one evidence label. */
export function artifactSourceRefs(
  type: keyof typeof artifactGenerationSchemas,
  result: ArtifactGenerationResult
): string[] {
  switch (type) {
    case "SUMMARY":
      return (result as SummaryArtifactContent).keyPoints.map(
        (point) => point.sourceRefs
      )
    case "FLASHCARDS":
      return (result as FlashcardsArtifactContent).cards.map(
        (card) => card.sourceRefs
      )
    case "QUIZ":
      return (result as QuizArtifactContent).questions.map(
        (question) => question.sourceRefs
      )
    case "STUDY_GUIDE":
      return (result as StudyGuideArtifactContent).sections.map(
        (section) => section.sourceRefs
      )
    case "GLOSSARY":
      return (result as GlossaryArtifactContent).terms.map(
        (term) => term.sourceRefs
      )
    case "MIND_MAP": {
      const map = result as MindMapArtifact
      return map.nodes.flatMap((node) => node.sourceRefs)
    }
    case "AUDIO_OVERVIEW":
    case "VIDEO":
      return []
  }
}

export type ResolvedArtifactContent =
  | ResolvedSummaryArtifactContent
  | ResolvedFlashcardsArtifactContent
  | ResolvedQuizArtifactContent
  | ResolvedStudyGuideArtifactContent
  | ResolvedGlossaryArtifactContent
  | MindMapArtifact
  | AudioOverviewArtifact
  | VideoArtifact

export function emptyResolvedArtifactContent(
  type: keyof typeof resolvedArtifactSchemas
): ResolvedArtifactContent {
  switch (type) {
    case "SUMMARY":
      return { overview: "", keyPoints: [] }
    case "FLASHCARDS":
      return { cards: [] }
    case "QUIZ":
      return { questions: [] }
    case "STUDY_GUIDE":
      return { sections: [] }
    case "GLOSSARY":
      return { terms: [] }
    case "MIND_MAP":
      return emptyMindMap("Untitled")
    case "AUDIO_OVERVIEW":
      return emptyAudioOverviewArtifact()
    case "VIDEO":
      return emptyVideoArtifact()
  }
}







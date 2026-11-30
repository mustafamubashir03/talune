import { describe, expect, it } from "vitest"

import {
  flashcardsArtifactSchema,
  generationSchemaFor,
  glossaryArtifactSchema,
  normalizeArtifactOutput,
  quizArtifactSchema,
  quizArtifactSchemaFor,
  studyGuideArtifactSchema,
  summaryArtifactSchema,
} from "./schemas"

const labels = [{ refId: "S1", sourceTitle: "Lecture notes" }]

describe("generation schemas", () => {
  const question = (index: number) => ({
    question: `Question ${index}?`,
    options: ["A", "B", "C", "D"] as [string, string, string, string],
    answerIndex: 0,
    explanation: "Grounded in S1.",
    sourceRefs: "S1",
  })

  it("builds exact-count quiz schemas instead of rejecting larger requested sets", () => {
    const twelve = Array.from({ length: 12 }, (_, index) => question(index + 1))

    expect(quizArtifactSchemaFor(12).safeParse({ questions: twelve }).success).toBe(true)
    expect(quizArtifactSchema.safeParse({ questions: twelve }).success).toBe(false)
    expect(generationSchemaFor("QUIZ", { itemCount: 12 }).safeParse({ questions: twelve }).success).toBe(true)
  })

  it("builds exact-count flashcard schemas for append and large decks", () => {
    const thirty = Array.from({ length: 30 }, (_, index) => ({
      front: `Card ${index + 1}?`,
      back: `Answer ${index + 1}`,
      sourceRefs: "S1",
    }))

    expect(generationSchemaFor("FLASHCARDS", { itemCount: 30 }).safeParse({ cards: thirty }).success).toBe(true)
    expect(generationSchemaFor("FLASHCARDS", { itemCount: 30 }).safeParse({ cards: thirty.slice(0, 29) }).success).toBe(false)
  })
})

describe("normalizeArtifactOutput", () => {
  it("accepts wrapper aliases, field aliases, and source objects", () => {
    const normalized = normalizeArtifactOutput(
      "GLOSSARY",
      {
        glossary: [
          {
            word: "Photosynthesis",
            meaning: "Plants convert light into chemical energy.",
            source: { sourceTitle: "Lecture notes" },
          },
        ],
      },
      labels
    )

    expect(normalized).toEqual({
      terms: [
        {
          term: "Photosynthesis",
          definition: "Plants convert light into chemical energy.",
          sourceRefs: "S1",
        },
      ],
    })
    expect(glossaryArtifactSchema.safeParse(normalized).success).toBe(true)
  })

  it("accepts a bare flashcard array and a singular source ref", () => {
    const normalized = normalizeArtifactOutput(
      "FLASHCARDS",
      [
        {
          question: "What does S1 define?",
          answer: "The key term.",
          sourceRef: "S1",
        },
      ],
      labels
    )

    expect(flashcardsArtifactSchema.safeParse(normalized).success).toBe(true)
  })

  it("unwraps a data envelope for study guides", () => {
    const normalized = normalizeArtifactOutput(
      "STUDY_GUIDE",
      {
        data: {
          notes: [{ heading: "Overview", body: "The source explains the setup.", ref: "S1" }],
        },
      },
      labels
    )

    expect(studyGuideArtifactSchema.safeParse(normalized).success).toBe(true)
  })

  it("falls back to the only available source label when the model omits refs", () => {
    const normalized = normalizeArtifactOutput(
      "FLASHCARDS",
      { cards: [{ front: "Question", back: "Answer" }] },
      labels
    )

    expect(flashcardsArtifactSchema.safeParse(normalized).success).toBe(true)
  })

  it("keeps quiz answer letters and still produces a valid shape", () => {
    const questions = Array.from({ length: 5 }, (_, index) => ({
      question: `Question ${index + 1}?`,
      choices: ["S0", "S1", "S2", "S3"],
      answer: "B",
      explanation: "S1 is the labeled source.",
      sourceRef: "S1",
    }))
    const normalized = normalizeArtifactOutput("QUIZ", { questions }, labels)

    const parsed = quizArtifactSchema.safeParse(normalized)
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.questions[0]?.answerIndex).toBe(1)
  })

  it("derives key points from an overview-only summary", () => {
    const normalized = normalizeArtifactOutput(
      "SUMMARY",
      { summary: "A single grounded overview." },
      labels
    )

    expect(summaryArtifactSchema.safeParse(normalized).success).toBe(true)
  })
})

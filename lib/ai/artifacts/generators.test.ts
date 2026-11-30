import { beforeEach, describe, expect, it, vi, type Mock } from "vitest"

import { invokeStructured, StructuredOutputError } from "../structured"
import { generateFlashcardsArtifact, generateQuizArtifact } from "./generators"

vi.mock("../structured", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../structured")>()
  return { ...actual, invokeStructured: vi.fn() }
})

const mockInvoke = invokeStructured as unknown as Mock
const labels = [{ refId: "S1", sourceId: "source-1", sourceTitle: "Lecture notes" }]

type FakeMessage = { content: unknown }

function messageText(message: FakeMessage) {
  return typeof message.content === "string"
    ? message.content
    : JSON.stringify(message.content)
}

function systemText(callIndex: number) {
  const messages = mockInvoke.mock.calls[callIndex]![1] as FakeMessage[]
  return messageText(messages[0]!)
}

function cards(from: number, to: number) {
  return Array.from({ length: to - from + 1 }, (_, index) => {
    const number = from + index
    return {
      front: `Card ${number}?`,
      back: `Answer ${number}`,
      sourceRefs: "S1",
    }
  })
}

function questions(from: number, to: number) {
  return Array.from({ length: to - from + 1 }, (_, index) => {
    const number = from + index
    return {
      question: `Question ${number}?`,
      options: ["Option A", "Option B", "Option C", "Option D"],
      answerIndex: 0,
      explanation: `Explanation ${number}`,
      sourceRefs: "S1",
    }
  })
}

describe("count-aware artifact generation", () => {
  beforeEach(() => {
    mockInvoke.mockReset()
  })

  it("generates large flashcard sets in bounded chunks with explicit counts and avoid prompts", async () => {
    mockInvoke
      .mockResolvedValueOnce({ cards: cards(1, 15) })
      .mockResolvedValueOnce({ cards: cards(16, 18) })

    const result = await generateFlashcardsArtifact("Source text", labels, {
      itemCount: 18,
      avoidPrompts: ["Avoid this prompt"],
    })

    expect(result.cards.map((card) => card.front)).toEqual([
      ...cards(1, 18).map((card) => card.front),
    ])
    expect(mockInvoke).toHaveBeenCalledTimes(2)
    expect(systemText(0)).toContain("exactly 15 cards")
    expect(systemText(0)).toContain("Avoid this prompt")
    expect(systemText(1)).toContain("exactly 3 cards")
    expect(systemText(1)).toContain("Do not repeat or paraphrase")
  })

  it("deduplicates repeated prompts across chunks and reports progress", async () => {
    mockInvoke
      .mockResolvedValueOnce({ cards: cards(1, 15) })
      .mockResolvedValueOnce({ cards: [cards(1, 1)[0]!, ...cards(16, 18)] })
    const progress: Array<[number, number]> = []

    const result = await generateFlashcardsArtifact(
      "Source text",
      labels,
      { itemCount: 18 },
      { onProgress: (completed, total) => progress.push([completed, total]) }
    )

    expect(result.cards).toHaveLength(18)
    expect(result.cards.at(-1)?.front).toBe("Card 18?")
    expect(progress.at(-1)).toEqual([18, 18])
  })

  it("fails clearly instead of silently padding with duplicate flashcards", async () => {
    mockInvoke
      .mockResolvedValueOnce({ cards: cards(1, 15) })
      .mockResolvedValueOnce({ cards: cards(1, 4) })

    const error = await generateFlashcardsArtifact(
      "Source text",
      labels,
      { itemCount: 18 }
    ).catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(StructuredOutputError)
    expect((error as StructuredOutputError).code).toBe("schema_mismatch")
  })

  it("generates large quizzes in bounded chunks and threads difficulty and focus", async () => {
    mockInvoke
      .mockResolvedValueOnce({ questions: questions(1, 10) })
      .mockResolvedValueOnce({ questions: questions(11, 12) })

    const result = await generateQuizArtifact("Source text", labels, {
      itemCount: 12,
      difficulty: "hard",
      focus: "consistency",
    })

    expect(result.questions).toHaveLength(12)
    expect(mockInvoke).toHaveBeenCalledTimes(2)
    expect(systemText(0)).toContain("exactly 10 multiple-choice questions")
    expect(systemText(0)).toContain("challenging analysis and edge cases")
    expect(systemText(0)).toContain("Focus especially on: consistency.")
    expect(systemText(1)).toContain("exactly 2 multiple-choice questions")
  })
})

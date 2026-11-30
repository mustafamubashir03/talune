import { describe, expect, it } from "vitest"

import {
  buildStudyOrder,
  countStudyFilters,
  emptyFlashcardProgress,
  flashcardProgressKey,
  formatStudyTime,
  parseFlashcardProgress,
  type MarkMap,
  parseQuizDifficulties,
  quizDifficultyKey,
} from "./study-session"

describe("flashcard progress", () => {
  it("namespaces progress by artifact", () => {
    expect(flashcardProgressKey("abc")).toBe("talune:flashcards:abc:progress:v1")
    expect(quizDifficultyKey("abc")).toBe("talune:quiz:abc:difficulty:v1")
  })

  it("ignores corrupt or unusable stored progress", () => {
    expect(parseFlashcardProgress(null)).toEqual(emptyFlashcardProgress())
    expect(parseFlashcardProgress("not json")).toEqual(emptyFlashcardProgress())
    expect(parseFlashcardProgress('{"marks":{"0":"later","2":"known"}}').marks).toEqual({
      "2": "known",
    })
  })

  it("counts only marks the study UI can actually make", () => {
    const marks = { "0": "again", "1": "difficult", "3": "known" } as const
    expect(countStudyFilters(5, marks)).toEqual({
      all: 5,
      "needs-work": 2,
      unseen: 2,
      difficult: 1,
      known: 1,
    })
  })
})

describe("study deck ordering", () => {
  const marks: MarkMap = { "0": "known", "1": "again", "3": "difficult" }

  it("starts with again, then difficult, then unseen, then known", () => {
    expect(buildStudyOrder({ total: 5, marks })).toEqual([1, 3, 2, 4, 0])
  })

  it("filters to a real subset instead of hiding cards cosmetically", () => {
    expect(buildStudyOrder({ total: 5, marks, filter: "needs-work" })).toEqual([1, 3])
    expect(buildStudyOrder({ total: 5, marks, filter: "unseen" })).toEqual([2, 4])
    expect(buildStudyOrder({ total: 5, marks, filter: "known" })).toEqual([0])
    expect(buildStudyOrder({ total: 5, marks, filter: "difficult" })).toEqual([3])
  })

  it("shuffles deterministically when given a random source", () => {
    let seed = 0
    const random = () => {
      seed += 1
      return seed % 4 === 0 ? 0.99 : 0.1
    }
    expect(buildStudyOrder({ total: 4, marks: {}, shuffle: true, random })).toEqual([
      1, 2, 3, 0,
    ])
  })

  it("keeps only valid user difficulty ratings", () => {
    expect(
      parseQuizDifficulties('{"0":"hard","1":"impossible","2":"easy"}')
    ).toEqual({ "0": "hard", "2": "easy" })
  })
})

describe("timer display", () => {
  it("formats remaining time without negative values", () => {
    expect(formatStudyTime(300_000)).toBe("05:00")
    expect(formatStudyTime(59_999)).toBe("00:59")
    expect(formatStudyTime(-1)).toBe("00:00")
  })
})

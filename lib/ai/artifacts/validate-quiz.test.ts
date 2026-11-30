import { describe, expect, it } from "vitest"

import { validateQuiz } from "./validate-quiz"

const labels = [{ refId: "S1", sourceId: "source-1", sourceTitle: "Lecture notes" }]

function quiz(count: number) {
  return {
    questions: Array.from({ length: count }, (_, index) => ({
      question: `Question ${index + 1}?`,
      options: ["Option A", "Option B", "Option C", "Option D"] as [
        string,
        string,
        string,
        string,
      ],
      answerIndex: 0,
      explanation: `Explanation ${index + 1}`,
      sourceRefs: "S1",
    })),
  }
}

describe("validateQuiz", () => {
  it("accepts the requested count instead of assuming five questions", () => {
    const result = validateQuiz(quiz(12), labels, 12)
    expect(result.valid).toBe(true)
    expect(result.feedback).toBe("Quiz is valid.")
  })

  it("reports an exact-count mismatch when the default is used", () => {
    const result = validateQuiz(quiz(12), labels)
    expect(result.valid).toBe(false)
    expect(result.feedback).toContain("Provide exactly 5 questions.")
  })
})

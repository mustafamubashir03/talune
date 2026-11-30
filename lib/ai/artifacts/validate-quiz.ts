import type { SourceLabel } from "@/lib/ai/artifacts/load-context"
import type { QuizArtifactContent } from "@/lib/ai/artifacts/schemas"

export type QuizValidationResult = {
  valid: boolean
  feedback: string
}

function normalize(value: string) {
  return value.replace(/\s+/g, " ").trim().toLowerCase()
}

/** Deterministic quality gate for the quiz before it is persisted. */
export function validateQuiz(
  quiz: QuizArtifactContent,
  sourceLabels: SourceLabel[],
  expectedCount = 5
): QuizValidationResult {
  const knownRefs = new Set(sourceLabels.map((label) => label.refId))
  const issues: string[] = []
  const seenQuestions = new Set<string>()

  if (quiz.questions.length !== expectedCount) {
    issues.push(`Provide exactly ${expectedCount} questions.`)
  }

  quiz.questions.forEach((question, index) => {
    const label = `Question ${index + 1}`

    if (!question.question.trim()) issues.push(`${label} needs a question.`)

    const questionKey = normalize(question.question)
    if (seenQuestions.has(questionKey)) {
      issues.push(`${label} repeats an earlier question.`)
    }
    seenQuestions.add(questionKey)

    const options = question.options.map((option) => option.trim())
    if (options.some((option) => !option)) {
      issues.push(`${label} has an empty answer option.`)
    }
    if (new Set(options.map(normalize)).size !== options.length) {
      issues.push(`${label} has duplicate answer options.`)
    }
    if (
      !Number.isInteger(question.answerIndex) ||
      question.answerIndex < 0 ||
      question.answerIndex > 3
    ) {
      issues.push(`${label} needs an answer index from 0 to 3.`)
    }
    if (!question.explanation.trim()) {
      issues.push(`${label} needs an explanation.`)
    }
    if (!knownRefs.has(question.sourceRefs)) {
      issues.push(`${label} cites ${question.sourceRefs}, which is not an available source.`)
    }
  })

  return {
    valid: issues.length === 0,
    feedback:
      issues.length === 0
        ? "Quiz is valid."
        : `Fix these quiz issues:\n- ${issues.join("\n- ")}`,
  }
}

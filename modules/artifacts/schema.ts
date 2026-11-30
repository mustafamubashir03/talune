import { z } from "zod"

import { GENERATED_ARTIFACT_TYPES } from "@/lib/artifact-types"
import { resourceIdSchema } from "@/lib/api/request"
import {
  GENERATION_DIFFICULTIES,
  FLASHCARD_COUNT,
  GLOSSARY_COUNT,
  QUIZ_COUNT,
} from "@/lib/ai/artifacts/constants"

export const artifactRequestSchema = z.object({
  type: z.enum(GENERATED_ARTIFACT_TYPES),
  sourceIds: z.array(resourceIdSchema).min(1).max(30),
  /** Mind-map options. */
  mindMapSize: z.enum(["compact", "detailed"]).optional(),
  mindMapFocus: z.string().trim().max(200).optional(),
  /** Flashcard, quiz, and glossary generation controls. */
  itemCount: z.number().int().min(3).max(60).optional(),
  difficulty: z.enum(GENERATION_DIFFICULTIES).optional(),
  focus: z.string().trim().max(200).optional(),
  /** Append newly generated items to an existing artifact instead of creating one. */
  appendToArtifactId: resourceIdSchema.optional(),
  /** Prompt text already used in the target deck/quiz. */
  avoidPrompts: z.array(z.string().trim().max(200)).max(200).optional(),
})

export type ArtifactRequest = z.infer<typeof artifactRequestSchema>

export function generationOptionsFor(input: ArtifactRequest) {
  if (
    input.type !== "FLASHCARDS" &&
    input.type !== "QUIZ" &&
    input.type !== "GLOSSARY"
  ) {
    return undefined
  }
  const limits =
    input.type === "FLASHCARDS"
      ? FLASHCARD_COUNT
      : input.type === "QUIZ"
        ? QUIZ_COUNT
        : GLOSSARY_COUNT
  const requested = input.itemCount ?? limits.default
  return {
    itemCount: Math.min(limits.max, Math.max(limits.min, requested)),
    difficulty: input.difficulty ?? "mixed",
    focus: input.focus?.trim() || undefined,
    avoidPrompts: input.avoidPrompts?.slice(0, 200),
  }
}

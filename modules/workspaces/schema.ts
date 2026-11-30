import { z } from "zod"

export const workspaceTitleSchema = z
  .string()
  .trim()
  .min(1, "Give the workspace a title")
  .max(100, "Keep the title under 100 characters")

export const createWorkspaceSchema = z.object({
  title: workspaceTitleSchema,
})

export const updateWorkspaceSchema = z.object({
  title: workspaceTitleSchema,
})

export const chatRequestSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, "Ask a question")
    .max(2000, "Keep the question under 2000 characters"),
  sourceIds: z.array(z.string().trim().min(1)).max(50).optional(),
})

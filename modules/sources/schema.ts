import { z } from "zod"

import { SourceKind } from "@/generated/prisma/enums"
import { MAX_EXTRACTED_TEXT_LENGTH } from "@/lib/sources/constants"

const createTitleSchema = z.string().trim().max(160, "Keep the title under 160 characters")
const updateTitleSchema = z
  .string()
  .trim()
  .min(1, "Give the source a title")
  .max(160, "Keep the title under 160 characters")

const kindSchema = z.enum(SourceKind)

const urlSchema = z
  .union([z.literal(""), z.url("Enter a valid URL")])
  .transform((value) => value || null)
  .nullish()

const textSchema = z
  .string()
  .trim()
  .max(MAX_EXTRACTED_TEXT_LENGTH, "This source has too much text")
  .nullish()
  .transform((value) => value ?? "")

export const createSourceSchema = z.object({
  title: createTitleSchema.default(""),
  kind: kindSchema.default(SourceKind.TEXT),
  originalUrl: urlSchema,
  extractedText: textSchema,
})

export const updateSourceSchema = z
  .object({
    title: updateTitleSchema.optional(),
    originalUrl: urlSchema,
    extractedText: textSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field to update",
  })

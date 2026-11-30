import type {
  ArtifactStatus,
  ArtifactType as PrismaArtifactType,
} from "@/generated/prisma/enums"
import type { ResolvedArtifactContent } from "@/lib/ai/artifacts/schemas"

export type ArtifactType = PrismaArtifactType

export type ArtifactItem = {
  id: string
  type: ArtifactType
  title: string
  sourceIds: string[]
  status: ArtifactStatus
  errorMessage: string | null
  generationDiagnostics?: Record<string, unknown>
  content: ResolvedArtifactContent
  createdAt: string
}

export const ARTIFACT_TYPE_LABELS: Record<ArtifactType, string> = {
  SUMMARY: "Briefing doc",
  FLASHCARDS: "Flashcards",
  QUIZ: "Quiz",
  STUDY_GUIDE: "Study guide",
  GLOSSARY: "Glossary",
  MIND_MAP: "Mind map",
  AUDIO_OVERVIEW: "Audio overview",
  VIDEO: "Video",
}

/** The only artifact types the generation graph can actually produce. */
export const GENERATED_ARTIFACT_TYPES = [
  "SUMMARY",
  "FLASHCARDS",
  "QUIZ",
  "STUDY_GUIDE",
  "GLOSSARY",
  "MIND_MAP",
  "AUDIO_OVERVIEW",
  "VIDEO",
] as const

export type GeneratedArtifactType = (typeof GENERATED_ARTIFACT_TYPES)[number]

export function isGeneratedArtifactType(
  type: ArtifactType
): type is GeneratedArtifactType {
  return (GENERATED_ARTIFACT_TYPES as readonly ArtifactType[]).includes(type)
}

export type ArtifactGenerationPhase =
  | "loading-context"
  | "generating"
  | "validating"
  | "revising"
  | "retrying"
  | "linking-sources"
  | "validation-failed"
  | "no-context"

export const ARTIFACT_PHASE_LABELS: Record<ArtifactGenerationPhase, string> = {
  "loading-context": "Reading your sources",
  generating: "Writing",
  validating: "Checking the answers",
  revising: "Improving the draft",
  retrying: "Retrying with a correction",
  "linking-sources": "Linking sources",
  "validation-failed": "Validation failed",
  "no-context": "No sources selected",
}

export type ArtifactStreamEvent =
  | { type: "status"; phase: ArtifactGenerationPhase }
  | { type: "progress"; completed: number; total: number }
  | { type: "artifact"; artifact: ArtifactItem }


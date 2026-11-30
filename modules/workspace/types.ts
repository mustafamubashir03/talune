import type { ArtifactStatus } from "@/generated/prisma/enums"
import type { ResolvedArtifactContent } from "@/lib/ai/artifacts/schemas"
import type {
  ArtifactType,
  GeneratedArtifactType,
} from "@/lib/artifact-types"
import type { ChatCitation } from "@/lib/chat-types"

export type ChatMessage = {
  id: string
  role: "user" | "assistant"
  content: string
  sourceIds: string[]
  citations?: ChatCitation[]
}

/** Desktop layout presets: all panels, two-panel splits, or chat only. */
export type PanelMode = "studio" | "reading" | "writing" | "focus"

/**
 * Generated artifacts keep their database type verbatim. Local notes are the
 * only client-only kind; legacy rows for unsupported types are shown as such.
 */
export type ArtifactKind = GeneratedArtifactType | "NOTE" | "UNSUPPORTED"

export type Artifact = {
  id: string
  kind: ArtifactKind
  title: string
  content: string
  sourceIds: string[]
  createdAt: string
  type?: ArtifactType
  status?: ArtifactStatus
  errorMessage?: string | null
  generationDiagnostics?: Record<string, unknown>
  structuredContent?: ResolvedArtifactContent
  citations?: ChatCitation[]
}

export type ArtifactGenerationConfig = {
  itemCount?: number
  difficulty?: "easy" | "medium" | "hard" | "mixed"
  focus?: string
  appendToId?: string
  avoidPrompts?: string[]
}



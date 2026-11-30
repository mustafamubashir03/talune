export type {
  ArtifactGenerationPhase,
  ArtifactStreamEvent,
} from "./artifact-types"

export type ChatCitation = {
  refId: string
  sourceId: string
  sourceTitle: string
  chunkIndex: number
  excerpt: string
  /** Source kind (e.g. YOUTUBE). */
  kind?: string
  /** 1-based PDF page the excerpt came from. */
  pageNumber?: number
  /** Website section/page provenance for chunk-level citations. */
  sectionTitle?: string
  pageTitle?: string
  /** Video timing (YouTube transcript citations). */
  startSeconds?: number
  endSeconds?: number
  /** Deep link (YouTube at timestamp). */
  url?: string
  /** Original video URL. */
  sourceUrl?: string
}

export type ChatCitations = ChatCitation[]

export type ChatMessageItem = {
  id: string
  role: "USER" | "ASSISTANT"
  content: string
  citations: ChatCitation[] | null
  createdAt: string
}

export type ChatGenerationPhase =
  | "preparing"
  | "searching"
  | "writing"
  | "citing"

export type ChatStreamEvent =
  | { type: "user"; message: ChatMessageItem }
  | { type: "status"; phase: ChatGenerationPhase }
  | { type: "delta"; delta: string }
  | { type: "assistant"; message: ChatMessageItem }


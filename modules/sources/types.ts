import type { SourceKind, SourceStatus } from "@/generated/prisma/enums"

export type { SourceKind, SourceStatus }

export type IndexingJobSummary = {
  status: string
  totalChunks: number
  completedChunks: number
  failedChunks: number
  progress: number
  errorMessage: string | null
  retryAfter: string | null
  startedAt: string | null
  completedAt: string | null
  updatedAt: string
}

export type SourceDto = {
  id: string
  workspaceId: string
  title: string
  kind: SourceKind
  originalUrl: string | null
  extractedText?: string
  fileName: string | null
  mimeType: string | null
  fileSize: number | null
  status: SourceStatus
  errorMessage: string | null
  createdAt: string
  /** Indexing job progress and status (asynchronous embedding pipeline). */
  indexingJob?: IndexingJobSummary | null
  /** Source-kind specific metadata (e.g. YouTube video info). */
  metadata?: unknown
}

export type UploadStreamEvent =
  | { type: "received"; totalFiles: number; totalBytes: number }
  | {
      type: "uploading"
      fileName: string
      index: number
      total: number
      loaded: number
      totalBytes: number
      percentage: number
    }
  | { type: "processing"; fileName: string; index: number; total: number }
  | { type: "source"; source: SourceDto }
  | { type: "error"; fileName: string; message: string }
  | { type: "complete"; succeeded: number; failed: number }


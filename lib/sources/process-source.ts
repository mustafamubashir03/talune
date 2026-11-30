import type { SourceKind, SourceStatus } from "@/generated/prisma/enums"

import { prisma } from "@/lib/prisma"
import {
  deriveSourceTitle,
  normalizeExtractedText,
  takeWebsiteExtractionMetadata,
} from "@/lib/sources/shared"
import { embeddingJobQueue } from "@/lib/embedding/job-queue"
import { deleteSourceVectors } from "../ai/vector-store"


export const sourceSelect = {
  id: true,
  workspaceId: true,
  title: true,
  kind: true,
  status: true,
  errorMessage: true,
  extractedText: true,
  originalUrl: true,
  fileName: true,
  mimeType: true,
  fileSize: true,
  createdAt: true,
  metadata: true,
  embeddingJobs: {
    select: {
      status: true,
      totalChunks: true,
      completedChunks: true,
      failedChunks: true,
      errorMessage: true,
      retryAfter: true,
      startedAt: true,
      completedAt: true,
      updatedAt: true,
    },
    orderBy: { createdAt: "desc" },
    take: 1,
  },
} as const

/**
 * Lightweight list projection. Extracted text can be ~2MB per source; sending
 * it on every list fetch (and every polling tick) made the workspace heavy.
 * Full text is loaded on demand via GET /sources/[sourceId].
 */
export const sourceListSelect = {
  id: sourceSelect.id,
  workspaceId: sourceSelect.workspaceId,
  title: sourceSelect.title,
  kind: sourceSelect.kind,
  status: sourceSelect.status,
  errorMessage: sourceSelect.errorMessage,
  originalUrl: sourceSelect.originalUrl,
  fileName: sourceSelect.fileName,
  mimeType: sourceSelect.mimeType,
  fileSize: sourceSelect.fileSize,
  createdAt: sourceSelect.createdAt,
  metadata: sourceSelect.metadata,
  embeddingJobs: sourceSelect.embeddingJobs,
} as const

export type IndexingJob = {
  status: string
  totalChunks: number
  completedChunks: number
  failedChunks: number
  errorMessage: string | null
  retryAfter: Date | null
  startedAt: Date | null
  completedAt: Date | null
  updatedAt: Date
}

export type ProcessedSource = {
  id: string
  workspaceId: string
  title: string
  kind: SourceKind
  status: SourceStatus
  errorMessage: string | null
  extractedText?: string
  originalUrl: string | null
  fileName: string | null
  mimeType: string | null
  fileSize: number | null
  createdAt: Date
  metadata: import("@/generated/prisma/client").Prisma.JsonValue | null
  embeddingJobs?: IndexingJob[] | null
}

export function serializeSource(source: ProcessedSource) {
  const job = source.embeddingJobs?.[0] ?? null

  const indexingJob = job
    ? {
        status: job.status,
        totalChunks: job.totalChunks,
        completedChunks: job.completedChunks,
        failedChunks: job.failedChunks,
        errorMessage: job.errorMessage,
        retryAfter: job.retryAfter ? job.retryAfter.toISOString() : null,
        startedAt: job.startedAt ? job.startedAt.toISOString() : null,
        completedAt: job.completedAt ? job.completedAt.toISOString() : null,
        updatedAt: job.updatedAt.toISOString(),
        progress:
          job.totalChunks > 0
            ? Math.round((job.completedChunks / job.totalChunks) * 100)
            : 0,
      }
    : null

  return {
    ...source,
    createdAt: source.createdAt.toISOString(),
    indexingJob,
  }
}

export function findSourceById(id: string) {
  return prisma.source.findUnique({
    where: { id },
    select: sourceSelect,
  })
}

type SourceRecordInput = {
  workspaceId: string
  title?: string | null
  kind: SourceKind
  extractedText?: string
  originalUrl?: string | null
  fileName?: string | null
  mimeType?: string | null
  fileSize?: number | null
  /** Compact extraction metadata (e.g. PDF page map). Never stores file bytes. */
  metadata?: Record<string, unknown>
}

export async function createAndIndexSource(input: SourceRecordInput) {
  // Re-adding the same URL reuses the existing source (and its vector IDs)
  // instead of creating a second source with duplicate chunks.
  if (input.originalUrl) {
    const existing = await prisma.source.findFirst({
      where: {
        workspaceId: input.workspaceId,
        originalUrl: input.originalUrl,
        kind: input.kind,
      },
      select: sourceSelect,
    })
    if (existing) return existing
  }

  const extractedText = normalizeExtractedText(input.extractedText ?? "")
  const website =
    input.kind === "WEBSITE" && !input.metadata
      ? takeWebsiteExtractionMetadata({
          originalUrl: input.originalUrl,
          extractedText,
        })
      : null
  // URL-hosted PDFs keep the same top-level page map as uploaded PDFs so the
  // existing page-aware chunker can cite pages; website fields ride along nested.
  const metadata =
    input.metadata ??
    (website
      ? website.pdf
        ? { ...website.pdf, website }
        : website
      : undefined)

  const source = await prisma.source.create({
    data: {
      workspaceId: input.workspaceId,
      title: deriveSourceTitle({
        title: input.title,
        kind: input.kind,
        originalUrl: input.originalUrl,
        extractedText,
        fileName: input.fileName,
      }),
      kind: input.kind,
      extractedText,
      originalUrl: input.originalUrl ?? null,
      fileName: input.fileName ?? null,
      mimeType: input.mimeType ?? null,
      fileSize: input.fileSize ?? null,
      status: "QUEUED",
      ...(metadata
        ? {
            metadata: metadata as import("@/generated/prisma/client").Prisma.InputJsonValue,
          }
        : {}),
    },
    select: sourceSelect,
  })

  try {
    await embeddingJobQueue.enqueue({
      workspaceId: source.workspaceId,
      sourceId: source.id,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "enqueue failed"
    await prisma.source.update({
      where: { id: source.id },
      data: { status: "FAILED", errorMessage: message },
    })
  }

  return prisma.source.findUniqueOrThrow({
    where: { id: source.id },
    select: sourceSelect,
  })
}

export function createFailedSource(
  input: Omit<SourceRecordInput, "extractedText"> & { errorMessage: string }
) {
  return prisma.source.create({
    data: {
      workspaceId: input.workspaceId,
      title: deriveSourceTitle({
        title: input.title,
        kind: input.kind,
        originalUrl: input.originalUrl,
        fileName: input.fileName,
      }),
      kind: input.kind,
      extractedText: "",
      originalUrl: input.originalUrl ?? null,
      fileName: input.fileName ?? null,
      mimeType: input.mimeType ?? null,
      fileSize: input.fileSize ?? null,
      status: "FAILED",
      errorMessage: input.errorMessage,
    },
    select: sourceSelect,
  })
}

export function markSourceProcessing(id: string) {
  return prisma.source.update({
    where: { id },
    data: { status: "PROCESSING", errorMessage: null },
    select: sourceSelect,
  })
}

export async function reindexSource(id: string) {
  const source = await prisma.source.findUnique({
    where: { id },
    select: { workspaceId: true, id: true },
  })
  if (!source) throw new Error("Source not found")

  // Force: clear stale vectors and start a fresh job so the source is
  // re-embedded from scratch (used by retry / update flows).
  await embeddingJobQueue.enqueue({
    workspaceId: source.workspaceId,
    sourceId: source.id,
    force: true,
  })

  return prisma.source.findUniqueOrThrow({
    where: { id },
    select: sourceSelect,
  })
}

export async function removeSource(source: ProcessedSource) {
  await deleteSourceVectors(source.workspaceId, source.id)
  await prisma.source.delete({ where: { id: source.id } })
}



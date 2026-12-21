/**
 * Embedding job queue.
 *
 * Persistent (Prisma-backed) ingestion jobs with an in-process worker. Every
 * source that needs embedding gets exactly one job; the worker processes jobs
 * one at a time (configurable concurrency) so the shared provider rate limit
 * (RPM/TPM) is never exceeded, regardless of how many sources are ingesting
 * concurrently.
 *
 * Lifecycle:
 *  PENDING → RUNNING → COMPLETED (source READY)
 *  PENDING → RUNNING → FAILED (source FAILED, permanent error)
 *  PENDING → RUNNING → RATE_LIMITED (source RATE_LIMITED; retried automatically
 *     once retryAfter passes)
 *  PENDING | RUNNING | RATE_LIMITED → CANCELLED (source back to QUEUED)
 *
 * Resume: on start, RUNNING jobs are reset to PENDING. Each run re-checks
 * Pinecone for vectors that already exist and skips them, so a restarted or
 * retried job never re-embeds completed batches and never creates duplicates.
 */

import { after } from "next/server"

import { prisma } from "@/lib/prisma"
import {
  deleteSourceVectors,
  splitPdfPagesIntoChunks,
  splitTextIntoChunks,
  splitWebsiteSectionsIntoChunks,
  upsertDocumentsWithRetry,
  type SourceDocument,
  type UpsertChunk,
} from "@/lib/ai/vector-store"
import { readPdfPagesFromSource } from "@/lib/sources/pdf-metadata"
import { readWebsiteMetadata } from "@/lib/sources/shared"
import { chunkTranscriptSegments } from "@/lib/sources/youtube/chunking"
import type { TranscriptSegment } from "@/lib/sources/youtube/transcript"
import { Pinecone } from "@pinecone-database/pinecone"
import {
  JobStatus,
  SourceStatus,
  type SourceKind,
} from "@/generated/prisma/enums"
import { EmbeddingService, PermanentEmbeddingError, TransientEmbeddingError, AbortEmbeddingError } from "./service"
import { planBatches } from "./batch"
import { embeddingConfig } from "./config"

const FETCH_IDS_PER_REQUEST = 100
const DEFAULT_BACKOFF_MS = 30_000

/** Bounded draining: one invocation never runs an infinite worker loop. */
const CLAIM_SCAN_LIMIT = 20
const STALE_LEASE_MS = 15 * 60_000
const DEFAULT_DRAIN_MAX_JOBS = 1
const DEFAULT_DRAIN_MAX_WALL_MS = 240_000

export type EmbeddingDrainOptions = {
  /** Maximum jobs claimed by this invocation. Capped by embedding concurrency and 8. */
  maxJobs?: number
  /** Hard wall-clock ceiling for this invocation. */
  maxWallMs?: number
}

export type EmbeddingDrainResult = {
  claimed: number
  completed: number
  failed: number
  rateLimited: number
  cancelled: number
}

/** Source-facing explanation shown after an explicit cancellation. */
export const CANCELLED_SOURCE_MESSAGE =
  "Indexing was cancelled. Retry the source to resume from completed chunks."

type JobRow = {
    id: string
    workspaceId: string
    sourceId: string
    provider: string
    model: string
    status: string
    totalChunks: number
    completedChunks: number
    failedChunks: number
    errorMessage: string | null
    retryAfter: Date | null
    createdAt: Date
    startedAt: Date | null
    completedAt: Date | null
}

function isTerminal(status: string): boolean {
    return status === "COMPLETED" || status === "FAILED" || status === "CANCELLED"
}

export type JobInfo = {
    id: string
    sourceId: string
    status: string
    totalChunks: number
    completedChunks: number
    failedChunks: number
    errorMessage: string | null
    retryAfter: Date | null
    startedAt: Date | null
    completedAt: Date | null
    progress: number
}

export class EmbeddingJobQueue {
    private readonly running = new Set<string>()
    private readonly abortControllers = new Map<string, AbortController>()

    /**
     * Bounded, stateless drain. A scheduled invocation claims a small number of
     * jobs, processes them, and exits. Durable state lives in `embedding_job`;
     * no timer or process-local worker loop survives between invocations.
     */
    async drain(options: EmbeddingDrainOptions = {}): Promise<EmbeddingDrainResult> {
        // Jobs run sequentially, so the batch size is independent of the
        // provider concurrency; it is only bounded to keep one invocation small.
        const maxJobs = Math.min(
            Math.max(1, options.maxJobs ?? DEFAULT_DRAIN_MAX_JOBS),
            8
        )
        const deadline = Date.now() + Math.max(1_000, options.maxWallMs ?? DEFAULT_DRAIN_MAX_WALL_MS)
        const result: EmbeddingDrainResult = {
            claimed: 0,
            completed: 0,
            failed: 0,
            rateLimited: 0,
            cancelled: 0,
        }

        while (result.claimed < maxJobs && Date.now() < deadline) {
            const job = await this.claimNextJob()
            if (!job) break
            result.claimed += 1
            const status = await this.runJob(job)
            if (status === JobStatus.COMPLETED) result.completed += 1
            else if (status === JobStatus.FAILED) result.failed += 1
            else if (status === JobStatus.RATE_LIMITED) result.rateLimited += 1
            else if (status === JobStatus.CANCELLED) result.cancelled += 1
        }
        return result
    }

    /**
     * Starts a small drain in the same invocation when enqueueing happens
     * inside a request (Next `after`). Outside a request (scripts/tests) this
     * is a no-op; the daily reconciliation schedule covers pending work.
     */
    private scheduleDrain() {
        try {
            after(async () => {
                try {
                    await this.drain({ maxJobs: 1, maxWallMs: 60_000 })
                } catch (error) {
                    console.error("Embedding drain after enqueue failed", error)
                }
            })
        } catch {
            // Not in a request scope.
        }
    }

    /** Abort any job running in this process. Persisted state remains authoritative. */
    stop() {
        for (const controller of this.abortControllers.values()) controller.abort()
    }

    /**
     * Atomically claim one due job. `startedAt` doubles as a lease timestamp;
     * jobs whose lease expired are reclaimed before scanning. The conditional
     * `updateMany` is the lock: concurrent invocations cannot claim the same row.
     */
    private async claimNextJob(): Promise<JobRow | null> {
        const now = new Date()
        const staleBefore = new Date(now.getTime() - STALE_LEASE_MS)

        await prisma.embeddingJob.updateMany({
            where: { status: JobStatus.RUNNING, startedAt: { lte: staleBefore } },
            data: { status: JobStatus.PENDING },
        })

        const candidates = await prisma.embeddingJob.findMany({
            where: {
                OR: [
                    { status: JobStatus.PENDING },
                    { status: JobStatus.RATE_LIMITED, retryAfter: { lte: now } },
                ],
            },
            orderBy: { createdAt: "asc" },
            take: CLAIM_SCAN_LIMIT,
        })

        for (const candidate of candidates) {
            if (this.running.has(candidate.sourceId)) continue

            const claimed = candidate.status === JobStatus.RATE_LIMITED
                ? await prisma.embeddingJob.updateMany({
                    where: {
                        id: candidate.id,
                        status: JobStatus.RATE_LIMITED,
                        retryAfter: { lte: now },
                    },
                    data: { status: JobStatus.RUNNING, startedAt: now },
                })
                : await prisma.embeddingJob.updateMany({
                    where: { id: candidate.id, status: JobStatus.PENDING },
                    data: { status: JobStatus.RUNNING, startedAt: now },
                })

            if (claimed.count === 1) {
                this.running.add(candidate.sourceId)
                return { ...candidate, status: JobStatus.RUNNING, startedAt: now }
            }
        }
        return null
    }

    /**
     * Enqueue a source for embedding. Returns the job record.
     *
     * `force` discards any existing (terminal) job for the source and clears
     * its vectors — used by re-index / retry so the source is re-processed
     * from scratch. Non-force enqueues are deduplicated: a source with a job
     * that isn't terminal gets its existing job returned.
     */
    async enqueue(input: {
        workspaceId: string
        sourceId: string
        force?: boolean
    }): Promise<JobInfo> {
        const { workspaceId, sourceId, force = false } = input

        // `force` still has to find the old row: `sourceId` is unique, so
        // creating a replacement before deleting it fails with a constraint.
        const existing = await prisma.embeddingJob.findUnique({
            where: { sourceId },
        })

        if (existing) {
            if (force) {
                await deleteSourceVectors(workspaceId, sourceId)
                await prisma.embeddingJob.delete({ where: { id: existing.id } })
            } else {
                // Existing jobs (including terminal ones) are deduplicated.
                return this.toJobInfo(existing)
            }
        }

        const config = embeddingConfig()
        const job = await prisma.embeddingJob.create({
            data: {
                workspaceId,
                sourceId,
                provider: config.provider,
                model: config.model,
                status: JobStatus.PENDING,
                totalChunks: 0,
                completedChunks: 0,
                failedChunks: 0,
            },
        })

        await prisma.source.update({
            where: { id: sourceId },
            data: { status: SourceStatus.QUEUED, errorMessage: null },
        })

        // Kick off bounded work now instead of waiting for the daily schedule.
        this.scheduleDrain()

        return this.toJobInfo(job)
    }

    /**
     * Cancel an in-flight or queued job. Persists the cancellation immediately
     * so polling clients see it even if the worker is between provider calls.
     * Partial vectors are kept; retrying resumes from the next missing chunk.
     */
    async cancel(sourceId: string): Promise<boolean> {
        this.abortControllers.get(sourceId)?.abort()

        const job = await prisma.embeddingJob.findUnique({
            where: { sourceId },
            select: { id: true, status: true },
        })
        if (!job || isTerminal(job.status)) return false

        const updated = await prisma.embeddingJob.updateMany({
            where: {
                id: job.id,
                status: {
                    in: [JobStatus.PENDING, JobStatus.RUNNING, JobStatus.RATE_LIMITED],
                },
            },
            data: {
                status: JobStatus.CANCELLED,
                errorMessage: CANCELLED_SOURCE_MESSAGE,
            },
        })
        if (updated.count === 0) return false

        await prisma.source.updateMany({
            where: {
                id: sourceId,
                status: {
                    in: [SourceStatus.QUEUED, SourceStatus.PROCESSING, SourceStatus.RATE_LIMITED],
                },
            },
            data: {
                status: SourceStatus.QUEUED,
                errorMessage: CANCELLED_SOURCE_MESSAGE,
            },
        })
        return true
    }

    /** Read-only snapshot of all jobs for a workspace. */
    async listJobs(workspaceId: string): Promise<JobInfo[]> {
        const rows = await prisma.embeddingJob.findMany({
            where: { workspaceId },
            orderBy: { createdAt: "desc" },
        })
        return rows.map((row) => this.toJobInfo(row))
    }

    async getJob(sourceId: string): Promise<JobInfo | null> {
        const row = await prisma.embeddingJob.findUnique({ where: { sourceId } })
        return row ? this.toJobInfo(row) : null
    }

    private toJobInfo(row: JobRow): JobInfo {
        const progress = row.totalChunks > 0
            ? Math.min(100, Math.max(0, Math.round((row.completedChunks / row.totalChunks) * 100)))
            : 0
        return {
            id: row.id,
            sourceId: row.sourceId,
            status: row.status,
            totalChunks: row.totalChunks,
            completedChunks: row.completedChunks,
            failedChunks: row.failedChunks,
            errorMessage: row.errorMessage,
            retryAfter: row.retryAfter,
            startedAt: row.startedAt,
            completedAt: row.completedAt,
            progress,
        }
    }

    /** Main job execution: embed missing chunks in bounded batches, persist per batch. */
    private async runJob(job: JobRow): Promise<JobStatus> {
        const controller = new AbortController()
        this.abortControllers.set(job.sourceId, controller)

        try {
            if (await this.isCancelled(controller, job.id)) {
                throw new AbortEmbeddingError()
            }

            const source = await prisma.source.findUnique({
                where: { id: job.sourceId },
                select: {
                    id: true,
                    workspaceId: true,
                    title: true,
                    extractedText: true,
                    kind: true,
                    metadata: true,
                    originalUrl: true,
                },
            })
            if (!source) throw new Error("Source not found")

            // The source only shows "Indexing" when the worker actually starts.
            await prisma.source.update({
                where: { id: source.id },
                data: { status: SourceStatus.PROCESSING, errorMessage: null },
            })

            const chunks = await this.buildChunks(source)
            if (chunks.length === 0) {
                throw new Error("No chunks produced from source")
            }

            const indexName = process.env.PINECONE_INDEX?.trim()
            if (!indexName) throw new Error("PINECONE_INDEX is not configured")
            const apiKey = process.env.PINECONE_API_KEY?.trim()
            if (!apiKey) throw new Error("PINECONE_API_KEY is not configured")
            const pc = new Pinecone({ apiKey })
            const index = pc.index({
                name: indexName,
                namespace: `workspace_${source.workspaceId}`,
            })

            const existingIndexes = await this.fetchExistingChunkIndexes(index, source.id, chunks.length)
            const missing = chunks.filter((chunk) => !existingIndexes.has(chunk.chunkIndex))
            let completed = chunks.length - missing.length

            await prisma.embeddingJob.update({
                where: { id: job.id },
                data: { totalChunks: chunks.length, completedChunks: completed },
            })

            if (missing.length > 0) {
                const service = EmbeddingService.shared()
                const config = embeddingConfig()
                const plan = planBatches(
                    missing.map((chunk) => chunk.text),
                    {
                        maxInputsPerRequest: config.maxInputsPerRequest,
                        maxTokensPerRequest: config.maxTokensPerRequest,
                        charsPerToken: config.charsPerToken,
                    }
                )

                let offset = 0
                for (const planned of plan.batches) {
                    if (await this.isCancelled(controller, job.id)) {
                        throw new AbortEmbeddingError()
                    }

                    const batch = missing.slice(offset, offset + planned.texts.length)
                    const result = await service.embedBatch(
                        planned.texts,
                        "document",
                        controller.signal
                    )
                    const vectors = result.embeddings
                    if (vectors.length !== batch.length) {
                        throw new Error("Embedding count does not match chunk count")
                    }

                    // IDs are derived from the original chunk index, never the
                    // position inside a resumed batch, so retries are idempotent.
                    await upsertDocumentsWithRetry(index, batch.map((chunk, batchOffset) => ({
                        _id: `${source.id}_${chunk.chunkIndex}`,
                        text: vectors[batchOffset]!,
                        workspaceId: source.workspaceId,
                        sourceId: source.id,
                        sourceTitle: source.title,
                        chunkIndex: chunk.chunkIndex,
                        chunkText: chunk.text,
                        ...(chunk.metadata ?? {}),
                    } as unknown as SourceDocument)))

                    offset += batch.length
                    completed += batch.length
                    await prisma.embeddingJob.update({
                        where: { id: job.id },
                        data: { completedChunks: completed },
                    })
                }
            }

            if (await this.isCancelled(controller, job.id)) {
                throw new AbortEmbeddingError()
            }

            await prisma.embeddingJob.update({
                where: { id: job.id },
                data: {
                    status: JobStatus.COMPLETED,
                    completedChunks: chunks.length,
                    retryAfter: null,
                    completedAt: new Date(),
                },
            })
            await prisma.source.update({
                where: { id: source.id },
                data: { status: SourceStatus.READY, errorMessage: null },
            })
            return JobStatus.COMPLETED
        } catch (error) {
            const aborted =
                error instanceof AbortEmbeddingError ||
                controller.signal.aborted ||
                (await this.isCancelled(controller, job.id))

            if (aborted) {
                await prisma.embeddingJob.update({
                    where: { id: job.id },
                    data: {
                        status: JobStatus.CANCELLED,
                        errorMessage: CANCELLED_SOURCE_MESSAGE,
                    },
                })
                await prisma.source.update({
                    where: { id: job.sourceId },
                    data: {
                        status: SourceStatus.QUEUED,
                        errorMessage: CANCELLED_SOURCE_MESSAGE,
                    },
                })
                return JobStatus.CANCELLED
            }

            if (error instanceof PermanentEmbeddingError) {
                await prisma.embeddingJob.update({
                    where: { id: job.id },
                    data: { status: JobStatus.FAILED, errorMessage: error.message },
                })
                await prisma.source.update({
                    where: { id: job.sourceId },
                    data: { status: SourceStatus.FAILED, errorMessage: error.message },
                })
                return JobStatus.FAILED
            }

            // Transient: rate limit exhausted, temporary 5xx, network error,
            // timeout. Reschedule automatically instead of failing the source.
            const retryAfterSeconds =
                error instanceof TransientEmbeddingError ? error.retryAfter : undefined
            const retryAt = retryAfterSeconds
                ? new Date(Date.now() + Math.max(0, retryAfterSeconds) * 1000)
                : new Date(Date.now() + DEFAULT_BACKOFF_MS)

            await prisma.embeddingJob.update({
                where: { id: job.id },
                data: {
                    status: JobStatus.RATE_LIMITED,
                    retryAfter: retryAt,
                    errorMessage:
                        error instanceof Error ? error.message : "Embedding service is busy. Processing will resume automatically.",
                },
            })
            await prisma.source.update({
                where: { id: job.sourceId },
                data: {
                    status: SourceStatus.RATE_LIMITED,
                    errorMessage: "Indexing is waiting for embedding capacity and will resume automatically.",
                },
            })
            return JobStatus.RATE_LIMITED
        } finally {
            this.running.delete(job.sourceId)
            this.abortControllers.delete(job.sourceId)
        }
    }

    /**
     * Build the chunks for a source. YouTube uses timestamped transcript
     * segments, PDFs stay inside their page, and websites split at headings so
     * section provenance survives into the vector metadata.
     */
    private async buildChunks(source: {
        id: string
        title: string
        extractedText: string
        kind: SourceKind
        metadata: unknown
        originalUrl: string | null
    }): Promise<UpsertChunk[]> {
        if (source.kind === "YOUTUBE") {
            const transcript = await prisma.sourceTranscript.findUnique({
                where: { sourceId: source.id },
            })
            const segments = Array.isArray(transcript?.segments)
                ? (transcript.segments as unknown as TranscriptSegment[])
                : []
            const meta = (source.metadata ?? {}) as { videoId?: string } | null

            if (segments.length > 0) {
                const videoChunks = chunkTranscriptSegments(segments)
                return videoChunks.map((chunk, index) => ({
                    chunkIndex: index,
                    text: chunk.text,
                    metadata: {
                        startSeconds: chunk.startSeconds,
                        endSeconds: chunk.endSeconds,
                        videoId: meta?.videoId ?? null,
                        url: source.originalUrl,
                        kind: "YOUTUBE",
                    },
                }))
            }
        }

        const website = readWebsiteMetadata(source.metadata)
        const websiteMetadata = source.kind === "WEBSITE"
            ? {
                kind: "WEBSITE",
                url: website?.finalUrl ?? source.originalUrl ?? null,
                ...(website?.pageTitle ? { pageTitle: website.pageTitle } : {}),
                ...(website?.strategy ? { extractionStrategy: website.strategy } : {}),
            }
            : null

        // PDFs store one canonical text value plus compact page offsets, so
        // chunk boundaries can stay inside a page and cite that page later.
        const pdfPages = readPdfPagesFromSource(source.extractedText, source.metadata)
        if (pdfPages) {
            const pageChunks = await splitPdfPagesIntoChunks(pdfPages)
            return pageChunks.map((chunk) => ({
                chunkIndex: chunk.chunkIndex,
                text: chunk.text,
                metadata: {
                    ...(websiteMetadata ?? {}),
                    pageNumber: chunk.pageNumber,
                },
            }))
        }

        if (source.kind === "WEBSITE") {
            const websiteChunks = await splitWebsiteSectionsIntoChunks(
                source.extractedText,
                websiteMetadata ?? {}
            )
            return websiteChunks
        }

        const plainChunks = await splitTextIntoChunks(source.extractedText)
        return plainChunks.map((chunk, index) => ({
            chunkIndex: index,
            text: chunk.text,
        }))
    }

    private async fetchExistingChunkIndexes(
        index: { documents: { fetch: (args: { ids: string[] }) => Promise<{ documents?: Record<string, unknown> }> } },
        sourceId: string,
        count: number
    ): Promise<Set<number>> {
        const existing = new Set<number>()
        const prefix = `${sourceId}_`
        for (let start = 0; start < count; start += FETCH_IDS_PER_REQUEST) {
            const ids: string[] = []
            for (let i = start; i < Math.min(count, start + FETCH_IDS_PER_REQUEST); i++) {
                ids.push(`${prefix}${i}`)
            }
            const fetched = await index.documents.fetch({ ids })
            const records = fetched.documents ?? {}
            for (const id of Object.keys(records)) {
                if (!id.startsWith(prefix)) continue
                const indexNum = Number(id.slice(prefix.length))
                if (Number.isInteger(indexNum) && indexNum >= 0 && indexNum < count) {
                    existing.add(indexNum)
                }
            }
        }
        return existing
    }

    /** Persisted cancellation wins across invocations and instances. */
    private async isCancelled(controller: AbortController, jobId: string): Promise<boolean> {
        if (controller.signal.aborted) return true
        const job = await prisma.embeddingJob.findUnique({
            where: { id: jobId },
            select: { status: true },
        })
        return !job || job.status === JobStatus.CANCELLED
    }
}

export async function drainEmbeddingJobs(options: EmbeddingDrainOptions = {}) {
    return embeddingJobQueue.drain(options)
}

export const embeddingJobQueue = new EmbeddingJobQueue()

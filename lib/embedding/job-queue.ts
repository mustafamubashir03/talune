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

const POLL_INTERVAL_MS = 1000
const FETCH_IDS_PER_REQUEST = 100
const DEFAULT_BACKOFF_MS = 30_000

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
    private workerStarted = false
    private stopped = false
    private running = new Set<string>()
    private abortControllers = new Map<string, AbortController>()
    /** Cancellation is remembered so a claimed-but-not-yet-started job cannot run. */
    private cancelledSources = new Set<string>()
    private pollTimer: ReturnType<typeof setInterval> | null = null
    private wakeTimer: ReturnType<typeof setTimeout> | null = null

    ensureStarted() {
        if (this.workerStarted) return
        this.workerStarted = true
        this.stopped = false

        // Jobs left RUNNING after a crash/restart are safe to resume: each run
        // skips vectors that already exist in Pinecone.
        void prisma.embeddingJob.updateMany({
            where: { status: JobStatus.RUNNING },
            data: { status: JobStatus.PENDING },
        })

        void this.processLoop()
        this.pollTimer = setInterval(() => void this.processTick(), POLL_INTERVAL_MS)
        // Refine interval if the host supports it.
        if (this.pollTimer?.unref) this.pollTimer.unref()
    }

    stop() {
        this.stopped = true
        if (this.pollTimer) {
            clearInterval(this.pollTimer)
            this.pollTimer = null
        }
        if (this.wakeTimer) {
            clearTimeout(this.wakeTimer)
            this.wakeTimer = null
        }
    }

    private async processTick() {
        if (this.stopped) return
        if (this.running.size >= Math.max(1, embeddingConfig().maxConcurrency)) return
        const job = await this.nextJob()
        if (job) void this.runJob(job)
    }

    private async processLoop() {
        while (!this.stopped) {
            await this.processTick()
            if (this.stopped) break
            await this.sleep(POLL_INTERVAL_MS)
        }
    }

    /** Pick the oldest due job that isn't already being processed. */
    private async nextJob(): Promise<JobRow | null> {
        const now = new Date()
        const rows = await prisma.embeddingJob.findMany({
            where: {
                OR: [
                    { status: JobStatus.PENDING },
                    { status: JobStatus.RATE_LIMITED, retryAfter: { lte: now } },
                ],
            },
            orderBy: { createdAt: "asc" },
            take: 10,
        })
        const candidate = rows.find((row) => !this.running.has(row.sourceId))
        if (!candidate || this.cancelledSources.has(candidate.sourceId)) return null

        this.running.add(candidate.sourceId)
        await prisma.embeddingJob.update({
            where: { id: candidate.id },
            data: { status: JobStatus.RUNNING, startedAt: now },
        })
        return { ...candidate, status: JobStatus.RUNNING, startedAt: now }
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
        this.ensureStarted()
        const { workspaceId, sourceId, force = false } = input
        this.cancelledSources.delete(sourceId)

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

        return this.toJobInfo(job)
    }

    /**
     * Cancel an in-flight or queued job. Persists the cancellation immediately
     * so polling clients see it even if the worker is between provider calls.
     * Partial vectors are kept; retrying resumes from the next missing chunk.
     */
    async cancel(sourceId: string): Promise<boolean> {
        this.cancelledSources.add(sourceId)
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
    private async runJob(job: JobRow) {
        const controller = new AbortController()
        this.abortControllers.set(job.sourceId, controller)

        try {
            if (isCancelled(controller, this.cancelledSources, job.sourceId)) {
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
                    if (isCancelled(controller, this.cancelledSources, job.sourceId)) {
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

            if (isCancelled(controller, this.cancelledSources, job.sourceId)) {
                throw new AbortEmbeddingError()
            }

            await prisma.embeddingJob.update({
                where: { id: job.id },
                data: {
                    status: JobStatus.COMPLETED,
                    completedChunks: chunks.length,
                    completedAt: new Date(),
                },
            })
            await prisma.source.update({
                where: { id: source.id },
                data: { status: SourceStatus.READY, errorMessage: null },
            })
        } catch (error) {
            const aborted =
                error instanceof AbortEmbeddingError ||
                controller.signal.aborted ||
                this.cancelledSources.has(job.sourceId)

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
                return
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
                return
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

    private sleep(ms: number): Promise<void> {
        return new Promise((resolve) => {
            this.wakeTimer = setTimeout(() => {
                this.wakeTimer = null
                resolve()
            }, ms)
        })
    }
}

function isCancelled(
    controller: AbortController,
    cancelledSources: Set<string>,
    sourceId: string
): boolean {
    return controller.signal.aborted || cancelledSources.has(sourceId)
}

export const embeddingJobQueue = new EmbeddingJobQueue()

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { SourceKind } from "@/generated/prisma/enums"
import { AbortEmbeddingError } from "@/lib/embedding/service"
import { EmbeddingJobQueue } from "@/lib/embedding/job-queue"

const mocks = vi.hoisted(() => ({
  embeddingJob: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
  },
  source: {
    findUnique: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  sourceTranscript: { findUnique: vi.fn() },
  splitTextIntoChunks: vi.fn(),
  splitPdfPagesIntoChunks: vi.fn(),
  splitWebsiteSectionsIntoChunks: vi.fn(),
  upsertDocumentsWithRetry: vi.fn(),
  deleteSourceVectors: vi.fn(),
  readPdfPagesFromSource: vi.fn(),
  readWebsiteMetadata: vi.fn(),
  chunkTranscriptSegments: vi.fn(),
  embedBatch: vi.fn(),
  documentsFetch: vi.fn(),
  pineconeIndex: vi.fn(),
  Pinecone: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    embeddingJob: mocks.embeddingJob,
    source: mocks.source,
    sourceTranscript: mocks.sourceTranscript,
  },
}))

vi.mock("@/lib/ai/vector-store", () => ({
  splitTextIntoChunks: mocks.splitTextIntoChunks,
  splitPdfPagesIntoChunks: mocks.splitPdfPagesIntoChunks,
  splitWebsiteSectionsIntoChunks: mocks.splitWebsiteSectionsIntoChunks,
  upsertDocumentsWithRetry: mocks.upsertDocumentsWithRetry,
  deleteSourceVectors: mocks.deleteSourceVectors,
}))

vi.mock("@/lib/sources/pdf-metadata", () => ({
  readPdfPagesFromSource: mocks.readPdfPagesFromSource,
}))

vi.mock("@/lib/sources/shared", () => ({
  readWebsiteMetadata: mocks.readWebsiteMetadata,
}))

vi.mock("@/lib/sources/youtube/chunking", () => ({
  chunkTranscriptSegments: mocks.chunkTranscriptSegments,
}))

vi.mock("@pinecone-database/pinecone", () => ({ Pinecone: mocks.Pinecone }))

vi.mock("@/lib/embedding/config", () => ({
  embeddingConfig: () => ({
    provider: "voyage",
    model: "voyage-4-large",
    dimensions: 1024,
    basePath: "https://example.invalid/v1",
    apiKey: "test-key-not-a-secret",
    rpm: 3,
    tpm: 10_000,
    maxInputsPerRequest: 2,
    maxTokensPerRequest: 10_000,
    maxConcurrency: 1,
    maxRetries: 0,
    baseBackoffMs: 1,
    maxBackoffMs: 1,
    maxTextChars: 2_000_000,
    charsPerToken: 4,
  }),
}))

vi.mock("@/lib/embedding/service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/embedding/service")>()
  return {
    ...actual,
    EmbeddingService: { shared: () => ({ embedBatch: mocks.embedBatch }) },
  }
})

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

type SourceRow = {
  id: string
  workspaceId: string
  title: string
  extractedText: string
  kind: SourceKind
  metadata: unknown
  originalUrl: string | null
}

function makeJob(overrides: Partial<JobRow> = {}): JobRow {
  return {
    id: "job-1",
    workspaceId: "ws-1",
    sourceId: "src-1",
    provider: "voyage",
    model: "voyage-4-large",
    status: "RUNNING",
    totalChunks: 0,
    completedChunks: 0,
    failedChunks: 0,
    errorMessage: null,
    retryAfter: null,
    createdAt: new Date(0),
    startedAt: new Date(0),
    completedAt: null,
    ...overrides,
  }
}

function makeSource(overrides: Partial<SourceRow> = {}): SourceRow {
  return {
    id: "src-1",
    workspaceId: "ws-1",
    title: "Guide",
    extractedText: "body",
    kind: SourceKind.TEXT,
    metadata: null,
    originalUrl: null,
    ...overrides,
  }
}

type RunnableQueue = { runJob(job: JobRow): Promise<void> }

function runJob(queue: EmbeddingJobQueue, job: JobRow) {
  return (queue as unknown as RunnableQueue).runJob(job)
}

function progressUpdates(): number[] {
  return mocks.embeddingJob.update.mock.calls
    .map(([args]) => (args as { data: { completedChunks?: number } }).data.completedChunks)
    .filter((value): value is number => typeof value === "number")
}

function upsertedIds(): string[][] {
  return mocks.upsertDocumentsWithRetry.mock.calls.map(([, documents]) =>
    (documents as { _id: string }[]).map((document) => document._id)
  )
}

function upsertedDocument(index = 0) {
  const documents = mocks.upsertDocumentsWithRetry.mock.calls[index]?.[1] as
    | Record<string, unknown>[]
    | undefined
  return documents?.[0] ?? {}
}

const originalIndex = process.env.PINECONE_INDEX
const originalKey = process.env.PINECONE_API_KEY

describe("EmbeddingJobQueue worker", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.PINECONE_INDEX = "test-index"
    process.env.PINECONE_API_KEY = "test-key-not-a-secret"

    mocks.Pinecone.mockImplementation(function () {
      return {
        index: mocks.pineconeIndex.mockImplementation(() => ({
          documents: {
            fetch: mocks.documentsFetch,
            upsert: vi.fn(),
          },
        })),
      }
    })
    mocks.documentsFetch.mockResolvedValue({ documents: {} })
    mocks.upsertDocumentsWithRetry.mockResolvedValue(undefined)
    mocks.embedBatch.mockImplementation(async (texts: string[]) => ({
      embeddings: texts.map(() => [0.1]),
    }))
    mocks.readPdfPagesFromSource.mockReturnValue(null)
    mocks.readWebsiteMetadata.mockReturnValue(null)
    mocks.splitTextIntoChunks.mockResolvedValue(
      Array.from({ length: 5 }, (_, chunkIndex) => ({
        chunkIndex,
        text: `chunk-${chunkIndex}`,
      }))
    )
    mocks.splitWebsiteSectionsIntoChunks.mockResolvedValue([])
    mocks.embeddingJob.findMany.mockResolvedValue([])
    mocks.embeddingJob.findUnique.mockResolvedValue({ id: "job-1", status: "RUNNING" })
    mocks.embeddingJob.update.mockResolvedValue({})
    mocks.embeddingJob.updateMany.mockResolvedValue({ count: 1 })
    mocks.source.findUnique.mockImplementation(() => Promise.resolve(makeSource()))
    mocks.source.update.mockResolvedValue({})
    mocks.source.updateMany.mockResolvedValue({ count: 1 })
  })

  afterEach(() => {
    if (originalIndex === undefined) delete process.env.PINECONE_INDEX
    else process.env.PINECONE_INDEX = originalIndex
    if (originalKey === undefined) delete process.env.PINECONE_API_KEY
    else process.env.PINECONE_API_KEY = originalKey
  })

  it("embeds in bounded batches, upserts with stable IDs and advances progress to 100%", async () => {
    const queue = new EmbeddingJobQueue()

    await runJob(queue, makeJob())

    expect(mocks.embedBatch.mock.calls.map(([texts]) => texts.length)).toEqual([2, 2, 1])
    expect(upsertedIds()).toEqual([
      ["src-1_0", "src-1_1"],
      ["src-1_2", "src-1_3"],
      ["src-1_4"],
    ])
    expect(progressUpdates()).toEqual([0, 2, 4, 5, 5])
    expect(mocks.embeddingJob.update).toHaveBeenCalledWith({
      where: { id: "job-1" },
      data: expect.objectContaining({ status: "COMPLETED", completedChunks: 5 }),
    })
    expect(mocks.source.update).toHaveBeenCalledWith({
      where: { id: "src-1" },
      data: { status: "PROCESSING", errorMessage: null },
    })
    expect(mocks.source.update).toHaveBeenCalledWith({
      where: { id: "src-1" },
      data: { status: "READY", errorMessage: null },
    })
  })

  it("resumes from existing vectors without renumbering IDs", async () => {
    mocks.documentsFetch.mockResolvedValue({
      documents: {
        "src-1_1": {},
        "src-1_3": {},
        "other-source_9": {},
      },
    })
    mocks.splitTextIntoChunks.mockResolvedValue(
      Array.from({ length: 4 }, (_, chunkIndex) => ({
        chunkIndex,
        text: `chunk-${chunkIndex}`,
      }))
    )
    const queue = new EmbeddingJobQueue()

    await runJob(queue, makeJob())

    expect(mocks.embedBatch.mock.calls.map(([texts]) => texts)).toEqual([
      ["chunk-0", "chunk-2"],
    ])
    expect(upsertedIds()).toEqual([["src-1_0", "src-1_2"]])
    expect(progressUpdates()).toEqual([2, 4, 4])
  })

  it("propagates website section and page provenance into vectors", async () => {
    const websiteMetadata = {
      schemaVersion: 1 as const,
      kind: "website" as const,
      finalUrl: "https://example.com/guide",
      pageTitle: "Guide",
      strategy: "direct-html" as const,
      headings: ["Section"],
      links: [],
      diagnostics: [],
    }
    mocks.readWebsiteMetadata.mockReturnValue(websiteMetadata)
    mocks.splitWebsiteSectionsIntoChunks.mockImplementation(
      async (_text: string, baseMetadata: Record<string, unknown>) => [
        {
          chunkIndex: 0,
          text: "# Section\nBody",
          metadata: {
            ...baseMetadata,
            sectionTitle: "Section",
            sectionAnchor: "section",
            headingPath: ["Section"],
          },
        },
      ]
    )
    mocks.source.findUnique.mockImplementation(() =>
      Promise.resolve(makeSource({ kind: SourceKind.WEBSITE, originalUrl: websiteMetadata.finalUrl }))
    )
    const queue = new EmbeddingJobQueue()

    await runJob(queue, makeJob())

    expect(mocks.splitWebsiteSectionsIntoChunks).toHaveBeenCalledWith(
      "body",
      expect.objectContaining({
        kind: "WEBSITE",
        url: websiteMetadata.finalUrl,
        pageTitle: "Guide",
        extractionStrategy: "direct-html",
      })
    )
    expect(upsertedDocument()).toMatchObject({
      _id: "src-1_0",
      chunkText: "# Section\nBody",
      sectionTitle: "Section",
      sectionAnchor: "section",
      url: websiteMetadata.finalUrl,
    })

    mocks.readPdfPagesFromSource.mockReturnValue([{ pageNumber: 3, text: "page body" }])
    mocks.splitPdfPagesIntoChunks.mockResolvedValue([
      { chunkIndex: 0, text: "page body", pageNumber: 3 },
    ])
    mocks.upsertDocumentsWithRetry.mockClear()

    await runJob(queue, makeJob())

    expect(upsertedDocument()).toMatchObject({
      pageNumber: 3,
      url: websiteMetadata.finalUrl,
    })
  })

  it("indexes long pages without a pre-chunk character rejection", async () => {
    const longText = "Long readable section.\n".repeat(25_000)
    mocks.source.findUnique.mockImplementation(() =>
      Promise.resolve(makeSource({ extractedText: longText }))
    )
    const queue = new EmbeddingJobQueue()

    await runJob(queue, makeJob())

    expect(mocks.splitTextIntoChunks).toHaveBeenCalledWith(longText)
    expect(mocks.embeddingJob.update).toHaveBeenCalledWith({
      where: { id: "job-1" },
      data: expect.objectContaining({ status: "COMPLETED", completedChunks: 5 }),
    })
  })

  it("cancels an in-flight job, aborts the provider call and keeps partial vectors", async () => {
    let rejectEmbed: ((error: unknown) => void) | undefined
    mocks.embedBatch.mockImplementation(
      () => new Promise((_resolve, reject) => { rejectEmbed = reject })
    )
    mocks.splitTextIntoChunks.mockResolvedValue([{ chunkIndex: 0, text: "chunk-0" }])
    const queue = new EmbeddingJobQueue()

    const running = runJob(queue, makeJob())
    await vi.waitFor(() => expect(mocks.embedBatch).toHaveBeenCalledTimes(1))

    const signal = mocks.embedBatch.mock.calls[0]?.[2] as AbortSignal
    expect(signal.aborted).toBe(false)
    mocks.embeddingJob.findUnique.mockResolvedValue({ id: "job-1", status: "RUNNING" })

    await expect(queue.cancel("src-1")).resolves.toBe(true)
    expect(signal.aborted).toBe(true)
    expect(mocks.embeddingJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "CANCELLED" }),
      })
    )
    expect(mocks.source.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "QUEUED",
          errorMessage: expect.stringContaining("Retry"),
        }),
      })
    )

    rejectEmbed?.(new AbortEmbeddingError())
    await running

    expect(mocks.upsertDocumentsWithRetry).not.toHaveBeenCalled()
    expect(mocks.embeddingJob.update).toHaveBeenCalledWith({
      where: { id: "job-1" },
      data: expect.objectContaining({ status: "CANCELLED" }),
    })
    expect(mocks.source.update).toHaveBeenCalledWith({
      where: { id: "src-1" },
      data: expect.objectContaining({
        status: "QUEUED",
        errorMessage: expect.stringContaining("Retry"),
      }),
    })
  })

  it("does not change the source when the job is already terminal", async () => {
    mocks.embeddingJob.findUnique.mockResolvedValue({ id: "job-1", status: "COMPLETED" })
    const queue = new EmbeddingJobQueue()

    await expect(queue.cancel("src-1")).resolves.toBe(false)

    expect(mocks.embeddingJob.updateMany).not.toHaveBeenCalled()
    expect(mocks.source.updateMany).not.toHaveBeenCalled()
  })

  it("replaces an existing job when force reindexing a source", async () => {
    const existing = makeJob({ status: "COMPLETED", completedChunks: 245, totalChunks: 245 })
    const replacement = makeJob({ id: "job-2", status: "PENDING" })
    mocks.embeddingJob.findUnique.mockResolvedValue(existing)
    mocks.embeddingJob.delete.mockResolvedValue(existing)
    mocks.embeddingJob.create.mockResolvedValue(replacement)
    const queue = new EmbeddingJobQueue()

    try {
      const job = await queue.enqueue({
        workspaceId: "ws-1",
        sourceId: "src-1",
        force: true,
      })

      expect(mocks.embeddingJob.findUnique).toHaveBeenCalledWith({
        where: { sourceId: "src-1" },
      })
      expect(mocks.deleteSourceVectors).toHaveBeenCalledWith("ws-1", "src-1")
      expect(mocks.embeddingJob.delete).toHaveBeenCalledWith({
        where: { id: "job-1" },
      })
      expect(mocks.embeddingJob.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ sourceId: "src-1", status: "PENDING" }),
        })
      )
      expect(mocks.source.update).toHaveBeenCalledWith({
        where: { id: "src-1" },
        data: { status: "QUEUED", errorMessage: null },
      })
      expect(job.id).toBe("job-2")
    } finally {
      queue.stop()
    }
  })

  it("drains at most one due job per invocation with an atomic claim", async () => {
    mocks.embeddingJob.findMany.mockResolvedValue([
      makeJob({ status: "PENDING", startedAt: null }),
      makeJob({ id: "job-2", sourceId: "src-2", status: "PENDING", startedAt: null }),
    ])
    mocks.embeddingJob.updateMany.mockResolvedValue({ count: 1 })
    const queue = new EmbeddingJobQueue()

    const result = await queue.drain({ maxJobs: 1 })

    expect(result).toEqual({ claimed: 1, completed: 1, failed: 0, rateLimited: 0, cancelled: 0 })
    expect(mocks.embeddingJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "job-1", status: "PENDING" }),
        data: expect.objectContaining({ status: "RUNNING" }),
      })
    )
    expect(mocks.embedBatch).toHaveBeenCalledTimes(3)
  })

  it("allows the daily reconciliation to process several jobs sequentially", async () => {
    const queue = new EmbeddingJobQueue()
    const internal = queue as unknown as {
      claimNextJob(): Promise<JobRow | null>
      runJob(job: JobRow): Promise<string>
    }
    const claim = vi
      .spyOn(internal, "claimNextJob")
      .mockResolvedValueOnce(makeJob({ status: "PENDING", startedAt: null }))
      .mockResolvedValueOnce(
        makeJob({ id: "job-2", sourceId: "src-2", status: "PENDING", startedAt: null })
      )
      .mockResolvedValue(null)
    const run = vi.spyOn(internal, "runJob").mockResolvedValue("COMPLETED")

    const result = await queue.drain({ maxJobs: 2 })

    expect(claim).toHaveBeenCalledTimes(2)
    expect(run).toHaveBeenCalledTimes(2)
    expect(result).toEqual({
      claimed: 2,
      completed: 2,
      failed: 0,
      rateLimited: 0,
      cancelled: 0,
    })
  })

  it("reclaims stale RUNNING leases before scanning for work", async () => {
    mocks.embeddingJob.findMany.mockResolvedValue([])
    const queue = new EmbeddingJobQueue()

    await queue.drain()

    expect(mocks.embeddingJob.updateMany).toHaveBeenCalledWith({
      where: { status: "RUNNING", startedAt: { lte: expect.any(Date) } },
      data: { status: "PENDING" },
    })
  })

  it("skips a candidate already claimed by another invocation", async () => {
    mocks.embeddingJob.findMany.mockResolvedValue([
      makeJob({ status: "PENDING", startedAt: null }),
      makeJob({ id: "job-2", sourceId: "src-2", status: "PENDING", startedAt: null }),
    ])
    mocks.embeddingJob.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValue({ count: 1 })
    const queue = new EmbeddingJobQueue()

    const result = await queue.drain({ maxJobs: 1 })

    expect(result.claimed).toBe(1)
    expect(mocks.embeddingJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "job-2", status: "PENDING" }),
      })
    )
  })
})

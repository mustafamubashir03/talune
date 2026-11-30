import { Document } from "@langchain/core/documents";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters"
import { Errors, Pinecone } from "@pinecone-database/pinecone"

import { headingAnchor } from "@/lib/sources/extract/html"

import { EmbeddingService } from "../embedding/service"


const CHUNK_SIZE = 1000;
const CHUNK_OVERLAP = 150;
const TOP_K = 4;
const EMBEDDING_BATCH_SIZE = 96;

export type SourceDocument = {
    _id: string;
    text: number[];
    workspaceId: string;
    sourceId: string;
    sourceTitle: string;
    chunkIndex: number;
    chunkText: string;
}

export type RetrievedChunk = {
    id: string;
    score: number;
    text: string;
    sourceId: string;
    sourceTitle: string;
    chunkIndex: number;
    /** Video/transcript timing (YouTube sources). */
    startSeconds?: number;
    endSeconds?: number;
    videoId?: string;
    url?: string;
    kind?: string;
    /** 1-based PDF page a chunk came from. */
    pageNumber?: number;
    /** Website provenance carried from extraction through chunk metadata. */
    pageTitle?: string;
    sectionTitle?: string;
    sectionAnchor?: string;
    headingPath?: string[];
    extractionStrategy?: string;
}

let pineconeClient: Pinecone | null = null;


export function workspaceNamespace(workspaceId: string) {
    return `workspace_${workspaceId}`
}

function getPineconeClient() {
    if (!pineconeClient) {
        const apiKey = process.env.PINECONE_API_KEY?.trim()
        if (!apiKey) {
            throw new Error("PINECONE_API_KEY is not configured")
        }
        pineconeClient = new Pinecone({ apiKey })
    }
    return pineconeClient
}

function getWorkspaceIndex(workspaceId: string) {
    const indexName = process.env.PINECONE_INDEX?.trim()
    if (!indexName) {
        throw new Error("PINECONE_INDEX is not configured")
    }

    return getPineconeClient().index({
        name: indexName,
        namespace: workspaceNamespace(workspaceId)
    })
}

/**
 * Split extracted text into chunks using the same splitter configuration the
 * index has always used. Exported so the job queue and other callers can
 * build chunks without re-deriving the chunk boundaries.
 */
export async function splitTextIntoChunks(text: string): Promise<{ chunkIndex: number; text: string }[]> {
    const docs = [new Document({
        pageContent: text,
        metadata: {}
    })]
    const splitter = new RecursiveCharacterTextSplitter({
        chunkSize: CHUNK_SIZE,
        chunkOverlap: CHUNK_OVERLAP
    })
    const split = await splitter.splitDocuments(docs)
    return split.map((chunk, index) => ({
        chunkIndex: index,
        text: chunk.pageContent
    }))
}

/**
 * Split page-scoped PDF text into chunks. LangChain splits each page as its
 * own document, so overlap never crosses a page boundary and the page number
 * travels with every chunk. No provider calls are made here.
 */
export async function splitPdfPagesIntoChunks(
    pages: { pageNumber: number; text: string }[]
): Promise<{ chunkIndex: number; text: string; pageNumber: number }[]> {
    const docs = pages
        .filter((page) => page.text.trim())
        .map((page) => new Document({
            pageContent: page.text,
            metadata: { pageNumber: page.pageNumber }
        }))
    if (docs.length === 0) return []

    const splitter = new RecursiveCharacterTextSplitter({
        chunkSize: CHUNK_SIZE,
        chunkOverlap: CHUNK_OVERLAP
    })
    const split = await splitter.splitDocuments(docs)
    return split.map((chunk, index) => ({
        chunkIndex: index,
        text: chunk.pageContent,
        pageNumber: Number(chunk.metadata.pageNumber)
    }))
}

export type WebsiteChunk = {
    chunkIndex: number;
    text: string;
    metadata: {
        sectionTitle: string | null;
        sectionAnchor: string;
        headingPath: string[];
        /** Caller-supplied provenance (url, pageTitle, strategy, ...). */
        [key: string]: unknown;
    };
}

type TextSection = {
    headingPath: string[];
    lines: string[];
}

/**
 * Split website text at heading/section boundaries before applying the normal
 * recursive splitter. Sections never bleed into one another, chunk order is
 * deterministic, and anchors are stable even when headings repeat.
 */
export async function splitWebsiteSectionsIntoChunks(
    text: string,
    baseMetadata: Record<string, unknown> = {}
): Promise<WebsiteChunk[]> {
    const sections: TextSection[] = []
    let current: TextSection = { headingPath: [], lines: [] }

    const flush = () => {
        if (current.lines.join("\n").trim()) {
            sections.push({
                headingPath: [...current.headingPath],
                lines: [...current.lines],
            })
        }
        // Keep the heading path so a child heading following a section break
        // still knows its parent. A shallower heading truncates it below.
        current = { headingPath: current.headingPath, lines: [] }
    }

    for (const line of text.split("\n")) {
        const heading = /^(#{1,6})\s+(.+)$/.exec(line.trim())
        if (!heading) {
            current.lines.push(line)
            continue
        }

        flush()
        const level = heading[1]!.length
        const title = heading[2]!.trim()
        current.headingPath = [
            ...current.headingPath.slice(0, Math.max(0, level - 1)),
            title,
        ]
    }
    flush()

    if (sections.length === 0) return []

    const splitter = new RecursiveCharacterTextSplitter({
        chunkSize: CHUNK_SIZE,
        chunkOverlap: CHUNK_OVERLAP
    })
    const seenAnchors = new Map<string, number>()
    const chunks: WebsiteChunk[] = []

    for (const section of sections) {
        const sourceText = section.lines.join("\n").trim()
        const docs = await splitter.splitDocuments([
            new Document({ pageContent: sourceText, metadata: {} })
        ])
        if (docs.length === 0) continue

        const title = section.headingPath.at(-1) ?? null
        const anchorBase = headingAnchor(section.headingPath)
        const seen = seenAnchors.get(anchorBase) ?? 0
        seenAnchors.set(anchorBase, seen + 1)
        const sectionAnchor = seen === 0 ? anchorBase : `${anchorBase}-${seen + 1}`
        const pathLabel = section.headingPath.slice(-3).join(" > ").slice(0, 160)
        const prefix = pathLabel ? `# ${pathLabel}\n\n` : ""

        for (const doc of docs) {
            chunks.push({
                chunkIndex: chunks.length,
                text: `${prefix}${doc.pageContent}`,
                metadata: {
                    ...baseMetadata,
                    sectionTitle: title,
                    sectionAnchor,
                    headingPath: section.headingPath,
                },
            })
        }
    }

    return chunks
}

type DocumentsUpsertIndex = {
    documents: {
        upsert: (args: { documents: SourceDocument[] }) => Promise<unknown>;
    };
}

function isTransientVectorError(error: unknown) {
    if (!error || typeof error !== "object") return false
    const candidate = error as { status?: unknown; code?: unknown; name?: string; message?: string }
    const status = candidate.status ?? candidate.code
    if (typeof status === "number" && [408, 429, 500, 502, 503, 504].includes(status)) {
        return true
    }
    const text = `${candidate.name ?? ""} ${candidate.message ?? ""}`.toLowerCase()
    return /rate.?limit|timeout|timed out|temporar|unavailable|internal server|socket|network|fetch failed/.test(text)
}

/** Idempotent vector IDs make upserts safe to retry with bounded backoff. */
export async function upsertDocumentsWithRetry(
    index: DocumentsUpsertIndex,
    documents: SourceDocument[],
    maxAttempts = 3
) {
    let lastError: unknown
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
            await index.documents.upsert({ documents })
            return
        } catch (error) {
            lastError = error
            if (!isTransientVectorError(error) || attempt === maxAttempts - 1) throw error
            await new Promise((resolve) => setTimeout(resolve, Math.min(250 * 2 ** attempt, 2_000)))
        }
    }
    throw lastError ?? new Error("Vector upsert failed")
}

export type UpsertChunk = {
    chunkIndex: number;
    text: string;
    metadata?: Record<string, unknown>;
}

export async function upsertSourceChunks(input: {
    workspaceId: string;
    sourceId: string;
    sourceTitle: string;
    extractedText: string;
    /** Pre-split chunks (e.g. timestamp-preserving video chunks). Overrides splitter. */
    preChunked?: { text: string; metadata?: Record<string, unknown> }[];
    /** Extra metadata attached to every chunk. */
    extraMetadata?: Record<string, unknown>;
    /** When true, chunks that already have vectors in Pinecone are skipped
     * (resumable indexing / re-indexing without re-embedding completed work). */
    skipExisting?: boolean;
    /** Abort signal for cancellation. */
    signal?: AbortSignal;
    /** Optional progress callback invoked after every persisted batch. */
    onProgress?: (progress: { completedChunks: number; totalChunks: number }) => void;
}) {
    type WorkingChunk = { pageContent: string; metadata: Record<string, unknown> };
    let chunks: WorkingChunk[];

    const extraMetadata = input.extraMetadata ?? {}

    if (input.preChunked && input.preChunked.length > 0) {
        chunks = input.preChunked.map((chunk) => ({
            pageContent: chunk.text,
            metadata: { ...extraMetadata, ...(chunk.metadata ?? {}) }
        }))
    } else {
        const docs = [new Document({
            pageContent: input.extractedText,
            metadata: {
                workspaceId: input.workspaceId,
                sourceId: input.sourceId,
                sourceTitle: input.sourceTitle,
                ...extraMetadata
            }
        })]
        const splitter = new RecursiveCharacterTextSplitter({
            chunkSize: CHUNK_SIZE,
            chunkOverlap: CHUNK_OVERLAP
        })
        const split = await splitter.splitDocuments(docs)
        chunks = split.map((c) => ({ pageContent: c.pageContent, metadata: { ...extraMetadata } }))
    }

    if (chunks.length === 0) {
        throw new Error("No chunks produced from source")
    }

    const service = EmbeddingService.shared()
    const index = getWorkspaceIndex(input.workspaceId)

    // Resume support: skip chunks whose vectors already exist in Pinecone.
    let pending = chunks.map((chunk, index) => ({ chunkIndex: index, ...chunk }))
    if (input.skipExisting) {
        const existing = await fetchExistingChunkIndexes(index, input.sourceId, chunks.length)
        pending = pending.filter((chunk) => !existing.has(chunk.chunkIndex))
    }

    let completed = chunks.length - pending.length
    input.onProgress?.({ completedChunks: completed, totalChunks: chunks.length })

    for (let start = 0; start < pending.length; start += EMBEDDING_BATCH_SIZE) {
        if (input.signal?.aborted) throw new Error("Aborted")

        const batch = pending.slice(start, start + EMBEDDING_BATCH_SIZE)
        const result = await service.embedBatch(
            batch.map((chunk) => chunk.pageContent),
            "document",
            input.signal
        )
        const vectors = result.embeddings
        if (vectors.length !== batch.length) {
            throw new Error("Embedding count does not match chunk count")
        }

        await upsertDocumentsWithRetry(index, batch.map((chunk, offset) => {
            return {
                _id: `${input.sourceId}_${chunk.chunkIndex}`,
                text: vectors[offset]!,
                workspaceId: input.workspaceId,
                sourceId: input.sourceId,
                sourceTitle: input.sourceTitle,
                chunkIndex: chunk.chunkIndex,
                chunkText: chunk.pageContent,
                ...(chunk.metadata ?? {}),
            } as unknown as SourceDocument
        }))

        completed += batch.length
        input.onProgress?.({ completedChunks: completed, totalChunks: chunks.length })
    }

    return { totalChunks: chunks.length, completedChunks: chunks.length }
}

type PineconeIndex = ReturnType<Pinecone["index"]>

/** Fetch the chunk indexes already persisted for a source, for resume support. */
async function fetchExistingChunkIndexes(
    index: PineconeIndex,
    sourceId: string,
    count: number
): Promise<Set<number>> {
    const existing = new Set<number>()
    const fetchIds = 100
    for (let start = 0; start < count; start += fetchIds) {
        const ids = []
        for (let i = start; i < Math.min(count, start + fetchIds); i++) {
            ids.push(`${sourceId}_${i}`)
        }
        const fetched = await index.documents.fetch({ ids })
        const records = (fetched as { documents?: Record<string, unknown> }).documents ?? {}
        for (const id of Object.keys(records)) {
            const suffix = id.split("_").pop()
            const indexNum = Number(suffix)
            if (!Number.isNaN(indexNum)) existing.add(indexNum)
        }
    }
    return existing
}

function isMissingNamespaceError(error: unknown) {
    return (
        error instanceof Errors.PineconeNotFoundError ||
        error instanceof Errors.PineconeFailedPreconditionError
    )
}

async function deleteDocuments(
    workspaceId: string,
    payload: Parameters<ReturnType<typeof getWorkspaceIndex>["documents"]["delete"]>[0]
) {
    const index = getWorkspaceIndex(workspaceId)
    try {
        await index.documents.delete(payload)
    } catch (error) {
        // A namespace that has never been written to has nothing to delete.
        if (!isMissingNamespaceError(error)) throw error
    }
}

export async function deleteSourceVectors(workspaceId: string, sourceId: string) {
    await deleteDocuments(workspaceId, {
        filter: { sourceId: { $eq: sourceId } }
    })
}


export async function deleteWorkspaceVectors(workspaceId: string) {
    await deleteDocuments(workspaceId, { deleteAll: true })
}


export async function retrieveChunks(input: {
    workspaceId: string;
    sourceIds: string[];
    question: string;
}): Promise<RetrievedChunk[]> {
    if (input.sourceIds.length === 0 || !input.question.trim()) {
        return []
    }

    const service = EmbeddingService.shared()
    const queryVector = (await service.embedBatch([input.question.trim()], "query")).embeddings[0]
    const index = getWorkspaceIndex(input.workspaceId)

    const response = await index.documents.search({
        scoreBy: [{ type: "dense_vector", field: "text", values: queryVector }],
        topK: TOP_K,
        includeFields: [
            "workspaceId",
            "sourceId",
            "sourceTitle",
            "chunkIndex",
            "chunkText",
            "pageNumber",
            "kind",
            "startSeconds",
            "endSeconds",
            "videoId",
            "url",
            "pageTitle",
            "sectionTitle",
            "sectionAnchor",
            "headingPath",
            "extractionStrategy",
        ],
        filter: {
            workspaceId: { $eq: input.workspaceId },
            sourceId: { $in: input.sourceIds },
        }
    })

    return (response.matches ?? [])
        .filter((match) => typeof match.chunkText === "string")
        .map((match) => ({
            id: match._id,
            score: match._score ?? 0,
            text: String(match.chunkText),
            sourceId: String(match.sourceId ?? ""),
            sourceTitle: String(match.sourceTitle ?? ""),
            chunkIndex: Number(match.chunkIndex ?? 0),
            ...(optionalNumber(match.pageNumber) !== undefined
                ? { pageNumber: optionalNumber(match.pageNumber) }
                : {}),
            ...(optionalNumber(match.startSeconds) !== undefined
                ? { startSeconds: optionalNumber(match.startSeconds) }
                : {}),
            ...(optionalNumber(match.endSeconds) !== undefined
                ? { endSeconds: optionalNumber(match.endSeconds) }
                : {}),
            ...(match.kind ? { kind: String(match.kind) } : {}),
            ...(match.videoId ? { videoId: String(match.videoId) } : {}),
            ...(match.url ? { url: String(match.url) } : {}),
            ...(match.pageTitle ? { pageTitle: String(match.pageTitle) } : {}),
            ...(match.sectionTitle ? { sectionTitle: String(match.sectionTitle) } : {}),
            ...(match.sectionAnchor ? { sectionAnchor: String(match.sectionAnchor) } : {}),
            ...(Array.isArray(match.headingPath)
                ? { headingPath: match.headingPath.map((part) => String(part)) }
                : {}),
            ...(match.extractionStrategy
                ? { extractionStrategy: String(match.extractionStrategy) }
                : {}),
        }))
}

function optionalNumber(value: unknown): number | undefined {
    if (typeof value === "number" && Number.isFinite(value)) return value
    if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
        return Number(value)
    }
    return undefined
}

import { prisma } from "../prisma"
import { embeddingJobQueue } from "../embedding/job-queue"

/**
 * Queue a source for embedding. Indexing is asynchronous: the source is
 * marked QUEUED immediately and a background worker embeds its chunks in
 * rate-limited batches, persisting each batch to Pinecone as it completes.
 *
 * This replaces the previous synchronous flow, which embedded every chunk in
 * a single blocking request and failed the whole source (and leaked raw
 * provider errors) when the embedding provider rate-limited it.
 */
export async function indexSource(sourceId: string) {
    const source = await prisma.source.findUnique({
        where: { id: sourceId },
        select: {
            id: true,
            workspaceId: true,
            title: true,
            extractedText: true
        }
    })
    if (!source) {
        throw new Error("Source not found")
    }

    const job = await embeddingJobQueue.enqueue({
        workspaceId: source.workspaceId,
        sourceId: source.id,
    })

    return job
}

import { prisma } from "../prisma"
import { embeddingJobQueue } from "../embedding/job-queue"

/**
 * Queue a YouTube source for embedding. Chunks are built from the stored
 * transcript segments (with timestamp metadata) inside the job worker, so the
 * request returns immediately and embedding proceeds in rate-limited batches.
 */
export async function indexYouTubeSource(sourceId: string) {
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

    return embeddingJobQueue.enqueue({
        workspaceId: source.workspaceId,
        sourceId: source.id,
    })
}

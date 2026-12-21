import { drainEmbeddingJobs } from "@/lib/embedding/job-queue"
import {
  releaseExpiredStorageReservations,
  storageUsageReport,
} from "@/lib/storage/budget"
import { cleanupOrphanedObjects } from "@/lib/storage/cleanup"

export const maxDuration = 300

function settled<T>(result: PromiseSettledResult<T>) {
  return result.status === "fulfilled"
    ? { ok: true as const, data: result.value }
    : { ok: false as const }
}

/**
 * Single daily reconciliation invoked by Vercel Schedules on Hobby.
 * New work is drained at enqueue time; this recovers stale/pending jobs and
 * removes abandoned upload objects and orphaned audio.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim()
  const authorization = request.headers.get("authorization")
  if (!secret || authorization !== `Bearer ${secret}`) {
    return Response.json(
      { success: false, error: { code: "unauthorized", message: "Unauthorized" } },
      { status: 401 }
    )
  }

  const [embeddings, storage] = await Promise.allSettled([
    drainEmbeddingJobs({ maxJobs: 8, maxWallMs: 240_000 }),
    (async () => {
      // Cleanup must still run if the budget ledger is unavailable.
      const releasedReservations = await releaseExpiredStorageReservations().catch(
        (error) => {
          console.error(
            "Daily maintenance: releasing expired reservations failed",
            error
          )
          return null
        }
      )
      const cleanup = await cleanupOrphanedObjects()
      return { ...cleanup, releasedReservations }
    })(),
  ])

  if (embeddings.status === "rejected") {
    console.error("Daily maintenance: embedding drain failed", embeddings.reason)
  }
  if (storage.status === "rejected") {
    console.error("Daily maintenance: storage cleanup failed", storage.reason)
  }

  const data = {
    embeddings: settled(embeddings),
    storage: settled(storage),
    usage: await storageUsageReport().catch(() => null),
  }
  const failed = embeddings.status === "rejected" && storage.status === "rejected"

  return failed
    ? Response.json(
        {
          success: false,
          error: { code: "internal_error", message: "Daily maintenance failed." },
        },
        { status: 500 }
      )
    : Response.json({ success: true, data })
}

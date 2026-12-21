import { drainEmbeddingJobs } from "@/lib/embedding/job-queue"

export const maxDuration = 300

/**
 * Bounded embedding drain invoked by Vercel Schedules.
 * No in-process worker is started; durable state lives in `embedding_job`.
 */
export async function GET(request: Request) {
    const secret = process.env.CRON_SECRET?.trim()
    const authorization = request.headers.get("authorization")
    if (!secret || authorization !== `Bearer ${secret}`) {
        return Response.json({ success: false, error: { code: "unauthorized", message: "Unauthorized" } }, { status: 401 })
    }

    const data = await drainEmbeddingJobs()
    return Response.json({ success: true, data })
}

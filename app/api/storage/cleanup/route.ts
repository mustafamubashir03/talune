import { cleanupOrphanedObjects } from "@/lib/storage/cleanup"

export const maxDuration = 300

/**
 * Bounded cleanup of abandoned upload objects and orphaned audio.
 * Invoked by Vercel Schedules; protected by CRON_SECRET.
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

  const data = await cleanupOrphanedObjects()
  return Response.json({ success: true, data })
}

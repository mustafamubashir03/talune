import { storageUsageReport } from "@/lib/storage/budget"

export const maxDuration = 60

/** Operational usage report for the storage budget; protected by CRON_SECRET. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim()
  const authorization = request.headers.get("authorization")
  if (!secret || authorization !== `Bearer ${secret}`) {
    return Response.json(
      { success: false, error: { code: "unauthorized", message: "Unauthorized" } },
      { status: 401 }
    )
  }

  const data = await storageUsageReport()
  return Response.json({ success: true, data })
}

import { z } from "zod"

import { apiError, apiSuccess } from "@/lib/api/responses"
import { MAX_UPLOAD_FILES } from "@/lib/sources/constants"
import { resolveUploadWorkspace } from "@/lib/sources/upload-access"
import {
  uploadIndexForPathname,
  uploadPathnames,
  verifyUploadSessionToken,
} from "@/lib/sources/upload-session"
import { getStorageProvider } from "@/lib/storage"
import { releaseStorageReservation } from "@/lib/storage/budget"

type Context = { params: Promise<{ id: string }> }

const bodySchema = z.object({
  token: z.string().min(1).max(16_384),
  pathnames: z.array(z.string().min(1).max(1024)).max(MAX_UPLOAD_FILES).optional(),
})

/**
 * Best-effort cleanup for cancelled or partially uploaded batches. Only
 * pathnames bound to the signed session can be deleted.
 */
export async function POST(request: Request, context: Context) {
  const { id } = await context.params
  const access = await resolveUploadWorkspace(id)
  if (!access.ok) return access.response

  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return apiError(400, "validation_error", "The upload could not be discarded.")
  }

  let pathnames: string[]
  try {
    const session = verifyUploadSessionToken(parsed.data.token, {
      userId: access.userId,
      workspaceId: access.workspaceId,
    })
    pathnames = parsed.data.pathnames ?? uploadPathnames(session)
    for (const pathname of pathnames) {
      uploadIndexForPathname(pathname, session)
    }
  } catch (error) {
    return apiError(
      400,
      "bad_request",
      error instanceof Error ? error.message : "Invalid upload session."
    )
  }

  const storage = await getStorageProvider()
  let deleted = 0
  for (const pathname of new Set(pathnames)) {
    try {
      await storage.delete({ key: pathname })
      deleted += 1
      await releaseStorageReservation(pathname).catch(() => false)
    } catch {
      // Abandoned objects are removed by scheduled cleanup, which also
      // releases their expired budget reservation.
    }
  }

  return apiSuccess({ deleted })
}

import { z } from "zod"

import { apiError, apiSuccess } from "@/lib/api/responses"
import {
  MAX_UPLOAD_FILES,
  UPLOAD_RESERVATION_TTL_MS,
} from "@/lib/sources/constants"
import { resolveUploadWorkspace } from "@/lib/sources/upload-access"
import {
  createUploadSession,
  uploadPathname,
} from "@/lib/sources/upload-session"
import {
  canonicalMimeForUpload,
  validateUploadDescriptors,
} from "@/lib/sources/upload"
import { getStorageProvider } from "@/lib/storage"
import {
  releaseExpiredStorageReservations,
  reserveStorage,
  StorageBudgetExceededError,
} from "@/lib/storage/budget"

type Context = { params: Promise<{ id: string }> }

const bodySchema = z.object({
  files: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(512),
        size: z.number().int().nonnegative(),
      })
    )
    .min(1)
    .max(MAX_UPLOAD_FILES),
})

function messageOf(error: unknown) {
  return error instanceof Error && error.message
    ? error.message
    : "Those files can’t be uploaded."
}

/**
 * Authorizes a batch and returns a signed session plus short-lived presigned
 * PUT URLs. File bytes go from the browser directly to private object storage.
 */
export async function POST(request: Request, context: Context) {
  const { id } = await context.params
  const access = await resolveUploadWorkspace(id)
  if (!access.ok) return access.response

  let storage
  try {
    storage = await getStorageProvider()
  } catch {
    storage = null
  }
  if (!storage?.presignPut) {
    return apiError(
      503,
      "storage_not_configured",
      "File uploads aren’t configured for this deployment."
    )
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return apiError(
      400,
      "validation_error",
      "Choose files to upload.",
      parsed.error.issues
    )
  }

  try {
    validateUploadDescriptors(parsed.data.files)
  } catch (error) {
    return apiError(400, "bad_request", messageOf(error))
  }

  let session
  try {
    session = createUploadSession({
      userId: access.userId,
      workspaceId: access.workspaceId,
      files: parsed.data.files,
    })
  } catch (error) {
    console.error("Upload session creation failed", error)
    return apiError(
      500,
      "internal_error",
      "File uploads aren’t configured for this deployment."
    )
  }

  const { payload, token } = session
  const files = payload.files.map((file, index) => ({
    ...file,
    pathname: uploadPathname(payload, index, file.name),
    contentType: canonicalMimeForUpload(file.name),
  }))

  const uploadUrls: string[] = []
  try {
    for (const file of files) {
      uploadUrls.push(
        await storage.presignPut({
          key: file.pathname,
          contentType: file.contentType,
          expiresInSeconds: 600,
        })
      )
    }
  } catch (error) {
    console.error("Upload URL signing failed", error)
    return apiError(
      503,
      "storage_not_configured",
      "File uploads aren’t configured for this deployment."
    )
  }

  // Reclaim holds from crashed/abandoned batches before checking the budget.
  await releaseExpiredStorageReservations().catch(() => 0)

  try {
    await reserveStorage(
      files.map((file) => ({
        key: file.pathname,
        bytes: file.size,
        expiresAt: new Date(Date.now() + UPLOAD_RESERVATION_TTL_MS),
      }))
    )
  } catch (error) {
    if (error instanceof StorageBudgetExceededError) {
      return apiError(507, "storage_budget_exceeded", error.message)
    }
    console.error("Upload storage reservation failed", error)
    return apiError(
      500,
      "internal_error",
      "The upload couldn’t be prepared. Please try again."
    )
  }

  return apiSuccess({
    token,
    expiresAt: payload.expiresAt,
    files: files.map((file, index) => ({
      ...file,
      uploadUrl: uploadUrls[index]!,
    })),
  })
}

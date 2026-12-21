import { z } from "zod"

import { apiError } from "@/lib/api/responses"
import { ndjsonResponse } from "@/lib/api/stream"
import {
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_TOTAL_BYTES,
} from "@/lib/sources/constants"
import {
  uploadSourceMetadata,
  verifyUploadedObject,
} from "@/lib/sources/complete-upload"
import { serializeSource } from "@/lib/sources/process-source"
import { resolveUploadWorkspace } from "@/lib/sources/upload-access"
import {
  uploadIndexForPathname,
  uploadPathnames,
  verifyUploadSessionToken,
  type UploadSessionPayload,
} from "@/lib/sources/upload-session"
import type { UploadStreamEvent } from "@/modules/sources/types"
import {
  findSourceByUploadKey,
  ingestVerifiedUpload,
  sourceErrorMessage,
} from "@/modules/sources/service"
import { getStorageProvider } from "@/lib/storage"
import { releaseStorageReservation } from "@/lib/storage/budget"

type Context = { params: Promise<{ id: string }> }

export const maxDuration = 300

const bodySchema = z.object({
  token: z.string().min(1).max(16_384),
  pathnames: z.array(z.string().min(1).max(1024)).max(MAX_UPLOAD_FILES),
})

function requestedByIndex(pathnames: string[], session: UploadSessionPayload) {
  const requested = new Map<number, string>()
  for (const pathname of pathnames) {
    const index = uploadIndexForPathname(pathname, session)
    if (requested.has(index)) {
      throw new Error("Duplicate upload object.")
    }
    requested.set(index, pathname)
  }
  return requested
}

/**
 * Authoritative completion step. Only object references are accepted; each
 * object is verified against storage metadata before a source is created.
 */
export async function POST(request: Request, context: Context) {
  const { id } = await context.params
  const access = await resolveUploadWorkspace(id)
  if (!access.ok) return access.response

  let storage
  try {
    storage = await getStorageProvider()
  } catch {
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
      "The upload could not be completed.",
      parsed.error.issues
    )
  }

  let session: UploadSessionPayload
  let requested: Map<number, string>
  try {
    session = verifyUploadSessionToken(parsed.data.token, {
      userId: access.userId,
      workspaceId: access.workspaceId,
    })
    requested = requestedByIndex(parsed.data.pathnames, session)
  } catch (error) {
    return apiError(400, "bad_request", sourceErrorMessage(error, "Invalid upload session."))
  }

  return ndjsonResponse<UploadStreamEvent>({
    signal: request.signal,
    async run({ sendEvent, isAborted }) {
      let succeeded = 0
      let failed = 0
      let verifiedBytes = 0

      sendEvent({
        type: "received",
        totalFiles: session.files.length,
        totalBytes: session.files.reduce((sum, file) => sum + file.size, 0),
      })

      const expectedPathnames = uploadPathnames(session)

      for (let index = 0; index < session.files.length; index++) {
        if (isAborted()) return

        const file = session.files[index]!
        const pathname = requested.get(index)

        if (!pathname) {
          failed += 1
          await releaseStorageReservation(expectedPathnames[index]!).catch(
            () => false
          )
          sendEvent({
            type: "error",
            fileName: file.name,
            message: "This file did not finish uploading.",
          })
          continue
        }

        sendEvent({
          type: "processing",
          fileName: file.name,
          index: index + 1,
          total: session.files.length,
        })

        try {
          // Retried completion: the source already exists, the object may not.
          const existing = await findSourceByUploadKey(
            access.workspaceId,
            pathname
          )
          if (existing) {
            succeeded += 1
            sendEvent({ type: "source", source: serializeSource(existing) })
            continue
          }

          const verified = await verifyUploadedObject(
            {
              pathname,
              fileName: file.name,
              declaredSize: file.size,
            },
            storage
          )

          verifiedBytes += verified.size
          if (verifiedBytes > MAX_UPLOAD_TOTAL_BYTES) {
            throw new Error("This upload is too large. Keep it under 60 MB.")
          }

          const result = await ingestVerifiedUpload(access.workspaceId, {
            fileName: verified.fileName,
            mimeType: verified.contentType,
            fileSize: verified.size,
            bytes: verified.bytes,
            metadata: uploadSourceMetadata(verified),
          })

          sendEvent({ type: "source", source: result.source })
          if (result.error) {
            failed += 1
            sendEvent({
              type: "error",
              fileName: file.name,
              message: result.error,
            })
          } else {
            succeeded += 1
          }
        } catch (error) {
          failed += 1
          sendEvent({
            type: "error",
            fileName: file.name,
            message: sourceErrorMessage(error, "Could not read this file."),
          })
        } finally {
          // Consumed or failed, the temporary object is never needed again.
          await storage.delete({ key: pathname }).catch(() => undefined)
          await releaseStorageReservation(pathname).catch(() => false)
        }
      }

      sendEvent({ type: "complete", succeeded, failed })
    },
  })
}

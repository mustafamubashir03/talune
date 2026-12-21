import { apiError } from "@/lib/api/responses"
import { ndjsonResponse } from "@/lib/api/stream"
import { readUploadRequest } from "@/lib/sources/upload"
import type { UploadStreamEvent } from "@/modules/sources/types"
import {
  getSessionUser,
  notFoundResponse,
  unauthorizedResponse,
} from "@/modules/auth/actions"
import { ingestUploadedFiles } from "@/modules/sources/service"
import { getOwnedWorkspace } from "@/modules/workspaces/service"

export const maxDuration = 300

type Context = RouteContext<"/api/workspaces/[id]/sources/upload">

export async function POST(request: Request, context: Context) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  const { id: workspaceId } = await context.params
  const workspace = await getOwnedWorkspace(workspaceId, user.id)
  if (!workspace) return notFoundResponse()

  // Multipart bodies must never carry file bytes in production: use the
  // direct-to-object-storage routes instead (session -> token -> complete).
  if (process.env.VERCEL === "1" || process.env.NODE_ENV === "production") {
    return apiError(
      410,
      "bad_request",
      "File uploads aren’t available through this endpoint in production. Configure Vercel Blob and try again."
    )
  }

  const upload = await readUploadRequest(request)
  if (!upload.ok) {
    return apiError(upload.status, "bad_request", upload.message)
  }

  const { files, totalBytes } = upload.batch

  return ndjsonResponse<UploadStreamEvent>({
    async run({ sendEvent, sendError }) {
      let succeeded = 0
      let failed = 0

      try {
        sendEvent({
          type: "received",
          totalFiles: files.length,
          totalBytes,
        })

        for await (const result of ingestUploadedFiles(workspaceId, files)) {
          sendEvent({
            type: "processing",
            fileName: result.fileName,
            index: result.index,
            total: files.length,
          })

          sendEvent({ type: "source", source: result.source })

          if (result.error) {
            failed += 1
            sendEvent({
              type: "error",
              fileName: result.fileName,
              message: result.error,
            })
          } else {
            succeeded += 1
          }
        }

        sendEvent({ type: "complete", succeeded, failed })
      } catch (error) {
        console.error("Upload stream failed", error)
        sendError("We couldn’t finish that upload. Please try again.")
      }
    },
  })
}

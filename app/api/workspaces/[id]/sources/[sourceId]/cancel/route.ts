import { apiError, apiSuccess } from "@/lib/api/responses"
import { resourceIdSchema } from "@/lib/api/request"
import { embeddingJobQueue } from "@/lib/embedding/job-queue"
import { findSourceById, serializeSource } from "@/lib/sources/process-source"
import {
  getSessionUser,
  notFoundResponse,
  unauthorizedResponse,
} from "@/modules/auth/actions"
import {
  findOwnedSource,
  sourceErrorMessage,
} from "@/modules/sources/service"

type Context = {
  params: Promise<{ id: string; sourceId: string }>
}

/** Cancel a queued or running indexing job without deleting partial vectors. */
export async function POST(_request: Request, context: Context) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  const { id: workspaceId, sourceId } = await context.params
  if (!resourceIdSchema.safeParse(sourceId).success) {
    return apiError(400, "bad_request", "Invalid source id.")
  }

  const existing = await findOwnedSource(user.id, workspaceId, sourceId)
  if (!existing) return notFoundResponse()

  try {
    await embeddingJobQueue.cancel(sourceId)
    const source = await findSourceById(sourceId)
    if (!source) return notFoundResponse()
    return apiSuccess(serializeSource(source))
  } catch (error) {
    return apiError(
      500,
      "internal_error",
      sourceErrorMessage(error, "Could not cancel indexing.")
    )
  }
}

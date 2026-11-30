import { apiError, apiSuccess } from "@/lib/api/responses"
import { resourceIdSchema } from "@/lib/api/request"
import {
  getSessionUser,
  notFoundResponse,
  unauthorizedResponse,
} from "@/modules/auth/actions"
import {
  findOwnedSource,
  retrySource,
  sourceErrorMessage,
} from "@/modules/sources/service"

type Context = RouteContext<"/api/workspaces/[id]/sources/[sourceId]">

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
    const source = await retrySource(existing)
    if (!source) return notFoundResponse()
    return apiSuccess(source)
  } catch (error) {
    return apiError(
      400,
      "bad_request",
      sourceErrorMessage(error, "Could not index this source.")
    )
  }
}

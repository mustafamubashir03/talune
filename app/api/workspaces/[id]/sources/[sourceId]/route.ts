import { parseJsonBody } from "@/lib/api/request"
import { apiError, apiSuccess } from "@/lib/api/responses"
import {
  getSessionUser,
  notFoundResponse,
  unauthorizedResponse,
} from "@/modules/auth/actions"
import { updateSourceSchema } from "@/modules/sources/schema"
import {
  deleteSource,
  findOwnedSource,
  sourceErrorMessage,
  updateSource,
} from "@/modules/sources/service"

type Context = RouteContext<"/api/workspaces/[id]/sources/[sourceId]">

/** Full source including extracted text; list endpoints omit it for speed. */
export async function GET(_request: Request, context: Context) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  const { id: workspaceId, sourceId } = await context.params
  const source = await findOwnedSource(user.id, workspaceId, sourceId)
  if (!source) return notFoundResponse()

  return apiSuccess(source)
}

export async function PATCH(request: Request, context: Context) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  const { id: workspaceId, sourceId } = await context.params
  const existing = await findOwnedSource(user.id, workspaceId, sourceId)
  if (!existing) return notFoundResponse()

  const parsed = await parseJsonBody(request, updateSourceSchema)
  if (!parsed.ok) return parsed.response

  try {
    const source = await updateSource(existing, parsed.data)
    if (!source) return notFoundResponse()
    return apiSuccess(source)
  } catch (error) {
    return apiError(
      400,
      "bad_request",
      sourceErrorMessage(error, "Could not save this source.")
    )
  }
}

export async function DELETE(_request: Request, context: Context) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  const { id: workspaceId, sourceId } = await context.params
  const existing = await findOwnedSource(user.id, workspaceId, sourceId)
  if (!existing) return notFoundResponse()

  try {
    await deleteSource(existing)
    return apiSuccess({ id: existing.id })
  } catch (error) {
    return apiError(
      500,
      "internal_error",
      sourceErrorMessage(error, "Could not delete this source.")
    )
  }
}

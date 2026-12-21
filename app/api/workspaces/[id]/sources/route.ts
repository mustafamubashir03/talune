import { parseJsonBody } from "@/lib/api/request"
import { apiError, apiSuccess } from "@/lib/api/responses"
import {
  getSessionUser,
  notFoundResponse,
  unauthorizedResponse,
} from "@/modules/auth/actions"
import { createSourceSchema } from "@/modules/sources/schema"
import { createSource, listSources, sourceErrorMessage } from "@/modules/sources/service"
import { getOwnedWorkspace } from "@/modules/workspaces/service"

export const maxDuration = 300

type Context = RouteContext<"/api/workspaces/[id]/sources">

export async function GET(_request: Request, context: Context) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  const { id: workspaceId } = await context.params
  const workspace = await getOwnedWorkspace(workspaceId, user.id)
  if (!workspace) return notFoundResponse()

  return apiSuccess(await listSources(workspaceId))
}

export async function POST(request: Request, context: Context) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  const { id: workspaceId } = await context.params
  const workspace = await getOwnedWorkspace(workspaceId, user.id)
  if (!workspace) return notFoundResponse()

  const parsed = await parseJsonBody(request, createSourceSchema)
  if (!parsed.ok) return parsed.response

  try {
    const source = await createSource(workspaceId, parsed.data)
    return apiSuccess(source, 201)
  } catch (error) {
    return apiError(
      400,
      "bad_request",
      sourceErrorMessage(error, "Could not add this source.")
    )
  }
}

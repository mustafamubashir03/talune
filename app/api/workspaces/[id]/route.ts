import {
  getSessionUser,
  unauthorizedResponse,
  notFoundResponse,
  internalServerErrorResponse,
} from "@/modules/auth/actions"
import { parseJsonBody, resourceIdSchema } from "@/lib/api/request"
import { apiError, apiSuccess } from "@/lib/api/responses"
import { updateWorkspaceSchema } from "@/modules/workspaces/schema"
import {
  deleteWorkspace,
  findWorkspace,
  updateWorkspace,
} from "@/modules/workspaces/service"

async function resolveId(context: RouteContext<"/api/workspaces/[id]">) {
  const { id } = await context.params
  const parsed = resourceIdSchema.safeParse(id)
  return parsed.success ? parsed.data : null
}

export async function GET(
  _request: Request,
  context: RouteContext<"/api/workspaces/[id]">
) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  const id = await resolveId(context)
  if (!id) return apiError(400, "bad_request", "Invalid workspace id.")

  try {
    const workspace = await findWorkspace(user.id, id)
    if (!workspace) return notFoundResponse()

    return apiSuccess(workspace)
  } catch (error) {
    console.error("Failed to read workspace", error)
    return internalServerErrorResponse()
  }
}

async function update(
  request: Request,
  context: RouteContext<"/api/workspaces/[id]">
) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  const id = await resolveId(context)
  if (!id) return apiError(400, "bad_request", "Invalid workspace id.")

  const parsed = await parseJsonBody(request, updateWorkspaceSchema)
  if (!parsed.ok) return parsed.response

  try {
    const workspace = await updateWorkspace(user.id, id, parsed.data.title)
    if (!workspace) return notFoundResponse()

    return apiSuccess(workspace)
  } catch (error) {
    console.error("Failed to update workspace", error)
    return internalServerErrorResponse()
  }
}

export async function PUT(
  request: Request,
  context: RouteContext<"/api/workspaces/[id]">
) {
  return update(request, context)
}

export async function PATCH(
  request: Request,
  context: RouteContext<"/api/workspaces/[id]">
) {
  return update(request, context)
}

export async function DELETE(
  _request: Request,
  context: RouteContext<"/api/workspaces/[id]">
) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  const id = await resolveId(context)
  if (!id) return apiError(400, "bad_request", "Invalid workspace id.")

  try {
    const workspace = await deleteWorkspace(user.id, id)
    if (!workspace) return notFoundResponse()

    return apiSuccess({ id: workspace.id })
  } catch (error) {
    console.error("Failed to delete workspace", error)
    return internalServerErrorResponse()
  }
}

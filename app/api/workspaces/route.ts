import {
  getSessionUser,
  unauthorizedResponse,
  internalServerErrorResponse,
} from "@/modules/auth/actions"
import { parseJsonBody } from "@/lib/api/request"
import { apiSuccess } from "@/lib/api/responses"
import { createWorkspaceSchema } from "@/modules/workspaces/schema"
import {
  createWorkspace,
  listWorkspaces,
} from "@/modules/workspaces/service"

export async function GET() {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  try {
    const workspaces = await listWorkspaces(user.id)
    return apiSuccess(workspaces)
  } catch (error) {
    console.error("Failed to list workspaces", error)
    return internalServerErrorResponse()
  }
}

export async function POST(request: Request) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  const parsed = await parseJsonBody(request, createWorkspaceSchema)
  if (!parsed.ok) return parsed.response

  try {
    const workspace = await createWorkspace(user.id, parsed.data.title)
    return apiSuccess(workspace, 201)
  } catch (error) {
    console.error("Failed to create workspace", error)
    return internalServerErrorResponse()
  }
}

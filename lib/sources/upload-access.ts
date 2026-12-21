import {
  getSessionUser,
  notFoundResponse,
  unauthorizedResponse,
} from "@/modules/auth/actions"
import { getOwnedWorkspace } from "@/modules/workspaces/service"

/**
 * Shared auth/ownership gate for upload routes. Returns a ready-made response
 * instead of leaking whether someone else's workspace exists.
 */
export async function resolveUploadWorkspace(id: string) {
  const user = await getSessionUser()
  if (!user) {
    return { ok: false as const, response: unauthorizedResponse() }
  }

  const workspace = await getOwnedWorkspace(id, user.id)
  if (!workspace) {
    return { ok: false as const, response: notFoundResponse() }
  }

  return { ok: true as const, userId: user.id, workspaceId: workspace.id }
}

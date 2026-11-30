import { apiSuccess, badRequestResponse } from "@/lib/api/responses"
import { z } from "zod"
import { resolvedArtifactSchemas } from "@/lib/ai/artifacts/schemas"
import {
  getSessionUser,
  internalServerErrorResponse,
  notFoundResponse,
  unauthorizedResponse,
} from "@/modules/auth/actions"
import {
  deleteArtifact,
  updateArtifact,
  findOwnedArtifact,
  serializeArtifact,
} from "@/modules/artifacts/service"
import { getOwnedWorkspace } from "@/modules/workspaces/service"

const artifactPatchSchema = z.object({
  content: z.unknown().optional(),
})

type Context = RouteContext<"/api/workspaces/[id]/artifacts/[artifactId]">

export async function GET(_request: Request, context: Context) {
  try {
    const user = await getSessionUser()
    if (!user) return unauthorizedResponse()

    const { id: workspaceId, artifactId } = await context.params
    const workspace = await getOwnedWorkspace(workspaceId, user.id)
    if (!workspace) return notFoundResponse()

    const artifact = await findOwnedArtifact(workspaceId, artifactId)
    if (!artifact) return notFoundResponse()

    return apiSuccess(serializeArtifact(artifact))
  } catch (error) {
    console.error("Failed to load artifact", error)
    return internalServerErrorResponse()
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const user = await getSessionUser()
    if (!user) return unauthorizedResponse()

    const { id: workspaceId, artifactId } = await context.params
    const workspace = await getOwnedWorkspace(workspaceId, user.id)
    if (!workspace) return notFoundResponse()

    const artifact = await findOwnedArtifact(workspaceId, artifactId)
    if (!artifact) return notFoundResponse()

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return badRequestResponse("The request body is not valid JSON.")
    }

    const patch = artifactPatchSchema.safeParse(body)
    if (!patch.success) return badRequestResponse("Invalid artifact update.")

    if (patch.data.content !== undefined) {
      const schema = resolvedArtifactSchemas[artifact.type]
      const parsed = schema.safeParse(patch.data.content)
      if (!parsed.success) return badRequestResponse("Artifact content is invalid.", parsed.error.issues)
      await updateArtifact({ workspaceId, artifactId, content: parsed.data })
    }

    const updated = await findOwnedArtifact(workspaceId, artifactId)
    return apiSuccess(serializeArtifact(updated!))
  } catch (error) {
    console.error("Failed to update artifact", error)
    return internalServerErrorResponse()
  }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    const user = await getSessionUser()
    if (!user) return unauthorizedResponse()

    const { id: workspaceId, artifactId } = await context.params
    const workspace = await getOwnedWorkspace(workspaceId, user.id)
    if (!workspace) return notFoundResponse()

    const artifact = await findOwnedArtifact(workspaceId, artifactId)
    if (!artifact) return notFoundResponse()

    await deleteArtifact(workspaceId, artifactId)
    return apiSuccess({ id: artifactId })
  } catch (error) {
    console.error("Failed to delete artifact", error)
    return internalServerErrorResponse()
  }
}



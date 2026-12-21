import { z } from "zod"

import { runArtifactGraphStream } from "@/lib/ai/artifact-graph"
import { mindMapArtifactSchema, type MindMapArtifact } from "@/lib/ai/artifacts/mind-map"
import { apiSuccess, badRequestResponse } from "@/lib/api/responses"
import {
  getSessionUser,
  internalServerErrorResponse,
  notFoundResponse,
  unauthorizedResponse,
} from "@/modules/auth/actions"
import { findOwnedArtifact, serializeArtifact, updateArtifact } from "@/modules/artifacts/service"
import { getOwnedWorkspace, getReadySourceIds } from "@/modules/workspaces/service"

export const maxDuration = 300

type Context = { params: Promise<{ id: string; artifactId: string }> }

const bodySchema = z.object({
  mindMapSize: z.enum(["compact", "detailed"]).optional(),
  mindMapFocus: z.string().trim().max(200).optional(),
  sourceIds: z.array(z.string()).min(1).max(30).optional(),
})

export async function POST(request: Request, context: Context) {
  try {
    const user = await getSessionUser()
    if (!user) return unauthorizedResponse()

    const { id: workspaceId, artifactId } = await context.params
    const workspace = await getOwnedWorkspace(workspaceId, user.id)
    if (!workspace) return notFoundResponse()

    const artifact = await findOwnedArtifact(workspaceId, artifactId)
    if (!artifact || artifact.type !== "MIND_MAP") return notFoundResponse()

    const raw: unknown = await request.json().catch(() => ({}))
    const parsed = bodySchema.safeParse(raw)
    if (!parsed.success) return badRequestResponse("Invalid regeneration request.")

    const storedIds = Array.isArray(artifact.sourceIds)
      ? artifact.sourceIds.filter((id): id is string => typeof id === "string")
      : []
    const requested = parsed.data.sourceIds ?? storedIds
    const sourceIds = getReadySourceIds(workspace, requested)
    if (sourceIds.length === 0) return badRequestResponse("Select at least one ready source.")

    const storedSize = (artifact.content as { size?: "compact" | "detailed" } | null)?.size
    const stream = runArtifactGraphStream(
      {
        workspaceId,
        sourceIds,
        artifactType: "MIND_MAP",
        mindMapSize: parsed.data.mindMapSize ?? storedSize ?? "compact",
        mindMapFocus: parsed.data.mindMapFocus,
      },
      { signal: request.signal }
    )

    let result: MindMapArtifact | null = null
    let error: string | null = null
    while (true) {
      const next = await stream.next()
      if (next.done) {
        error = next.value.error
        result =
          next.value.content && "nodes" in next.value.content
            ? (next.value.content as MindMapArtifact)
            : null
        break
      }
    }

    if (!result || !mindMapArtifactSchema.safeParse(result).success) {
      return badRequestResponse(error ?? "We couldn’t regenerate that mind map.")
    }

    await updateArtifact({
      workspaceId,
      artifactId,
      content: result,
      title: result.title ?? result.centralTopic,
    })
    const updated = await findOwnedArtifact(workspaceId, artifactId)
    return apiSuccess(serializeArtifact(updated!))
  } catch (error) {
    console.error("Failed to regenerate mind map", error)
    return internalServerErrorResponse()
  }
}

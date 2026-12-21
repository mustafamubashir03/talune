import { z } from "zod"

import { loadArtifactContext } from "@/lib/ai/artifacts/load-context"
import { generateMindMapExpansion } from "@/lib/ai/artifacts/mind-map-generate"
import {
  mindMapArtifactSchema,
  mergeMindMapExpansion,
  type MindMapArtifact,
  type MindMapNode,
} from "@/lib/ai/artifacts/mind-map"
import { apiSuccess, badRequestResponse } from "@/lib/api/responses"
import { parseJsonBody } from "@/lib/api/request"
import {
  getSessionUser,
  internalServerErrorResponse,
  notFoundResponse,
  unauthorizedResponse,
} from "@/modules/auth/actions"
import { findOwnedArtifact, serializeArtifact, updateArtifact } from "@/modules/artifacts/service"
import { getOwnedWorkspace } from "@/modules/workspaces/service"

export const maxDuration = 300

type Context = { params: Promise<{ id: string; artifactId: string }> }

const bodySchema = z.object({ nodeId: z.string().trim().min(1).max(64) })

export async function POST(request: Request, context: Context) {
  try {
    const user = await getSessionUser()
    if (!user) return unauthorizedResponse()

    const { id: workspaceId, artifactId } = await context.params
    const workspace = await getOwnedWorkspace(workspaceId, user.id)
    if (!workspace) return notFoundResponse()

    const artifact = await findOwnedArtifact(workspaceId, artifactId)
    if (!artifact || artifact.type !== "MIND_MAP") return notFoundResponse()

    const parsedBody = await parseJsonBody(request, bodySchema)
    if (!parsedBody.ok) return parsedBody.response

    const current = mindMapArtifactSchema.safeParse(artifact.content)
    if (!current.success) return badRequestResponse("This mind map can’t be expanded.")

    const node = current.data.nodes.find((n) => n.id === parsedBody.data.nodeId)
    if (!node) return notFoundResponse()

    const sourceIds = Array.isArray(artifact.sourceIds)
      ? artifact.sourceIds.filter((id): id is string => typeof id === "string")
      : []
    const loaded = await loadArtifactContext(workspaceId, sourceIds)

    const expansion = await generateMindMapExpansion(
      loaded.context,
      loaded.sourceLabels,
      node as MindMapNode
    )

    const merged = mergeMindMapExpansion(current.data, expansion, node.id)
    const next: MindMapArtifact = {
      ...current.data,
      nodes: merged.nodes.map((n) => ({
        ...n,
        sources: (n as { sources?: MindMapArtifact["nodes"][number]["sources"] }).sources ?? [],
      })),
      edges: merged.edges,
    }

    await updateArtifact({ workspaceId, artifactId, content: next })
    const updated = await findOwnedArtifact(workspaceId, artifactId)

    return apiSuccess(serializeArtifact(updated!))
  } catch (error) {
    console.error("Failed to expand mind map node", error)
    return internalServerErrorResponse()
  }
}

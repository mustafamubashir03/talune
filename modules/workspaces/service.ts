import { SourceStatus } from "@/generated/prisma/enums"
import { deleteWorkspaceVectors } from "@/lib/ai/vector-store"
import { resourceIdSchema } from "@/lib/api/request"
import { prisma } from "@/lib/prisma"
import { deleteStoredRefs } from "@/lib/storage/refs"
import { sourceListSelect } from "@/lib/sources/process-source"
import type { OwnedWorkspace } from "@/modules/workspaces/types"

const workspaceSelect = {
  id: true,
  title: true,
  createdAt: true,
  updatedAt: true,
} as const

export function listWorkspaces(userId: string) {
  return prisma.workspace.findMany({
    where: { userId },
    orderBy: [{ createdAt: "desc" }],
    select: workspaceSelect,
  })
}

export function findWorkspace(userId: string, id: string) {
  return prisma.workspace.findFirst({
    where: { id, userId },
    select: workspaceSelect,
  })
}

/**
 * Reads one workspace and its sources, but only for the signed-in owner.
 * Returns null for invalid ids, missing workspaces, and someone else's data.
 */
export async function getOwnedWorkspace(
  id: string,
  userId: string
): Promise<OwnedWorkspace | null> {
  if (!resourceIdSchema.safeParse(id).success) return null

  const workspace = await prisma.workspace.findFirst({
    where: { id, userId },
    select: {
      ...workspaceSelect,
      sources: { orderBy: { createdAt: "desc" }, select: sourceListSelect },
    },
  })

  if (!workspace) return null

  return {
    id: workspace.id,
    title: workspace.title,
    createdAt: workspace.createdAt.toISOString(),
    updatedAt: workspace.updatedAt.toISOString(),
    sources: workspace.sources.map((source) => ({
      ...source,
      createdAt: source.createdAt.toISOString(),
    })),
  }
}

/** The chat-only source set: READY sources, optionally narrowed by selection. */
export function getReadySourceIds(
  workspace: Pick<OwnedWorkspace, "sources">,
  requestedIds?: string[]
) {
  const requested = requestedIds ? new Set(requestedIds) : null

  return workspace.sources
    .filter(
      (source) =>
        source.status === SourceStatus.READY &&
        (!requested || requested.has(source.id))
    )
    .map((source) => source.id)
}

export function createWorkspace(userId: string, title: string) {
  return prisma.workspace.create({
    data: { userId, title },
    select: workspaceSelect,
  })
}

export async function updateWorkspace(userId: string, id: string, title: string) {
  const existing = await findWorkspace(userId, id)
  if (!existing) return null

  return prisma.workspace.update({
    where: { id },
    data: { title },
    select: workspaceSelect,
  })
}

export async function deleteWorkspace(userId: string, id: string) {
  const existing = await findWorkspace(userId, id)
  if (!existing) return null

  const artifacts = await prisma.artifact.findMany({
    where: { workspaceId: id },
    select: { content: true },
  })

  await deleteWorkspaceVectors(id)
  await prisma.workspace.delete({ where: { id } })
  for (const artifact of artifacts) {
    await deleteStoredRefs(artifact.content)
  }
  return existing
}


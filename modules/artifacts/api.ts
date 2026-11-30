import { apiFetch, streamNdjson } from "@/lib/api/client"
import type {
  ArtifactItem,
  ArtifactStreamEvent,
  ArtifactType,
} from "@/lib/artifact-types"

function artifactCollectionPath(workspaceId: string) {
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/artifacts`
}

function artifactItemPath(workspaceId: string, artifactId: string) {
  return `${artifactCollectionPath(workspaceId)}/${encodeURIComponent(artifactId)}`
}

export const artifactApi = {
  list: (workspaceId: string) =>
    apiFetch<ArtifactItem[]>(artifactCollectionPath(workspaceId)),

  generate: (
    workspaceId: string,
    input: {
      type: ArtifactType
      sourceIds: string[]
      itemCount?: number
      difficulty?: "easy" | "medium" | "hard" | "mixed"
      focus?: string
      appendToArtifactId?: string
      avoidPrompts?: string[]
    },
    onEvent: (event: ArtifactStreamEvent) => void,
    signal?: AbortSignal
  ) =>
    streamNdjson<ArtifactStreamEvent>(
      artifactCollectionPath(workspaceId),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
      onEvent,
      signal
    ),

  update: (workspaceId: string, artifactId: string, content: unknown) =>
    apiFetch<ArtifactItem>(artifactItemPath(workspaceId, artifactId), {
      method: "PATCH",
      body: JSON.stringify({ content }),
    }),

  expandMindMapNode: (
    workspaceId: string,
    artifactId: string,
    nodeId: string,
    signal?: AbortSignal
  ) =>
    apiFetch<ArtifactItem>(
      `${artifactItemPath(workspaceId, artifactId)}/mind-map/expand`,
      { method: "POST", body: JSON.stringify({ nodeId }), signal }
    ),

  regenerateMindMap: (
    workspaceId: string,
    artifactId: string,
    input?: { mindMapSize?: "compact" | "detailed" },
    signal?: AbortSignal
  ) =>
    apiFetch<ArtifactItem>(
      `${artifactItemPath(workspaceId, artifactId)}/mind-map/regenerate`,
      { method: "POST", body: JSON.stringify(input ?? {}), signal }
    ),

  remove: (workspaceId: string, artifactId: string) =>
    apiFetch<{ id: string }>(artifactItemPath(workspaceId, artifactId), {
      method: "DELETE",
    }),
}



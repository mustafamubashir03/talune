import { apiFetch, streamNdjson } from "@/lib/api/client"
import { filePath } from "@/lib/sources/shared"
import type {
  SourceDto,
  SourceKind,
  UploadStreamEvent,
} from "@/modules/sources/types"

export type SourceInput = {
  title: string
  kind?: SourceKind
  originalUrl?: string | null
  extractedText?: string
}

function sourceCollectionPath(workspaceId: string) {
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/sources`
}

function sourceItemPath(workspaceId: string, sourceId: string) {
  return `${sourceCollectionPath(workspaceId)}/${encodeURIComponent(sourceId)}`
}

export const sourceApi = {
  list: (workspaceId: string) =>
    apiFetch<SourceDto[]>(sourceCollectionPath(workspaceId)),

  get: (workspaceId: string, sourceId: string) =>
    apiFetch<SourceDto>(sourceItemPath(workspaceId, sourceId)),

  create: (workspaceId: string, input: SourceInput) =>
    apiFetch<SourceDto>(sourceCollectionPath(workspaceId), {
      method: "POST",
      body: JSON.stringify(input),
    }),

  update: (workspaceId: string, sourceId: string, input: Partial<SourceInput>) =>
    apiFetch<SourceDto>(sourceItemPath(workspaceId, sourceId), {
      method: "PATCH",
      body: JSON.stringify(input),
    }),

  remove: (workspaceId: string, sourceId: string) =>
    apiFetch<{ id: string }>(sourceItemPath(workspaceId, sourceId), {
      method: "DELETE",
    }),

  retry: (workspaceId: string, sourceId: string) =>
    apiFetch<SourceDto>(`${sourceItemPath(workspaceId, sourceId)}/retry`, {
      method: "POST",
    }),

  upload: (
    workspaceId: string,
    files: File[],
    onEvent: (event: UploadStreamEvent) => void,
    signal?: AbortSignal
  ) => {
    const form = new FormData()
    for (const file of files) {
      form.append("files", file, filePath(file))
    }

    return streamNdjson<UploadStreamEvent>(
      `${sourceCollectionPath(workspaceId)}/upload`,
      { method: "POST", body: form },
      onEvent,
      signal
    )
  },
}

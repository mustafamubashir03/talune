import { apiFetch, streamNdjson } from "@/lib/api/client"
import type { ChatMessageItem, ChatStreamEvent } from "@/lib/chat-types"
import type { WorkspaceDto } from "@/modules/workspaces/types"

function workspacePath(id: string) {
  return `/api/workspaces/${encodeURIComponent(id)}`
}

function chatPath(id: string) {
  return `${workspacePath(id)}/chat`
}

export const workspaceApi = {
  list: () => apiFetch<WorkspaceDto[]>("/api/workspaces"),

  create: (title: string) =>
    apiFetch<WorkspaceDto>("/api/workspaces", {
      method: "POST",
      body: JSON.stringify({ title }),
    }),

  update: (id: string, title: string) =>
    apiFetch<WorkspaceDto>(workspacePath(id), {
      method: "PATCH",
      body: JSON.stringify({ title }),
    }),

  remove: (id: string) =>
    apiFetch<{ id: string }>(workspacePath(id), {
      method: "DELETE",
    }),

}

export const chatApi = {
  history: (id: string) => apiFetch<ChatMessageItem[]>(chatPath(id)),

  clear: (id: string) =>
    apiFetch<{ id: string }>(chatPath(id), { method: "DELETE" }),

  stream: (
    id: string,
    input: { question: string; sourceIds?: string[] },
    onEvent: (event: ChatStreamEvent) => void,
    signal?: AbortSignal
  ) =>
    streamNdjson<ChatStreamEvent>(
      chatPath(id),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
      onEvent,
      signal
    ),
}

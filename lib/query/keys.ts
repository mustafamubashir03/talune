export const queryKeys = {
  workspaces: ["workspaces"] as const,
  sources: {
    all: ["sources"] as const,
    workspace: (workspaceId: string) =>
      ["sources", { workspaceId }] as const,
  },
  chat: {
    all: ["chat"] as const,
    history: (workspaceId: string) =>
      ["chat", { workspaceId }, "history"] as const,
  },
  artifacts: {
    all: ["artifacts"] as const,
    list: (workspaceId: string) =>
      ["artifacts", { workspaceId }, "list"] as const,
  },
} as const

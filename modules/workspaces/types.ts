import type { SourceDto } from "@/modules/sources/types"

export type WorkspaceDto = {
  id: string
  title: string
  createdAt: string
  updatedAt: string
}

export type OwnedWorkspace = WorkspaceDto & {
  sources: SourceDto[]
}

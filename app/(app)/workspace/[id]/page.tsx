import * as React from "react"
import { notFound } from "next/navigation"

import { Spinner } from "@/components/ui/spinner"
import { getSessionUser } from "@/modules/auth/actions"
import { WorkspaceView } from "@/modules/workspace/components/workspace-view"
import { getOwnedWorkspace } from "@/modules/workspaces/service"

export default function WorkspacePage(props: PageProps<"/workspace/[id]">) {
  return (
    <React.Suspense fallback={<WorkspaceFallback />}>
      <WorkspaceFromParams params={props.params} />
    </React.Suspense>
  )
}

async function WorkspaceFromParams({
  params,
}: {
  params: PageProps<"/workspace/[id]">["params"]
}) {
  const { id } = await params
  const user = await getSessionUser()
  if (!user) notFound()

  const workspace = await getOwnedWorkspace(id, user.id)
  if (!workspace) notFound()

  return <WorkspaceView key={workspace.id} workspace={workspace} />
}

function WorkspaceFallback() {
  return (
    <div className="flex min-h-64 items-center justify-center">
      <Spinner className="size-5 text-muted-foreground" />
    </div>
  )
}

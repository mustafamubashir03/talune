import * as React from "react"

import { Spinner } from "@/components/ui/spinner"
import { SourceLibrary } from "@/modules/sources/components/source-library"

type SearchParams = Promise<{
  workspaceId?: string | string[]
}>

export default function SourcesPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  return (
    <React.Suspense fallback={<SourcesFallback />}>
      <SourcesFromParams searchParams={searchParams} />
    </React.Suspense>
  )
}

async function SourcesFromParams({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const params = await searchParams
  const workspaceId =
    typeof params.workspaceId === "string" ? params.workspaceId : undefined

  return <SourceLibrary workspaceId={workspaceId} />
}

function SourcesFallback() {
  return (
    <div className="flex min-h-64 items-center justify-center">
      <Spinner className="size-5 text-muted-foreground" />
    </div>
  )
}

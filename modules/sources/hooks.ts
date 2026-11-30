"use client"

import * as React from "react"
import { useQueries, useQueryClient, type Query } from "@tanstack/react-query"

import { errorMessage } from "@/lib/api/client"
import { queryKeys } from "@/lib/query/keys"
import { sourceApi } from "@/modules/sources/api"
import type { SourceDto } from "@/modules/sources/types"

export function useAllSources(workspaceIds: string[]) {
  const idsKey = workspaceIds.slice().sort().join(",")
  const ids = React.useMemo(
    () => (idsKey ? idsKey.split(",") : []),
    [idsKey]
  )
  const queryClient = useQueryClient()

  const combined = useQueries({
    queries: ids.map((workspaceId) => ({
      queryKey: queryKeys.sources.workspace(workspaceId),
      queryFn: () => sourceApi.list(workspaceId),
      enabled: ids.length > 0,
      refetchInterval: (query: Query) =>
        (query.state.data as SourceDto[] | undefined)?.some(
          (source) => source.status === "PROCESSING"
        )
          ? 2500
          : false,
    })),
    combine: (results) => {
      const failed = results.find((result) => result.error)
      return {
        data: results.flatMap((result) => result.data ?? []),
        loading: ids.length > 0 && results.some((result) => result.isPending),
        error: failed?.error ? errorMessage(failed.error) : null,
      }
    },
  })

  const refresh = React.useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.sources.all })
  }, [queryClient])

  return { ...combined, refresh }
}

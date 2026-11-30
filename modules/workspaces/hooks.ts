"use client"

import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { errorMessage } from "@/lib/api/client"
import { queryKeys } from "@/lib/query/keys"
import { workspaceApi } from "@/modules/workspaces/api"

export function useWorkspaces() {
  const query = useQuery({
    queryKey: queryKeys.workspaces,
    queryFn: workspaceApi.list,
  })
  const queryClient = useQueryClient()

  const refresh = React.useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.workspaces })
  }, [queryClient])

  return {
    data: query.data ?? [],
    loading: query.isPending,
    error: query.error ? errorMessage(query.error) : null,
    refresh,
  }
}

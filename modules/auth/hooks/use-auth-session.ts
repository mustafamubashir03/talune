"use client"

import { authClient } from "@/lib/auth-client"

export function useAuthSession() {
  const { data, isPending, isRefetching, error, refetch } = authClient.useSession()

  return {
    session: data?.session ?? null,
    user: data?.user ?? null,
    isPending,
    isRefetching,
    error,
    refresh: refetch,
  }
}

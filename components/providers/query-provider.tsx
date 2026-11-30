"use client"

import * as React from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

import { registerQueryClient } from "@/lib/query/cache"

export function QueryProvider({ children }: { children: React.ReactNode }) {
  const [client] = React.useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            gcTime: 5 * 60_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
          mutations: { retry: 0 },
        },
      })
  )

  React.useEffect(() => {
    registerQueryClient(client)
  }, [client])

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

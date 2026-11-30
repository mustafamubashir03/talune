import type { QueryClient } from "@tanstack/react-query"

let browserQueryClient: QueryClient | null = null

export function registerQueryClient(client: QueryClient) {
  browserQueryClient = client
}

/** Client-only query client for optimistic cache patches from event handlers. */
export function getQueryClient(): QueryClient | null {
  return typeof window === "undefined" ? null : browserQueryClient
}

/**
 * Used when the session disappears (sign-out or a 401) so one account's data
 * can never be served from cache to another account in the same tab.
 */
export function clearQueryCache() {
  browserQueryClient?.clear()
}

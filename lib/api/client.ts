import { clearQueryCache } from "@/lib/query/cache"

export class ApiError extends Error {
  readonly status: number
  readonly code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.code = code
  }
}

type ApiPayload<T> = {
  data?: T
  error?: { code?: string; message?: string }
  message?: string
}

type StreamPayload<T> =
  | { success: true; data: T }
  | { success: false; error?: { code?: string; message?: string } }

export function errorMessage(error: unknown) {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error && error.message) return error.message

  return "We couldn’t complete that request. Please try again."
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: init?.body
      ? { "Content-Type": "application/json", ...init?.headers }
      : init?.headers,
  })

  const payload = (await response.json().catch(() => null)) as ApiPayload<T> | null

  if (!response.ok) {
    if (response.status === 401) clearQueryCache()
    throw new ApiError(
      payload?.error?.message ??
        payload?.message ??
        "We couldn’t complete that request. Please try again.",
      response.status,
      payload?.error?.code
    )
  }

  return payload?.data as T
}

/**
 * Reads an NDJSON response whose lines use the shared API envelope.
 * Used by both chat streaming and multipart upload progress.
 */
export async function streamNdjson<T>(
  url: string,
  init: RequestInit,
  onEvent: (event: T) => void,
  signal?: AbortSignal
) {
  const response = await fetch(url, { ...init, signal })

  if (!response.ok || !response.body) {
    const payload = (await response.json().catch(() => null)) as ApiPayload<T> | null
    throw new ApiError(
      payload?.error?.message ??
        payload?.message ??
        "We couldn’t complete that request. Please try again.",
      response.status,
      payload?.error?.code
    )
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""

  const handleLine = (line: string) => {
    if (!line.trim()) return

    let payload: StreamPayload<T>
    try {
      payload = JSON.parse(line) as StreamPayload<T>
    } catch {
      throw new ApiError("The response stream was malformed.", 500)
    }

    if (!payload || typeof payload !== "object" || payload.success !== true) {
      throw new ApiError(
        payload?.error?.message ?? "The response stream failed.",
        500,
        payload?.error?.code
      )
    }

    onEvent(payload.data)
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      for (const line of lines) handleLine(line)
    }

    if (buffer.trim()) handleLine(buffer)
  } catch (cause) {
    await reader.cancel().catch(() => undefined)
    throw cause instanceof ApiError
      ? cause
      : new ApiError(errorMessage(cause), 500)
  } finally {
    reader.releaseLock()
  }
}

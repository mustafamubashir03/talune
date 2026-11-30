import type { ApiErrorCode } from "@/lib/api/responses"

type NdjsonWriter<T> = {
  sendEvent: (event: T) => void
  sendError: (message: string, code?: ApiErrorCode) => void
  isAborted: () => boolean
}

/**
 * One NDJSON response helper for streamed chat, uploads, and artifacts.
 * Every line uses the shared `{ success, data | error }` envelope.
 */
export function ndjsonResponse<T>(options: {
  signal?: AbortSignal
  run: (writer: NdjsonWriter<T>) => Promise<void>
}) {
  const encoder = new TextEncoder()

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let aborted = options.signal?.aborted ?? false
      let closed = false

      const handleAbort = () => {
        aborted = true
      }
      options.signal?.addEventListener("abort", handleAbort, { once: true })

      const write = (payload: unknown) => {
        if (aborted || closed) return
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`))
        } catch {
          // The client disconnected; stop writing to a closed stream.
        }
      }

      try {
        if (!aborted) {
          await options.run({
            sendEvent: (event) => write({ success: true, data: event }),
            sendError: (message, code = "internal_error") =>
              write({ success: false, error: { code, message } }),
            isAborted: () => aborted,
          })
        }
      } catch (error) {
        console.error("Stream failed", error)
        write({
          success: false,
          error: {
            code: "internal_error",
            message: "We couldn’t complete that request. Please try again.",
          },
        })
      } finally {
        options.signal?.removeEventListener("abort", handleAbort)
        closed = true
        try {
          controller.close()
        } catch {
          // Already closed by the client.
        }
      }
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Content-Type-Options": "nosniff",
    },
  })
}

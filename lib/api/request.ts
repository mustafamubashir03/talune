import { z } from "zod"

import { apiError, validationErrorResponse } from "@/lib/api/responses"

export const resourceIdSchema = z.string().trim().min(1).max(64)

type ApiResponse = ReturnType<typeof apiError>

export type ParsedBody<T> =
  | { ok: true; data: T }
  | { ok: false; response: ApiResponse }

export async function parseJsonBody<T>(
  request: Request,
  schema: z.ZodType<T>
): Promise<ParsedBody<T>> {
  let body: unknown

  try {
    body = await request.json()
  } catch {
    return {
      ok: false,
      response: apiError(400, "bad_request", "The request body is not valid JSON."),
    }
  }

  const result = schema.safeParse(body)
  if (!result.success) {
    return { ok: false, response: validationErrorResponse(result.error.issues) }
  }

  return { ok: true, data: result.data }
}

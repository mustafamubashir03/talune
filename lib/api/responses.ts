import { NextResponse } from "next/server"

export type ApiErrorCode =
  | "bad_request"
  | "validation_error"
  | "unauthorized"
  | "not_found"
  | "conflict"
  | "storage_not_configured"
  | "storage_budget_exceeded"
  | "internal_error"

type ApiErrorBody = {
  success: false
  error: {
    code: ApiErrorCode
    message: string
    details?: unknown
  }
}

type ApiSuccessBody<T> = {
  success: true
  data: T
}

export function apiSuccess<T>(data: T, status = 200) {
  return NextResponse.json<ApiSuccessBody<T>>(
    { success: true, data },
    { status }
  )
}

export function apiError(
  status: number,
  code: ApiErrorCode,
  message: string,
  details?: unknown
) {
  const body: ApiErrorBody = {
    success: false,
    error: {
      code,
      message,
      ...(details === undefined ? {} : { details }),
    },
  }

  return NextResponse.json<ApiErrorBody>(body, { status })
}

export function badRequestResponse(message = "Invalid request", details?: unknown) {
  return apiError(400, "bad_request", message, details)
}

export function conflictResponse(message = "This request is already running.") {
  return apiError(409, "conflict", message)
}

export function validationErrorResponse(details?: unknown) {
  return apiError(
    400,
    "validation_error",
    "Please check the information you provided.",
    details
  )
}

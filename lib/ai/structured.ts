import { HumanMessage, type BaseMessage } from "@langchain/core/messages"
import { ChatOpenRouter } from "@langchain/openrouter"
import { z } from "zod"

import { createChatModel, getChatModelName, getDefaultMaxTokens } from "./model"

/**
 * Shared structured-generation transport.
 *
 * The default OpenRouter free model does not honour `response_format`, so the
 * first strategy uses a schema-bearing tool call (which it does support), with
 * a JSON-mode fallback. Every attempt is classified, bounded, cancellable, and
 * carries forward only a short diagnostic tail rather than blindly replaying a
 * truncated prompt.
 */

const DEFAULT_MAX_ATTEMPTS = 3
const MAX_ATTEMPTS = 5
const MAX_EXCERPT_CHARS = 900
const MAX_STORED_EXCERPT_CHARS = 1800
const MAX_SHAPE_CHARS = 3000
const MAX_OUTPUT_TOKENS = 8192
const MAX_RETRY_DELAY_MS = 5000

export type StructuredFailureCode =
  | "empty_response"
  | "invalid_json"
  | "truncated"
  | "schema_mismatch"
  | "refusal"
  | "rate_limited"
  | "provider_timeout"
  | "provider_overload"
  | "provider_error"
  | "unsupported_parameter"
  | "permanent_error"
  | "aborted"
  | "budget_exhausted"
  | "content_error"

export type StructuredIssue = {
  path: string
  message: string
}

export type StructuredFailureStage =
  | "transport"
  | "no_candidate"
  | "incomplete_json"
  | "parse_error"
  | "normalization"
  | "validation"

export type StructuredAttemptDiagnostic = {
  attempt: number
  code: StructuredFailureCode
  message: string
  strategy: "tool" | "json"
  failureStage?: StructuredFailureStage
  maxTokens?: number
  model?: string
  finishReason?: string
  usage?: Record<string, number>
  issues?: StructuredIssue[]
  excerpt?: string
}

export type StructuredDiagnostics = {
  code: StructuredFailureCode
  attempts: number
  message: string
  recovered: boolean
  attemptLog: StructuredAttemptDiagnostic[]
}

export type StructuredInvocationOptions = {
  model?: ChatOpenRouter
  maxTokens?: number
  modelName?: string
  signal?: AbortSignal
  maxAttempts?: number
  retryDelayMs?: number
  normalize?: (value: unknown) => unknown
  schemaHint?: string
  onDiagnostic?: (diagnostic: StructuredAttemptDiagnostic) => void
}

export class StructuredOutputError extends Error {
  readonly code: StructuredFailureCode
  readonly issues: StructuredIssue[]
  readonly attempts: number
  readonly excerpt?: string
  readonly diagnostics: StructuredDiagnostics

  constructor(
    message: string,
    options: {
      code?: StructuredFailureCode
      issues?: StructuredIssue[]
      attempts?: number
      excerpt?: string
      diagnostics?: StructuredDiagnostics
      cause?: unknown
    } = {}
  ) {
    super(message, options.cause ? { cause: options.cause } : undefined)
    this.name = "StructuredOutputError"
    this.code = options.code ?? "provider_error"
    this.issues = options.issues ?? []
    this.attempts = options.attempts ?? 0
    this.excerpt = options.excerpt
    this.diagnostics = options.diagnostics ?? {
      code: this.code,
      attempts: this.attempts,
      message,
      recovered: false,
      attemptLog: [],
    }
  }
}

export function sanitizeStructuredDiagnostics(
  diagnostics: StructuredDiagnostics
): StructuredDiagnostics {
  return {
    ...diagnostics,
    attemptLog: diagnostics.attemptLog.map((attempt) => ({
      ...attempt,
      excerpt: attempt.excerpt
        ? truncate(sanitize(attempt.excerpt), MAX_STORED_EXCERPT_CHARS)
        : undefined,
      issues: attempt.issues?.slice(0, 8),
    })),
  }
}

export function structuredDiagnosticsFromError(
  error: unknown
): StructuredDiagnostics | null {
  if (!(error instanceof StructuredOutputError)) return null
  return sanitizeStructuredDiagnostics(error.diagnostics)
}

function errorMessage(error: unknown) {
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message
    if (typeof message === "string" && message) return message
  }
  return String(error)
}

function sanitize(value: string) {
  return value
    .replace(/sk-[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._~-]+/gi, "Bearer [redacted]")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
}

function truncate(value: string, max = MAX_EXCERPT_CHARS) {
  return value.length <= max ? value : `${value.slice(0, max).trimEnd()}…`
}

function contentToString(content: unknown): string {
  if (typeof content === "string") return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part
        if (part && typeof part === "object") {
          const record = part as Record<string, unknown>
          if (typeof record.text === "string") return record.text
        }
        return ""
      })
      .join("")
  }
  if (content && typeof content === "object") {
    const text = (content as Record<string, unknown>).text
    if (typeof text === "string") return text
  }
  return ""
}

type ToolCallLike = {
  args?: unknown
  arguments?: unknown
  function?: { arguments?: unknown }
}

function firstToolArguments(response: unknown): string | undefined {
  const record = response as {
    tool_calls?: ToolCallLike[]
    additional_kwargs?: { tool_calls?: ToolCallLike[] }
    content?: unknown
  }
  const calls = [
    ...(Array.isArray(record?.tool_calls) ? record.tool_calls : []),
    ...(Array.isArray(record?.additional_kwargs?.tool_calls)
      ? record.additional_kwargs.tool_calls
      : []),
  ]

  const contentParts = Array.isArray(record?.content) ? record.content : []
  for (const part of contentParts) {
    if (part && typeof part === "object") {
      const candidate = part as Record<string, unknown>
      if (candidate.type === "tool_call" || candidate.type === "tool_call_chunk") {
        calls.push(candidate as ToolCallLike)
      }
    }
  }

  const call = calls[0]
  if (!call) return undefined
  if (typeof call.args === "string") return call.args
  if (call.args && typeof call.args === "object") return JSON.stringify(call.args)
  if (typeof call.arguments === "string") return call.arguments
  if (typeof call.function?.arguments === "string") return call.function.arguments
  return undefined
}

type JsonCandidate = {
  json: string
  complete: boolean
  found: boolean
}

/**
 * Locate a single JSON value without trying to "repair" arbitrary malformed
 * text. A missing closing delimiter is reported as truncated so callers can
 * change the generation strategy instead of accepting partial data.
 */
function extractJsonCandidate(text: string): JsonCandidate {
  const trimmed = text.trim()
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)(?:```|$)/i)
  const candidate = (fenceMatch?.[1] ?? trimmed).trim()
  const firstOpen = candidate.search(/[{[]/)
  if (firstOpen < 0) return { json: "", complete: false, found: false }

  const closers: Record<string, string> = { "{": "}", "[": "]" }
  const stack: string[] = []
  let inString = false
  let escaped = false

  for (let index = firstOpen; index < candidate.length; index += 1) {
    const char = candidate[index]!

    if (inString) {
      if (escaped) escaped = false
      else if (char === "\\") escaped = true
      else if (char === '"') inString = false
      continue
    }

    if (char === '"') {
      inString = true
      continue
    }
    if (char === "{" || char === "[") {
      stack.push(closers[char]!)
      continue
    }
    if (char === "}" || char === "]") {
      if (stack.at(-1) === char) stack.pop()
      if (stack.length === 0) {
        return { json: candidate.slice(firstOpen, index + 1), complete: true, found: true }
      }
    }
  }

  return { json: candidate.slice(firstOpen), complete: false, found: true }
}

function finishReasonFromResponse(response: unknown): string | undefined {
  const metadata =
    (response as { response_metadata?: Record<string, unknown> })?.response_metadata ??
    {}
  const reason =
    metadata.finish_reason ??
    metadata.finishReason ??
    metadata.stop_reason ??
    metadata.stopReason
  return typeof reason === "string" ? reason : undefined
}

function usageFromResponse(response: unknown): Record<string, number> | undefined {
  const record = response as {
    usage_metadata?: Record<string, unknown>
    response_metadata?: Record<string, unknown>
  }
  const usage = record?.usage_metadata ?? record?.response_metadata?.usage
  if (!usage || typeof usage !== "object") return undefined

  const numbers: Record<string, number> = {}
  for (const [key, value] of Object.entries(usage)) {
    if (typeof value === "number" && Number.isFinite(value)) numbers[key] = value
  }
  return Object.keys(numbers).length ? numbers : undefined
}

function zodIssues(error: z.ZodError): StructuredIssue[] {
  return error.issues.slice(0, 10).map((issue) => ({
    path: issue.path.map(String).join(".") || "(root)",
    message: issue.message,
  }))
}

function jsonSchemaFor(schema: z.ZodType): Record<string, unknown> {
  try {
    const generated = z.toJSONSchema(schema) as Record<string, unknown>
    const rest = { ...generated }
    delete rest.$schema
    return rest.type === "object" ? rest : { type: "object", ...rest }
  } catch {
    return { type: "object" }
  }
}

function schemaShape(schema: z.ZodType, hint?: string) {
  if (hint) return truncate(hint, MAX_SHAPE_CHARS)
  try {
    return truncate(JSON.stringify(jsonSchemaFor(schema)), MAX_SHAPE_CHARS)
  } catch {
    return ""
  }
}

type ErrorClass = {
  code: StructuredFailureCode
  retryable: boolean
  switchToJson?: boolean
  retryAfterMs?: number
}

function retryAfterMs(error: unknown): number | undefined {
  const record = error as {
    retryAfter?: unknown
    response?: { headers?: Record<string, unknown> | { get?: (key: string) => unknown } }
  }
  const headers = record?.response?.headers
  const headerRecord = headers as Record<string, unknown> | undefined
  const headerValue =
    headers && "get" in headers && typeof headers.get === "function"
      ? headers.get("retry-after")
      : headerRecord && headers && !("get" in headers)
        ? headerRecord["retry-after"] ?? headerRecord["Retry-After"]
        : undefined
  const value =
    record.retryAfter ?? headerValue ?? (error as { retry_after_ms?: unknown })?.retry_after_ms
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.min(MAX_RETRY_DELAY_MS, Math.max(0, value))
  }
  if (typeof value === "string") {
    const seconds = Number(value)
    if (Number.isFinite(seconds)) {
      return Math.min(MAX_RETRY_DELAY_MS, Math.max(0, seconds * 1000))
    }
    const date = Date.parse(value)
    if (Number.isFinite(date)) {
      return Math.min(MAX_RETRY_DELAY_MS, Math.max(0, date - Date.now()))
    }
  }
  return undefined
}

function classifyError(error: unknown): ErrorClass {
  const message = errorMessage(error)
  const status = (error as { status?: unknown; statusCode?: unknown })?.status ??
    (error as { statusCode?: unknown })?.statusCode
  const code = String((error as { code?: unknown })?.code ?? "")

  if (/abort|cancel/i.test(message) || code === "ABORT_ERR") {
    return { code: "aborted", retryable: false }
  }
  if (/401|unauthorized|invalid api key|authentication/i.test(message)) {
    return { code: "permanent_error", retryable: false }
  }
  if (
    /402|exceeds your available credits|weight_exceeds_budget|insufficient_quota|billing/i.test(
      message
    )
  ) {
    return { code: "permanent_error", retryable: false }
  }
  if (/429|rate.?limit|too many requests/i.test(message) || status === 429) {
    return { code: "rate_limited", retryable: true, retryAfterMs: retryAfterMs(error) }
  }
  if (
    /unsupported parameter|unrecognized parameter|unknown parameter|does not support|invalid request|unsupported.*response_format|unsupported.*tools/i.test(
      message
    ) ||
    (status === 400 && /parameter|response_format|tools/i.test(message))
  ) {
    return { code: "unsupported_parameter", retryable: true, switchToJson: true }
  }
  if (/timeout|timed out|etimedout|network|socket hang up|econnreset|eai_again/i.test(message)) {
    return { code: "provider_timeout", retryable: true }
  }
  if (
    /provider.*overload|overloaded|503|502|504/i.test(message) ||
    (typeof status === "number" && status >= 500)
  ) {
    return { code: "provider_overload", retryable: true, retryAfterMs: retryAfterMs(error) }
  }
  if (/OPENROUTER_API_KEY is not configured/i.test(message)) {
    return { code: "permanent_error", retryable: false }
  }
  return { code: "provider_error", retryable: true }
}

function isRefusal(text: string) {
  return (
    text.trim().length > 0 &&
    /^(i (can't|cannot|won't|am unable)|sorry|as an ai|i'm unable)\b/i.test(text.trim()) &&
    !/[{[]/.test(text)
  )
}

function isTruncatedFinish(reason: string | undefined) {
  return Boolean(reason && /length|max_tokens|max_output_tokens/i.test(reason))
}

function correctionMessage(
  code: StructuredFailureCode,
  reason: string,
  issues: StructuredIssue[],
  shape: string,
  excerpt: string
) {
  const lines = [
    "The previous response could not be used. Return one complete JSON object only — no prose, code fences, or tool calls.",
    reason,
  ]

  if (code === "truncated") {
    lines.push(
      "Your last response was cut off at the token limit. Make it shorter: fewer words per item, no commentary, and close every JSON object."
    )
  }
  if (issues.length) {
    lines.push(
      `Fix these validation errors: ${issues
        .map((issue) => `${issue.path}: ${issue.message}`)
        .join("; ")}.`
    )
  }
  if (shape) lines.push(`Required JSON shape: ${shape}`)
  if (excerpt && code !== "truncated") {
    lines.push(`Previous response excerpt: ${excerpt}`)
  }
  return lines.filter(Boolean).join("\n")
}

function sleep(ms: number, signal?: AbortSignal) {
  if (ms <= 0) return Promise.resolve()
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error("Generation aborted"))
    }
    if (signal?.aborted) onAbort()
    else signal?.addEventListener("abort", onAbort, { once: true })
  })
}

/** Invoke structured output with bounded, classified, feedback-driven retries. */
export async function invokeStructured<T extends z.ZodType>(
  schema: T,
  messages: BaseMessage[],
  options: StructuredInvocationOptions = {}
): Promise<z.infer<T>> {
  // Keep the model identity in diagnostics even when a caller injects a fake
  // model for tests. Injected models have no env-derived identity, so callers
  // can supply `modelName` explicitly.
  const modelName = options.modelName ?? (options.model ? undefined : getChatModelName())
  const model =
    options.model ??
    createChatModel({
      maxTokens: options.maxTokens,
      model: modelName,
    })
  const maxAttempts = Math.min(
    MAX_ATTEMPTS,
    Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)
  )
  const shape = schemaShape(schema, options.schemaHint)
  const toolSchema = jsonSchemaFor(schema)
  const attemptLog: StructuredAttemptDiagnostic[] = []
  const corrections: string[] = []
  let strategy: "tool" | "json" = "tool"
  let formatFailureCount = 0
  let currentMaxTokens = options.maxTokens ?? getDefaultMaxTokens()
  let lastFailure: StructuredOutputError | undefined

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    // A model that cannot produce usable tool arguments should get one bounded
    // JSON-mode attempt instead of exhausting the whole budget in the same mode.
    if (strategy === "tool" && formatFailureCount >= 2) {
      strategy = "json"
      corrections.push(
        "Return one plain JSON object only. Do not use tool calls or markdown fences."
      )
    }

    if (corrections.length > 2) corrections.splice(0, corrections.length - 2)
    const attemptMessages = corrections.length
      ? [...messages, ...corrections.map((correction) => new HumanMessage(correction))]
      : messages

    if (options.signal?.aborted) {
      throw new StructuredOutputError("Generation was stopped.", {
        code: "aborted",
        attempts: attempt - 1,
        diagnostics: {
          code: "aborted",
          attempts: attempt - 1,
          message: "Generation was stopped.",
          recovered: false,
          attemptLog,
        },
      })
    }

    let responseText = ""
    let finishReason: string | undefined

    try {
      const callOptions = {
        signal: options.signal,
        // The model instance keeps its original constructor budget; retries
        // after truncation must override it on the call itself.
        maxTokens: currentMaxTokens,
        ...(strategy === "tool"
          ? {
              tools: [
                {
                  type: "function" as const,
                  function: {
                    name: "extract",
                    description: "Return the complete structured result.",
                    parameters: toolSchema,
                  },
                },
              ],
              tool_choice: { type: "function" as const, function: { name: "extract" } },
            }
          : { response_format: { type: "json_object" as const } }),
      } as Parameters<ChatOpenRouter["invoke"]>[1]

      const response = await model.invoke(attemptMessages, callOptions)
      if (options.signal?.aborted) throw new Error("Generation aborted")

      finishReason = finishReasonFromResponse(response)
      const toolText = firstToolArguments(response)
      responseText = toolText ?? contentToString(response.content)
      const usage = usageFromResponse(response)
      const excerpt = truncate(sanitize(responseText || ""))

      const record = (
        code: StructuredFailureCode,
        message: string,
        issues?: StructuredIssue[],
        failureStage: StructuredFailureStage = "transport"
      ) => {
        const diagnostic: StructuredAttemptDiagnostic = {
          attempt,
          code,
          message,
          strategy,
          failureStage,
          maxTokens: currentMaxTokens,
          model: modelName,
          finishReason,
          usage,
          issues,
          excerpt: excerpt || undefined,
        }
        attemptLog.push(diagnostic)
        options.onDiagnostic?.(diagnostic)
        return diagnostic
      }

      if (isRefusal(responseText)) {
        const message = "The model declined to generate this artifact."
        record("refusal", message, undefined, "transport")
        lastFailure = new StructuredOutputError(message, {
          code: "refusal",
          attempts: attempt,
          excerpt,
          diagnostics: {
            code: "refusal",
            attempts: attempt,
            message,
            recovered: false,
            attemptLog,
          },
        })
        throw lastFailure
      }

      if (isTruncatedFinish(finishReason)) {
        const message = "The model stopped at its output token limit."
        record("truncated", message, undefined, "incomplete_json")
        lastFailure = new StructuredOutputError(message, {
          code: "truncated",
          attempts: attempt,
          excerpt,
        })
        currentMaxTokens = Math.min(
          MAX_OUTPUT_TOKENS,
          Math.ceil(currentMaxTokens * 1.35) + 256
        )
        corrections.push(
          "The previous response was cut off at the token limit. Be much more concise and return a complete JSON object."
        )
        continue
      }

      const candidate = extractJsonCandidate(responseText)
      if (!responseText.trim()) {
        const message = "The model returned an empty response."
        record("empty_response", message, undefined, "no_candidate")
        formatFailureCount += 1
        lastFailure = new StructuredOutputError(message, {
          code: "empty_response",
          attempts: attempt,
        })
        corrections.push("Return the full JSON object requested. Do not leave the response empty.")
        continue
      }

      if (!candidate.found || !candidate.complete) {
        const message = candidate.found
          ? "The response was truncated before the JSON was complete."
          : "The response was not valid JSON."
        const code = candidate.found ? "truncated" : "invalid_json"
        record(
          code,
          message,
          undefined,
          candidate.found ? "incomplete_json" : "no_candidate"
        )
        if (code === "invalid_json") formatFailureCount += 1
        lastFailure = new StructuredOutputError(message, {
          code,
          attempts: attempt,
          excerpt,
        })
        if (code === "truncated") {
          currentMaxTokens = Math.min(
            MAX_OUTPUT_TOKENS,
            Math.ceil(currentMaxTokens * 1.35) + 256
          )
        }
        corrections.push(
          correctionMessage(
            code,
            message,
            [],
            shape,
            code === "truncated" ? "" : truncate(excerpt, 600)
          )
        )
        continue
      }

      let raw: unknown
      try {
        raw = JSON.parse(candidate.json)
      } catch (error) {
        const message = "The response was not valid JSON."
        record("invalid_json", message, undefined, "parse_error")
        formatFailureCount += 1
        lastFailure = new StructuredOutputError(message, {
          code: "invalid_json",
          attempts: attempt,
          excerpt,
          cause: error,
        })
        corrections.push(
          correctionMessage("invalid_json", message, [], shape, truncate(excerpt, 600))
        )
        continue
      }

      let normalized: unknown = raw
      if (options.normalize) {
        try {
          normalized = options.normalize(raw)
        } catch (error) {
          const message = `The generated data could not be normalized: ${errorMessage(error)}`
          record("schema_mismatch", message, undefined, "normalization")
          lastFailure = new StructuredOutputError(message, {
            code: "schema_mismatch",
            attempts: attempt,
            excerpt,
            cause: error,
          })
          corrections.push(correctionMessage("schema_mismatch", message, [], shape, ""))
          continue
        }
      }

      const parsed = schema.safeParse(normalized)
      if (parsed.success) return parsed.data

      const issues = zodIssues(parsed.error)
      const message = `Structured output did not match the required shape: ${
        issues[0]?.message ?? "unknown validation error"
      }.`
      record("schema_mismatch", message, issues, "validation")
      lastFailure = new StructuredOutputError(message, {
        code: "schema_mismatch",
        attempts: attempt,
        issues,
        excerpt,
      })
      corrections.push(correctionMessage("schema_mismatch", message, issues, shape, truncate(excerpt, 600)))
    } catch (error) {
      if (error instanceof StructuredOutputError) throw error

      const classification: ErrorClass = classifyError(error)
      const message =
        classification.code === "rate_limited"
          ? "The model provider is rate limiting requests."
          : classification.code === "provider_overload"
            ? "The model provider is busy."
            : classification.code === "provider_timeout"
              ? "The model provider timed out."
              : classification.code === "unsupported_parameter"
                ? "The model does not support this structured-output parameter."
                : `The model request failed: ${errorMessage(error)}`
      const diagnostic: StructuredAttemptDiagnostic = {
        attempt,
        code: classification.code,
        message,
        strategy,
        failureStage: "transport",
        maxTokens: currentMaxTokens,
        model: modelName,
        finishReason,
        excerpt: truncate(sanitize(responseText || errorMessage(error))),
      }
      attemptLog.push(diagnostic)
      options.onDiagnostic?.(diagnostic)

      lastFailure = new StructuredOutputError(message, {
        code: classification.code,
        attempts: attempt,
        excerpt: diagnostic.excerpt,
        cause: error,
        diagnostics: {
          code: classification.code,
          attempts: attempt,
          message,
          recovered: false,
          attemptLog,
        },
      })

      if (!classification.retryable) throw lastFailure

      if (classification.switchToJson) {
        if (strategy === "tool") {
          strategy = "json"
          corrections.push(
            "Return one plain JSON object only. Do not use tool calls or markdown fences."
          )
        } else {
          // Already in fallback mode: do not replay unsupported parameters.
          classification.code = "permanent_error"
          classification.retryable = false
        }
      }

      const delay =
        classification.retryAfterMs ??
        Math.min(MAX_RETRY_DELAY_MS, (options.retryDelayMs ?? 250) * 2 ** (attempt - 1))
      try {
        await sleep(delay, options.signal)
      } catch {
        throw new StructuredOutputError("Generation was stopped.", {
          code: "aborted",
          attempts: attempt,
          cause: error,
          diagnostics: {
            code: "aborted",
            attempts: attempt,
            message: "Generation was stopped.",
            recovered: false,
            attemptLog,
          },
        })
      }
      continue
    }

  }

  const code = lastFailure?.code ?? "budget_exhausted"
  const message = lastFailure?.message ?? "Structured generation exhausted its retry budget."
  throw new StructuredOutputError(message, {
    code,
    attempts: maxAttempts,
    issues: lastFailure?.issues,
    excerpt: lastFailure?.excerpt,
    cause: lastFailure,
    diagnostics: {
      code,
      attempts: maxAttempts,
      message,
      recovered: false,
      attemptLog,
    },
  })
}



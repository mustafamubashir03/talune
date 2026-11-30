/**
 * Centralized embedding service.
 *
 * One service instance per process wraps the Voyage embedding API with:
 *  * token-aware batching (many chunks per request, never one request per
 *    chunk unless the chunk is huge)
 *  * a shared rate limiter (RPM + TPM) across all ingestion jobs
 *  * retries with exponential backoff + jitter for temporary failures
 *  * Retry-After honoring for HTTP 429
 *  * abort / cancellation support
 *  * usage stats for developer diagnostics
 *
 * Provider details (model, dimensions, endpoint, key) come from config so the
 * provider stays behind a clean abstraction. This service intentionally does
 * not know about chunks, sources, Pinecone, or jobs — it only embeds arrays
 * of text.
 */

import { embeddingConfig, type EmbeddingConfig } from "./config"
import { EmbeddingRateLimiter } from "./rate-limiter"
import { estimateBatchTokens, planBatches } from "./batch"

const FETCH_TIMEOUT_MS = 60_000

export type EmbeddingInputType = "document" | "query"

export type EmbeddingResult = {
  embeddings: number[][]
  usage?: { totalTokens: number }
}

export type EmbeddingProgress = {
  batchIndex: number
  totalBatches: number
  completedChunks: number
  totalChunks: number
  estimatedTokens: number
}

export class PermanentEmbeddingError extends Error {
  readonly kind = "permanent"
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = "PermanentEmbeddingError"
  }
}

export class TransientEmbeddingError extends Error {
  readonly kind = "transient"
  retryAfter?: number
  constructor(message: string, retryAfter?: number, readonly status?: number) {
    super(message)
    this.name = "TransientEmbeddingError"
    this.retryAfter = retryAfter
  }
}

export class AbortEmbeddingError extends Error {
  readonly kind = "abort"
  constructor() {
    super("Aborted")
    this.name = "AbortEmbeddingError"
  }
}

function isPermanentStatus(status: number): boolean {
  return status === 400 || status === 401 || status === 403 || status === 422
}

function isTransientStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 429 || status >= 500
}

function parseRetryAfter(headers: Headers, fallbackSeconds?: number): number | undefined {
  const raw = headers.get("retry-after")
  if (!raw) return fallbackSeconds
  const seconds = Number(raw)
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined
}

function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    const abort = () => {
      clearTimeout(timer)
      reject(new AbortEmbeddingError())
    }
    signal?.addEventListener("abort", abort, { once: true })
  })
}

export class EmbeddingService {
  private config: EmbeddingConfig
  private limiter: EmbeddingRateLimiter
  private stats: EmbeddingUsageStats
  private static instance: EmbeddingService | null = null

  private constructor() {
    this.config = embeddingConfig()
    this.limiter = new EmbeddingRateLimiter({
      rpm: this.config.rpm,
      tpm: this.config.tpm,
      maxConcurrency: this.config.maxConcurrency,
    })
    this.stats = {
      requests: 0,
      totalTokens: 0,
      rateLimitedResponses: 0,
      retries: 0,
    }
  }

  static shared(): EmbeddingService {
    if (!EmbeddingService.instance) {
      EmbeddingService.instance = new EmbeddingService()
    }
    return EmbeddingService.instance
  }

  snapshot() {
    return {
      config: {
        provider: this.config.provider,
        model: this.config.model,
        dimensions: this.config.dimensions,
        basePath: this.config.basePath,
        rpm: this.config.rpm,
        tpm: this.config.tpm,
        maxConcurrency: this.config.maxConcurrency,
        maxRetries: this.config.maxRetries,
        maxTextChars: this.config.maxTextChars,
      },
      limiter: this.limiter.snapshot(),
      stats: this.stats,
      hasApiKey: Boolean(this.config.apiKey),
    }
  }

  /** Embed one batch of texts with retries. */
  async embedBatch(
    texts: string[],
    inputType: EmbeddingInputType,
    signal?: AbortSignal
  ): Promise<EmbeddingResult> {
    if (texts.length === 0) return { embeddings: [] }
    if (!this.config.apiKey) {
      throw new PermanentEmbeddingError(
        "Embedding provider API key is not configured."
      )
    }

    const body = JSON.stringify({
      model: this.config.model,
      input: texts,
      input_type: inputType,
    })

    let lastError: Error | null = null

    for (let attempt = 0; attempt <= this.config.maxRetries; attempt++) {
      if (signal?.aborted) throw new AbortEmbeddingError()

      const controller = new AbortController()
      const timeoutId = setTimeout(
        () => controller.abort(),
        FETCH_TIMEOUT_MS
      )
      const combinedSignal: AbortSignal | undefined =
        signal && controller.signal
          ? (() => {
              const ac = new AbortController()
              const unbind = () => {
                signal.removeEventListener("abort", onAbort)
                controller.signal.removeEventListener("abort", onAbort)
              }
              const onAbort = () => {
                ac.abort()
                unbind()
              }
              signal.addEventListener("abort", onAbort, { once: true })
              controller.signal.addEventListener("abort", onAbort, { once: true })
              return ac.signal
            })()
          : controller.signal

      let acquired = false
      try {
        this.stats.requests += 1
        await this.limiter.acquire(estimateBatchTokens(texts, this.config.charsPerToken), combinedSignal)
        acquired = true

        const response = await fetch(`${this.config.basePath}/embeddings`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.config.apiKey}`,
          },
          body,
          signal: combinedSignal,
        })

        if (response.ok) {
          const json = (await response.json()) as {
            data?: Array<{ embedding?: number[] }>
            usage?: { total_tokens?: number }
          }
          const embeddings = (json.data ?? []).map((item) => item.embedding ?? [])
          if (embeddings.length !== texts.length) {
            throw new PermanentEmbeddingError(
              `Embedding provider returned ${embeddings.length} embeddings for ${texts.length} inputs.`,
              response.status
            )
          }
          if (json.usage?.total_tokens) {
            this.stats.totalTokens += Number(json.usage.total_tokens)
          }
          return {
            embeddings,
            usage: json.usage?.total_tokens
              ? { totalTokens: Number(json.usage.total_tokens) }
              : undefined,
          }
        }

        const retryAfter = parseRetryAfter(
          response.headers,
          this.backoffSeconds(attempt)
        )

        if (response.status === 429) {
          this.stats.rateLimitedResponses += 1
          this.limiter.noteRateLimit(retryAfter)
          lastError = new TransientEmbeddingError(
            `Embedding provider rate-limited (HTTP 429).`,
            retryAfter,
            response.status
          )
        } else if (isPermanentStatus(response.status)) {
          const text = await response.text().catch(() => "")
          throw new PermanentEmbeddingError(
            `Embedding provider rejected the request (HTTP ${response.status}). ${text.slice(0, 200)}`,
            response.status
          )
        } else if (isTransientStatus(response.status)) {
          lastError = new TransientEmbeddingError(
            `Embedding provider error (HTTP ${response.status}).`,
            retryAfter,
            response.status
          )
        } else {
          const text = await response.text().catch(() => "")
          throw new PermanentEmbeddingError(
            `Unexpected embedding provider response (HTTP ${response.status}). ${text.slice(0, 200)}`,
            response.status
          )
        }
      } catch (error) {
        if (error instanceof AbortEmbeddingError) throw error
        if (error instanceof PermanentEmbeddingError) throw error
        if (error instanceof TransientEmbeddingError) {
          lastError = error
        } else if (error instanceof Error) {
          // Network error, DNS, connection refused, etc. — transient.
          lastError = new TransientEmbeddingError(
            `Embedding request failed: ${error.message}`,
            undefined,
            undefined
          )
        } else {
          lastError = new Error(String(error))
        }
        this.stats.retries += 1
      } finally {
        clearTimeout(timeoutId)
        // Every successful acquire must free its concurrency slot, including
        // failed attempts; otherwise the next batch waits forever at concurrency 1.
        if (acquired) this.limiter.release()
      }

      if (signal?.aborted) throw new AbortEmbeddingError()

      if (lastError instanceof TransientEmbeddingError && attempt < this.config.maxRetries) {
        const delay = this.retryDelayMs(attempt, lastError.retryAfter)
        await sleepMs(delay, signal)
        continue
      }

      break
    }

    throw lastError ?? new TransientEmbeddingError("Embedding request failed after retries.")
  }

  /**
   * Embed many texts in order, split into efficient batches and paced by the
   * shared rate limiter. Results are returned in the same order as `texts`.
   *
   * `onProgress` is called after every successfully embedded batch.
   */
  async embedAll(
    texts: string[],
    inputType: EmbeddingInputType,
    options: {
      signal?: AbortSignal
      onProgress?: (progress: EmbeddingProgress) => void
    } = {}
  ): Promise<EmbeddingResult> {
    const { signal, onProgress } = options
    const plan = planBatches(texts, {
      maxInputsPerRequest: this.config.maxInputsPerRequest,
      maxTokensPerRequest: this.config.maxTokensPerRequest,
      charsPerToken: this.config.charsPerToken,
    })

    const embeddings: number[][] = new Array(texts.length)
    let offset = 0

    for (let batchIndex = 0; batchIndex < plan.batches.length; batchIndex++) {
      const batch = plan.batches[batchIndex]!
      if (signal?.aborted) throw new AbortEmbeddingError()

      const result = await this.embedBatch(batch.texts, inputType, signal)

      for (let i = 0; i < batch.texts.length; i++) {
        embeddings[offset + i] = result.embeddings[i] ?? []
      }
      offset += batch.texts.length

      onProgress?.({
        batchIndex,
        totalBatches: plan.batches.length,
        completedChunks: offset,
        totalChunks: texts.length,
        estimatedTokens: batch.estimatedTokens,
      })
    }

    return { embeddings, usage: { totalTokens: this.stats.totalTokens } }
  }

  private backoffSeconds(attempt: number): number {
    return Math.min(
      this.config.baseBackoffMs / 1000 * Math.pow(2, attempt),
      this.config.maxBackoffMs / 1000
    )
  }

  private retryDelayMs(attempt: number, retryAfterSeconds?: number): number {
    if (retryAfterSeconds) return Math.min(retryAfterSeconds * 1000, this.config.maxBackoffMs)
    const base = this.config.baseBackoffMs * Math.pow(2, attempt)
    const jitter = Math.random() * base
    return Math.min(base + jitter, this.config.maxBackoffMs)
  }
}

export type EmbeddingUsageStats = {
  requests: number
  totalTokens: number
  rateLimitedResponses: number
  retries: number
}

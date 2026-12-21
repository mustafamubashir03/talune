import {
  MAX_EXTRACTED_TEXT_LENGTH,
} from "@/lib/sources/constants"

/**
 * Embedding provider configuration.
 *
 * Voyage AI free tier (current project constraint): 3 RPM / 10K TPM until a
 * payment method is added. TaviBook must not assume a paid account — defaults
 * are therefore conservative and every limit is overridable via env so the
 * same code works once limits are raised.
 *
 * All values are read from env with safe defaults. Nothing here requires a
 * payment method or an account upgrade.
 */
export type EmbeddingProvider = "voyage"

export type EmbeddingConfig = {
  provider: EmbeddingProvider
  model: string
  dimensions: number
  basePath: string
  apiKey: string
  // Provider rate limits (requests per minute / tokens per minute).
  rpm: number
  tpm: number
  // Batch construction limits.
  maxInputsPerRequest: number
  maxTokensPerRequest: number
  // How many sources may embed concurrently (shared across the whole process).
  maxConcurrency: number
  // Retry policy for temporary failures (429, 5xx, network, timeouts).
  maxRetries: number
  baseBackoffMs: number
  maxBackoffMs: number
  // Diagnostic ceiling reported to operators. It is deliberately NOT applied
  // before chunking: long sources are split into sections/chunks and indexed.
  // Actual input limits are enforced per embedding request by the fields above.
  maxTextChars: number
  // Token estimation: Voyage uses sentence-piece style tokenization; chars/4
  // is a conservative estimate with headroom for multi-byte text.
  charsPerToken: number
}

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function embeddingConfig(): EmbeddingConfig {
  const configuredEndpoint = process.env.EMBEDDING_MODEL_END_POINT?.trim()
  const voyageKey = process.env.VOYAGE_API_KEY?.trim()
  const endpointKey = process.env.EMBEDDING_MODEL_API_KEY?.trim()
  const apiKey = endpointKey ?? voyageKey

  let basePath = ""
  if (configuredEndpoint) {
    basePath = configuredEndpoint
      .replace(/^https?:\/\//, "")
      .replace(/\/+$/, "")
    basePath = basePath.endsWith("/v1")
      ? `https://${basePath}`
      : `https://${basePath}/v1`
  } else if (voyageKey) {
    basePath = process.env.VOYAGE_API_BASE_PATH?.trim() ?? "https://api.voyageai.com/v1"
  }

  return {
    provider: "voyage",
    model: process.env.EMBEDDING_MODEL?.trim() ?? "voyage-4-large",
    dimensions: envNumber("EMBEDDING_DIMENSIONS", 1024),
    basePath,
    apiKey: apiKey ?? "",
    // Free-tier-safe defaults. Override with env after adding a payment method.
    rpm: envNumber("EMBEDDING_RPM", 3),
    tpm: envNumber("EMBEDDING_TPM", 10_000),
    maxInputsPerRequest: envNumber("EMBEDDING_MAX_INPUTS_PER_REQUEST", 256),
    maxTokensPerRequest: envNumber("EMBEDDING_MAX_TOKENS_PER_REQUEST", 120_000),
    maxConcurrency: envNumber("EMBEDDING_MAX_CONCURRENCY", 1),
    maxRetries: envNumber("EMBEDDING_MAX_RETRIES", 8),
    baseBackoffMs: envNumber("EMBEDDING_BASE_BACKOFF_MS", 1_000),
    maxBackoffMs: envNumber("EMBEDDING_MAX_BACKOFF_MS", 30_000),
    maxTextChars: envNumber("EMBEDDING_MAX_TEXT_CHARS", MAX_EXTRACTED_TEXT_LENGTH),
    charsPerToken: envNumber("EMBEDDING_CHARS_PER_TOKEN", 4),
  }
}

export type EmbeddingUsageStats = {
  requests: number
  totalTokens: number
  rateLimitedResponses: number
  retries: number
  lastError?: string
}

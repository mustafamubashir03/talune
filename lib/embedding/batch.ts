/**
 * Token-aware batch construction for embedding requests.
 *
 * Splits a list of texts into batches that respect the provider's maximum
 * input count per request and maximum tokens per request, while estimating
 * token consumption so TPM budgets are never exceeded by a single batch.
 *
 * Token counts are estimates (chars / charsPerToken). Voyage does not publish
 * a public tokenizer, so this is deliberately conservative.
 */
export type TextBatch = {
  texts: string[]
  estimatedTokens: number
}

export type BatchOptions = {
  maxInputsPerRequest: number
  maxTokensPerRequest: number
  charsPerToken: number
}

/** Estimate tokens for a string (conservative: rounds up). */
export function estimateTokens(text: string, charsPerToken: number): number {
  if (!text) return 0
  return Math.ceil(text.length / Math.max(1, charsPerToken))
}

/** Estimate tokens for an array of strings. */
export function estimateBatchTokens(texts: string[], charsPerToken: number): number {
  return texts.reduce((sum, text) => sum + estimateTokens(text, charsPerToken), 0)
}

/**
 * Split texts into batches. Order is preserved. Each batch:
 *  * contains at most `maxInputsPerRequest` texts
 *  * totals at most `maxTokensPerRequest` estimated tokens
 *  * never splits an individual text (oversized texts form their own batch,
 *    even if they exceed maxTokensPerRequest — the provider will reject
 *    those as permanent errors, which is correct behavior)
 */
export function buildBatches(
  texts: string[],
  options: BatchOptions
): TextBatch[] {
  const { maxInputsPerRequest, maxTokensPerRequest, charsPerToken } = options
  const batches: TextBatch[] = []
  let current: string[] = []
  let currentTokens = 0

  for (const text of texts) {
    const tokens = estimateTokens(text, charsPerToken)

    const wouldExceedInputs = current.length >= maxInputsPerRequest
    const wouldExceedTokens =
      current.length > 0 && currentTokens + tokens > maxTokensPerRequest

    if (wouldExceedInputs || wouldExceedTokens) {
      batches.push({ texts: [...current], estimatedTokens: currentTokens })
      current = []
      currentTokens = 0
    }

    current.push(text)
    currentTokens += tokens
  }

  if (current.length > 0) {
    batches.push({ texts: [...current], estimatedTokens: currentTokens })
  }

  return batches
}

export type BatchPlan = {
  batches: TextBatch[]
  totalTexts: number
  totalEstimatedTokens: number
}

export function planBatches(
  texts: string[],
  options: BatchOptions
): BatchPlan {
  const batches = buildBatches(texts, options)
  return {
    batches,
    totalTexts: texts.length,
    totalEstimatedTokens: batches.reduce(
      (sum, batch) => sum + batch.estimatedTokens,
      0
    ),
  }
}

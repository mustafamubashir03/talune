/**
 * Shared rate limiter for the embedding provider.
 *
 * Two token buckets:
 *  * requests per minute (RPM) — one token per API request
 *  * tokens per minute (TPM)   — one token per estimated input token
 *
 * All ingestion jobs in this process share a single limiter instance, so
 * concurrent source ingestion can never exceed the provider budget, no matter
 * how many sources or workers are active at once.
 *
 * Behavior:
 *  * `acquire(tokens)` reserves capacity and resolves only when both buckets
 *    can afford it. Waiters are served FIFO.
 *  * A concurrency cap bounds how many requests are in flight at once.
 *  * `noteRateLimit(retryAfter)` pauses all new acquisitions until the
 *    provider's `Retry-After` (seconds) elapses, or a short backoff when the
 *    header is absent.
 *  * `release()` frees one in-flight slot after a request finishes.
 */
export type RateLimiterOptions = {
  rpm: number
  tpm: number
  maxConcurrency: number
}

class TokenBucket {
  tokens: number
  lastRefillMs: number

  constructor(capacity: number, refillPerSecond: number, startFull = true) {
    this.tokens = startFull ? capacity : 0
    this.lastRefillMs = Date.now()
    this.capacity = capacity
    this.refillPerSecond = refillPerSecond
  }

  readonly capacity: number
  readonly refillPerSecond: number

  refill() {
    const now = Date.now()
    const elapsed = (now - this.lastRefillMs) / 1000
    this.lastRefillMs = now
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerSecond)
  }

  tryConsume(amount: number): boolean {
    this.refill()
    if (this.tokens >= amount) {
      this.tokens -= amount
      return true
    }
    return false
  }

  waitSeconds(amount: number): number {
    this.refill()
    if (this.tokens >= amount) return 0
    return (amount - this.tokens) / this.refillPerSecond
  }
}

export type RateLimitSnapshot = {
  rpm: number
  tpm: number
  maxConcurrency: number
  inFlight: number
  pausedUntil: number
  queued: number
  requestTokensAvailable: number
  tokenTokensAvailable: number
}

export class EmbeddingRateLimiter {
  private requestBucket: TokenBucket
  private tokenBucket: TokenBucket
  private concurrency: number
  private inFlight = 0
  private pausedUntil = 0
  private waiters: Array<{
    tokens: number
    resolve: () => void
    reject: (e: Error) => void
    aborted: boolean
    signal?: AbortSignal
  }> = []
  private processing = false

  constructor(options: RateLimiterOptions) {
    this.requestBucket = new TokenBucket(options.rpm, options.rpm / 60, true)
    this.tokenBucket = new TokenBucket(options.tpm, options.tpm / 60, true)
    this.concurrency = Math.max(1, options.maxConcurrency)
  }

  snapshot(): RateLimitSnapshot {
    this.refillBuckets()
    return {
      rpm: this.requestBucket.capacity,
      tpm: this.tokenBucket.capacity,
      maxConcurrency: this.concurrency,
      inFlight: this.inFlight,
      pausedUntil: this.pausedUntil,
      queued: this.waiters.length,
      requestTokensAvailable: Math.floor(this.requestBucket.tokens),
      tokenTokensAvailable: Math.floor(this.tokenBucket.tokens),
    }
  }

  /**
   * Reserve capacity for a request of `tokens` estimated input tokens.
   * Resolves when the request may proceed; rejects on abort.
   */
  async acquire(tokens: number, signal?: AbortSignal): Promise<void> {
    const cap = Math.min(tokens, this.tokenBucket.capacity)

    if (signal?.aborted) throw new AbortError("Aborted")

    this.refillBuckets()
    if (
      this.inFlight < this.concurrency &&
      Date.now() >= this.pausedUntil &&
      this.requestBucket.tryConsume(1) &&
      this.tokenBucket.tryConsume(cap)
    ) {
      this.inFlight += 1
      return
    }

    return new Promise((resolve, reject) => {
      const entry: {
        tokens: number
        resolve: () => void
        reject: (e: Error) => void
        aborted: boolean
        signal?: AbortSignal
      } = { tokens, resolve, reject, aborted: false, signal }
      const onAbort = () => {
        entry.aborted = true
        entry.reject(new AbortError("Aborted"))
      }
      signal?.addEventListener("abort", onAbort, { once: true })
      this.waiters.push(entry)
      this.drain().catch(() => {
        // Drain failures are non-fatal; individual waiters reject themselves.
      })
    })
  }

  /** Call after a request finishes (success or failure). */
  release() {
    if (this.inFlight > 0) this.inFlight -= 1
    void this.drain()
  }

  /**
   * Record a provider rate-limit (429). Pauses new acquisitions until
   * `retryAfter` (seconds, from the Retry-After header) elapses, or a short
   * backoff when the header is absent.
   */
  noteRateLimit(retryAfter?: number) {
    const delayMs = retryAfter ? Math.max(0, retryAfter) * 1000 : 5_000
    this.pausedUntil = Date.now() + delayMs
    void this.drain()
  }

  private refillBuckets() {
    this.requestBucket.refill()
    this.tokenBucket.refill()
  }

  private async drain() {
    if (this.processing) return
    this.processing = true
    try {
      while (this.waiters.length > 0) {
        const head = this.waiters[0]
        if (!head) break
        if (head.aborted || head.signal?.aborted) {
          this.waiters.shift()
          head.reject(new AbortError("Aborted"))
          continue
        }

        const now = Date.now()
        if (now < this.pausedUntil || this.inFlight >= this.concurrency) {
          await this.sleep(Math.min(500, Math.max(50, this.pausedUntil - now)))
          continue
        }

        this.refillBuckets()
        const cap = Math.min(head.tokens, this.tokenBucket.capacity)
        if (this.requestBucket.tryConsume(1) && this.tokenBucket.tryConsume(cap)) {
          this.waiters.shift()
          this.inFlight += 1
          head.resolve()
          continue
        }

        // Not enough capacity yet; sleep until the nearest bucket can help,
        // capped so we re-check the paused/concurrency state regularly.
        const sleepMs = Math.min(
          5_000,
          Math.max(
            100,
            Math.ceil(
              Math.max(
                this.requestBucket.waitSeconds(1),
                this.tokenBucket.waitSeconds(cap)
              ) * 1000
            )
          )
        )
        await this.sleep(sleepMs)
      }
    } finally {
      this.processing = false
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms))
  }
}

class AbortError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AbortError"
  }
}

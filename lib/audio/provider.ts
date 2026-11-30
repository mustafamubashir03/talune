/**
 * Hosted speech-provider abstraction. The selected default provider is
 * `openrouter-tts`, using OpenRouter's documented `POST /audio/speech`
 * endpoint (https://openrouter.ai/docs) with `hexgrad/kokoro-82m`
 * (open-weight, multilingual, no self-hosting; see docs/feature-providers.md
 * for free-tier/pricing research). A clean second-provider path exists by
 * implementing `SpeechProvider`.
 */

export type SpeechAudioFormat = "mp3" | "wav" | "pcm"

export type SpeechSynthesisInput = {
  text: string
  voice?: string
  speed?: number
  /** BCP-47 language hint; provider support varies. */
  language?: string
  format?: SpeechAudioFormat
  /** Natural-language delivery instructions where supported. */
  instructions?: string
  signal?: AbortSignal
}

export type SpeechSynthesisResult = {
  audio: Buffer
  contentType: string
  durationSeconds?: number
}

export type SpeechProviderCapabilities = {
  /** Multiple distinct voices. */
  voices: string[]
  formats: SpeechAudioFormat[]
  /** Provider-side multi-speaker dialogue in a single call. */
  nativeDialogue: boolean
  /** Streaming synthesis. */
  streaming: boolean
  maxCharsPerRequest: number
  /** Honest note about free tier/quota. */
  quotaNote: string
}

export interface SpeechProvider {
  readonly id: string
  readonly displayName: string
  readonly capabilities: SpeechProviderCapabilities
  /** Whether the provider is configured (keys present). */
  isAvailable(): boolean
  synthesize(input: SpeechSynthesisInput): Promise<SpeechSynthesisResult>
}

export const DEFAULT_TTS_MODEL = "hexgrad/kokoro-82m"
export const DEFAULT_TTS_PROVIDER = "openrouter-tts"

export class SpeechProviderUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "SpeechProviderUnavailableError"
  }
}

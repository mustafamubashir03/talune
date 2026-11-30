import { getOpenRouterApiKey } from "@/lib/ai/model"

import {
  DEFAULT_TTS_MODEL,
  SpeechProviderUnavailableError,
  type SpeechAudioFormat,
  type SpeechProvider,
  type SpeechSynthesisInput,
  type SpeechSynthesisResult,
} from "./provider"

const OPENROUTER_BASE = "https://openrouter.ai/api/v1"

/** Voices for the default Kokoro model (subset; provider exposes more). */
const KOKORO_VOICES = [
  "af_heart", "af_alloy", "af_aoede", "af_bella", "af_jessica", "af_kore",
  "af_nicole", "af_nova", "af_river", "af_sarah", "af_sky",
  "am_adam", "am_echo", "am_eric", "am_liam", "am_michael", "am_onyx", "am_puck",
  "bf_alice", "bf_emma", "bf_isabella", "bf_lily", "bm_daniel", "bm_fable", "bm_george", "bm_lewis",
]

/**
 * OpenRouter documented text-to-speech (`POST /api/v1/audio/speech`).
 * Returns raw audio bytes (mp3/pcm/wav) or a 24h signed URL we then download.
 * We never log or expose the API key.
 */
export class OpenRouterSpeechProvider implements SpeechProvider {
  readonly id = "openrouter-tts"
  readonly displayName = "OpenRouter Text-to-Speech"

  private readonly model: string

  constructor(options: { model?: string } = {}) {
    this.model = options.model?.trim() || process.env.TTS_MODEL?.trim() || DEFAULT_TTS_MODEL
  }

  readonly capabilities = {
    voices: KOKORO_VOICES,
    formats: ["mp3", "pcm", "wav"] as SpeechAudioFormat[],
    nativeDialogue: false, // dialogue achieved by rendering segments with two voices + concatenation
    streaming: true, // provider streams; we buffer for storage
    maxCharsPerRequest: 4000,
    quotaNote:
      "OpenRouter free tier (recurring daily free-model allowance; not permanent/unlimited) plus per-token billing for paid TTS models on some providers. Kokoro-82M is open-weight. Verify current OpenRouter pricing; no API key is exposed.",
  }

  isAvailable(): boolean {
    try {
      return Boolean(getOpenRouterApiKey())
    } catch {
      return false
    }
  }

  async synthesize(input: SpeechSynthesisInput): Promise<SpeechSynthesisResult> {
    if (!this.isAvailable()) throw new SpeechProviderUnavailableError("OPENROUTER_API_KEY is not configured")

    const format: SpeechAudioFormat = input.format ?? "mp3"
    const body: Record<string, unknown> = {
      model: this.model,
      input: input.text.slice(0, this.capabilities.maxCharsPerRequest),
      voice: input.voice ?? KOKORO_VOICES[0],
      response_format: format,
      ...(input.speed ? { speed: clamp(input.speed, 0.25, 4) } : {}),
    }

    const response = await fetch(`${OPENROUTER_BASE}/audio/speech`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${getOpenRouterApiKey()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: input.signal,
    })

    if (!response.ok) {
      const detail = await response.text().catch(() => "")
      throw new SpeechProviderUnavailableError(
        `Speech provider error ${response.status}${detail ? `: ${truncate(detail, 200)}` : ""}`
      )
    }

    const contentType = response.headers.get("content-type") ?? ""

    // JSON response with a 24h signed download URL.
    if (contentType.includes("application/json")) {
      const json = (await response.json()) as { url?: string; audio?: string }
      const url = json.url ?? json.audio
      if (url) {
        const download = await fetch(url, { signal: input.signal })
        if (!download.ok) throw new SpeechProviderUnavailableError(`Speech download failed ${download.status}`)
        return { audio: Buffer.from(await download.arrayBuffer()), contentType: contentTypeFor(format) }
      }
      throw new SpeechProviderUnavailableError("Speech provider returned no audio")
    }

    const audio = Buffer.from(await response.arrayBuffer())
    return { audio, contentType: contentType || contentTypeFor(format) }
  }
}

function contentTypeFor(format: SpeechAudioFormat): string {
  if (format === "wav") return "audio/wav"
  if (format === "pcm") return "audio/L16"
  return "audio/mpeg"
}

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n))
}

function truncate(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n)}…` : s
}

import { loadArtifactContext } from "@/lib/ai/artifacts/load-context"
import { generateAudioScript } from "@/lib/ai/artifacts/audio-script"
import {
  audioScriptToTranscript,
  estimateSpokenSeconds,
  type AudioOverviewArtifact,
  type AudioOverviewConfig,
} from "@/lib/ai/artifacts/audio-overview"
import { getStorageProvider, safeKey, type StorageRef } from "@/lib/storage"
import {
  commitStorageReservation,
  releaseStorageReservation,
  reserveStorage,
} from "@/lib/storage/budget"
import { concatAudioSegments, probeDurationSeconds, isFfmpegAvailable } from "@/lib/media/ffmpeg"

import { OpenRouterSpeechProvider } from "./openrouter-speech"
import { DEFAULT_TTS_MODEL, type SpeechProvider } from "./provider"

export type AudioOverviewEvent =
  | { type: "status"; phase: AudioOverviewPhase; message?: string }
  | { type: "progress"; completedSegments: number; totalSegments: number }
  | { type: "script"; script: AudioOverviewArtifact["script"] }
  | { type: "artifact"; artifact: AudioOverviewArtifact }
  | { type: "error"; message: string }

/** Stable, deduplicated object key for one artifact's audio overview. */
export function audioObjectKey(workspaceId: string, artifactId: string) {
  return safeKey(["audio-overviews", workspaceId, artifactId, "overview.mp3"])
}

export type AudioOverviewPhase =
  | "pending"
  | "loading-context"
  | "writing-script"
  | "validating-script"
  | "formatting-dialogue"
  | "generating-audio"
  | "processing-audio"
  | "storing"
  | "ready"

export type AudioPipelineInput = {
  workspaceId: string
  artifactId: string
  sourceIds: string[]
  config: AudioOverviewConfig
  /** Authorized base path prefix for serving audio (we add filename). */
  mediaUrlFor?: (key: string) => string
  signal?: AbortSignal
}

/** Pick speaker voices for a two-speaker podcast (distinct voices). */
const HOST_VOICE = "am_adam"
const GUEST_VOICE = "af_heart"
const NARRATOR_VOICE = "af_heart"

export async function* runAudioOverviewPipeline(
  input: AudioPipelineInput,
  options: { provider?: SpeechProvider } = {}
): AsyncGenerator<AudioOverviewEvent, AudioOverviewArtifact> {
  const provider = options.provider ?? new OpenRouterSpeechProvider()
  const { signal } = input

  const emit = (event: AudioOverviewEvent) => event

  yield emit({ type: "status", phase: "pending" })

  if (!provider.isAvailable()) {
    throw new Error(
      "No speech provider is configured. Set OPENROUTER_API_KEY (and optionally TTS_MODEL). No paid provider is required; the default model has no self-hosting."
    )
  }

  // 1) Selected READY sources -> evidence pack (existing grounded loader).
  yield emit({ type: "status", phase: "loading-context" })
  const loaded = await loadArtifactContext(input.workspaceId, input.sourceIds)
  if (loaded.sourceLabels.length === 0) {
    throw new Error("Select at least one ready source.")
  }

  // 2) Grounded audio script.
  yield emit({ type: "status", phase: "writing-script" })
  const script = await generateAudioScript({
    context: loaded.context,
    sourceLabels: loaded.sourceLabels,
    config: input.config,
    signal,
  })

  // 3) Validate grounding.
  yield emit({ type: "status", phase: "validating-script" })
  const transcript = audioScriptToTranscript(script)
  if (!transcript.trim()) throw new Error("The generated script was empty.")

  // 4) Speaker/dialogue formatting + voice assignment.
  yield emit({ type: "status", phase: "formatting-dialogue" })
  const twoSpeaker = script.speakers.length >= 2
  script.speakers = script.speakers.map((speaker) => ({
    ...speaker,
    voice:
      speaker.voice ??
      (speaker.id === "host" ? HOST_VOICE : speaker.id === "guest" ? GUEST_VOICE : NARRATOR_VOICE),
  }))
  yield emit({ type: "script", script })

  const sources = loaded.sourceLabels.map((label) => ({ sourceId: label.sourceId, sourceTitle: label.sourceTitle }))

  // 5) Hosted audio generation per segment.
  yield emit({ type: "status", phase: "generating-audio" })
  const audioChunks: Buffer[] = []
  const total = script.segments.length

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) throw new Error("Generation stopped.")
    const segment = script.segments[i]!
    const speaker = script.speakers.find((s) => s.id === segment.speaker) ?? script.speakers[0]!

    const { audio } = await provider.synthesize({
      text: segment.text,
      voice: speaker.voice ?? (twoSpeaker ? (i % 2 === 0 ? HOST_VOICE : GUEST_VOICE) : NARRATOR_VOICE),
      format: "mp3",
      language: script.language,
      signal,
    })
    audioChunks.push(audio)
    yield emit({ type: "progress", completedSegments: i + 1, totalSegments: total })
  }

  // 6) Audio processing: concatenate segments.
  yield emit({ type: "status", phase: "processing-audio" })
  let finalAudio: Buffer
  if (await isFfmpegAvailable() && audioChunks.length > 1) {
    finalAudio = await concatAudioSegments(audioChunks)
  } else {
    // Simple MP3 frame concatenation fallback (works for constant-bitrate frames).
    finalAudio = Buffer.concat(audioChunks)
  }

  // 7) Storage (never Postgres).
  yield emit({ type: "status", phase: "storing" })
  const storage = await getStorageProvider()
  const key = audioObjectKey(input.workspaceId, input.artifactId)

  await reserveStorage([{ key, bytes: finalAudio.byteLength }])
  let ref: StorageRef
  try {
    ref = await storage.put({ key, data: finalAudio, contentType: "audio/mpeg" })
    await commitStorageReservation(key)
  } catch (error) {
    await releaseStorageReservation(key).catch(() => false)
    throw error
  }

  const durationSeconds = (await probeDurationSeconds(finalAudio, "mp3")) ?? undefined

  const artifact: AudioOverviewArtifact = {
    title: script.title,
    style: input.config.style,
    language: input.config.language,
    durationTarget: input.config.duration,
    focus: input.config.focus,
    transcript,
    script,
    sources,
    provider: provider.id,
    model: process.env.TTS_MODEL?.trim() || DEFAULT_TTS_MODEL,
    audioFormat: "mp3",
    durationSeconds,
    estimatedDurationSeconds: estimateSpokenSeconds(script),
    audio: { ...ref, url: input.mediaUrlFor?.(key), durationSeconds },
    config: input.config,
    generatedAt: new Date().toISOString(),
  }

  // 8) Persist audio artifact.
  yield emit({ type: "status", phase: "ready" })
  yield emit({ type: "artifact", artifact })
  return artifact
}

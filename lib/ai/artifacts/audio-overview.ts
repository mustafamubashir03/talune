import { z } from "zod"

/**
 * Audio-overview artifact model.
 *
 * A grounded, spoken educational overview. Script and transcript are persisted;
 * the rendered binary lives in object/file storage (never in Postgres) and is
 * referenced by `audio`. Generation status is tracked on the artifact row.
 */

export const AUDIO_OVERVIEW_STYLES = [
  "conversational", // two-speaker podcast
  "lecture", // single-speaker
  "concise", // short overview
  "detailed", // in-depth discussion
  "exam-revision", // revision focus
  "topic-explanation", // topic-specific explanation
] as const

export const audioOverviewStyleSchema = z.enum(AUDIO_OVERVIEW_STYLES)
export type AudioOverviewStyle = z.infer<typeof audioOverviewStyleSchema>

export const AUDIO_OVERVIEW_DURATIONS = ["short", "medium", "long"] as const
export const audioOverviewDurationSchema = z.enum(AUDIO_OVERVIEW_DURATIONS)
export type AudioOverviewDuration = z.infer<typeof audioOverviewDurationSchema>

/** Rough spoken-word budget per duration target. Not a guarantee. */
export const AUDIO_DURATION_WORDS: Record<AudioOverviewDuration, number> = {
  short: 450, // ~3 minutes
  medium: 900, // ~6 minutes
  long: 1500, // ~10 minutes
}

export const audioOverviewConfigSchema = z.object({
  style: audioOverviewStyleSchema.default("conversational"),
  duration: audioOverviewDurationSchema.default("medium"),
  language: z.string().min(1).max(40).default("English"),
  focus: z.string().max(300).optional(),
})

export type AudioOverviewConfig = z.infer<typeof audioOverviewConfigSchema>

export const audioSpeakerSchema = z.object({
  id: z.string().min(1).max(32),
  name: z.string().min(1).max(60),
  voice: z.string().max(80).optional(),
  role: z.string().max(120).optional(),
})

export const audioScriptSegmentSchema = z.object({
  speaker: z.string().min(1).max(32),
  text: z.string().min(1).max(1200),
  sourceRefs: z.array(z.string().regex(/^S\d+$/)).max(4).default([]),
})

export const audioScriptSchema = z.object({
  title: z.string().min(1).max(160),
  language: z.string().min(1).max(40),
  speakers: z.array(audioSpeakerSchema).min(1).max(2),
  segments: z.array(audioScriptSegmentSchema).min(1).max(200),
})

export type AudioSpeaker = z.infer<typeof audioSpeakerSchema>
export type AudioScriptSegment = z.infer<typeof audioScriptSegmentSchema>
export type AudioScript = z.infer<typeof audioScriptSchema>

/** Structured-output schema for the script-generation call. */
export const audioScriptGenerationSchema = audioScriptSchema

/** Reference to a stored binary. Never embeds binary data. */
export const audioStorageRefSchema = z.object({
  provider: z.string(),
  key: z.string(),
  contentType: z.string(),
  bytes: z.number().int().nonnegative(),
  /** App-relative authorized URL for playback/download. */
  url: z.string().optional(),
  durationSeconds: z.number().nonnegative().optional(),
})

export const audioSourceRefSchema = z.object({
  sourceId: z.string(),
  sourceTitle: z.string(),
})

export const audioOverviewArtifactSchema = z.object({
  title: z.string().min(1).max(160),
  style: audioOverviewStyleSchema,
  language: z.string().min(1).max(40),
  durationTarget: audioOverviewDurationSchema.optional(),
  focus: z.string().max(300).optional(),
  /** Human-readable transcript (speaker-labeled). */
  transcript: z.string(),
  script: audioScriptSchema,
  sources: z.array(audioSourceRefSchema).default([]),
  provider: z.string(),
  model: z.string(),
  audioFormat: z.string().default("mp3"),
  durationSeconds: z.number().nonnegative().optional(),
  /** Approximate spoken length from word count; not a measured duration. */
  estimatedDurationSeconds: z.number().nonnegative().optional(),
  audio: audioStorageRefSchema.nullable().default(null),
  config: audioOverviewConfigSchema.optional(),
  generatedAt: z.string().optional(),
  errorMessage: z.string().nullable().optional(),
})

export type AudioOverviewArtifact = z.infer<typeof audioOverviewArtifactSchema>

export function emptyAudioOverviewArtifact(): AudioOverviewArtifact {
  return {
    title: "Audio overview",
    style: "conversational",
    language: "English",
    transcript: "",
    script: { title: "Audio overview", language: "English", speakers: [], segments: [] },
    sources: [],
    provider: "unknown",
    model: "unknown",
    audioFormat: "mp3",
    audio: null,
  }
}

export function audioScriptToTranscript(script: AudioScript): string {
  const names = new Map(script.speakers.map((s) => [s.id, s.name]))
  return script.segments
    .map((segment) => `${names.get(segment.speaker) ?? segment.speaker}: ${segment.text}`)
    .join("\n\n")
}

/** Rough spoken-seconds estimate (~150 wpm). Not a guarantee. */
export function estimateSpokenSeconds(script: AudioScript): number {
  const words = script.segments.reduce(
    (total, segment) => total + segment.text.split(/\s+/).filter(Boolean).length,
    0
  )
  return Math.round((words / 150) * 60)
}

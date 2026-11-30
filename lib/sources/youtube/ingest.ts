import { SourceKind } from "@/generated/prisma/enums"

import { prisma } from "@/lib/prisma"
import { normalizeExtractedText } from "@/lib/sources/shared"
import { sourceSelect, type ProcessedSource } from "@/lib/sources/process-source"
import { deleteSourceVectors } from "@/lib/ai/vector-store"
import { indexYouTubeSource } from "@/lib/ai/index-youtube-source"

import { fetchYouTubeMetadata } from "./metadata"
import { fetchYouTubeTranscript, transcriptToTimestampedText } from "./transcript"
import { parseYouTubeUrl } from "./url"

export type YouTubeVideoMetadataRecord = {
  kind: "youtube"
  videoId: string
  url: string
  canonicalUrl: string
  title: string | null
  description: string | null
  channel: string | null
  channelId: string | null
  thumbnailUrl: string | null
  durationSeconds: number | null
  publishedAt: string | null
  transcriptLanguage: string | null
  transcriptKind: string
  transcriptStatus: string
  startSeconds: number | null
  playlistId: string | null
}

export class YouTubeIngestError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "YouTubeIngestError"
  }
}

/** Ingest a YouTube video as a first-class source. */
export async function ingestYouTubeSource(
  workspaceId: string,
  url: string,
  options: { title?: string | null } = {}
): Promise<ProcessedSource> {
  const parsed = parseYouTubeUrl(url)
  if (!parsed.videoId) {
    throw new YouTubeIngestError(
      parsed.playlistId
        ? "Playlist URLs need a YouTube Data API key (YOUTUBE_API_KEY). Add a specific video URL."
        : "Enter a valid YouTube video URL (youtube.com/watch?v=…, youtu.be/…, or /shorts/…)."
    )
  }

  const videoId = parsed.videoId
  const metadata = await fetchYouTubeMetadata({ videoId })

  const title =
    options.title?.trim() ||
    metadata.title?.trim() ||
    `YouTube video ${videoId}`

  const transcript = await fetchYouTubeTranscript({ videoId, preferredLanguages: ["en", metadata.language ?? "en"] })

  const transcriptStatus = transcript.status
  const extractedText =
    transcript.status === "READY"
      ? transcriptToTimestampedText(transcript.segments)
      : // Honest fallback: keep title + description so the source is still usable,
        // but mark transcript status so we never pretend transcript exists.
        normalizeExtractedText(
          [title, metadata.description ?? ""].filter(Boolean).join("\n\n").trim() || title
        )

  const metaRecord: YouTubeVideoMetadataRecord = {
    kind: "youtube",
    videoId,
    url: metadata.url,
    canonicalUrl: parsed.canonicalUrl ?? metadata.url,
    title: metadata.title,
    description: metadata.description,
    channel: metadata.channel,
    channelId: metadata.channelId,
    thumbnailUrl: metadata.thumbnailUrl,
    durationSeconds: metadata.durationSeconds,
    publishedAt: metadata.publishedAt,
    transcriptLanguage: transcript.language,
    transcriptKind: transcript.kind,
    transcriptStatus,
    startSeconds: parsed.startSeconds,
    playlistId: parsed.playlistId,
  }

  const source = await prisma.source.create({
    data: {
      workspaceId,
      title: title.slice(0, 160),
      kind: SourceKind.YOUTUBE,
      originalUrl: metaRecord.canonicalUrl,
      extractedText,
      status: "PROCESSING",
      metadata: metaRecord as unknown as object,
    },
    select: sourceSelect,
  })

  // Persist timestamped transcript segments separately (never flattened away).
  await prisma.sourceTranscript.upsert({
    where: { sourceId: source.id },
    create: {
      sourceId: source.id,
      language: transcript.language,
      status: transcriptStatus,
      kind: transcript.kind,
      segments: transcript.segments as unknown as object,
      errorMessage: transcript.errorMessage,
    },
    update: {
      language: transcript.language,
      status: transcriptStatus,
      kind: transcript.kind,
      segments: transcript.segments as unknown as object,
      errorMessage: transcript.errorMessage,
    },
  })

  // Index through the EXISTING Pinecone pipeline with timestamp metadata.
  try {
    await indexYouTubeSource(source.id)
  } catch {
    // indexYouTubeSource records FAILED on the source for retry.
  }

  return prisma.source.findUniqueOrThrow({
    where: { id: source.id },
    select: sourceSelect,
  })
}

/** Re-fetch transcript + metadata for retry. */
export async function reindexYouTubeSource(sourceId: string): Promise<ProcessedSource> {
  const source = await prisma.source.findUniqueOrThrow({ where: { id: sourceId }, select: sourceSelect })
  const meta = (source.metadata ?? {}) as Partial<YouTubeVideoMetadataRecord>
  const videoId = meta.videoId
  if (!videoId) throw new YouTubeIngestError("Not a YouTube source.")

  const transcript = await fetchYouTubeTranscript({ videoId, preferredLanguages: ["en", meta.transcriptLanguage ?? "en"] })
  const extractedText =
    transcript.status === "READY"
      ? transcriptToTimestampedText(transcript.segments)
      : source.extractedText

  await prisma.source.update({
    where: { id: sourceId },
    data: { extractedText, status: "PROCESSING", errorMessage: null },
  })

  await prisma.sourceTranscript.upsert({
    where: { sourceId },
    create: { sourceId, language: transcript.language, status: transcript.status, kind: transcript.kind, segments: transcript.segments as unknown as object, errorMessage: transcript.errorMessage },
    update: { language: transcript.language, status: transcript.status, kind: transcript.kind, segments: transcript.segments as unknown as object, errorMessage: transcript.errorMessage },
  })

  await deleteSourceVectors(source.workspaceId, sourceId)
  await indexYouTubeSource(sourceId)

  return prisma.source.findUniqueOrThrow({ where: { id: sourceId }, select: sourceSelect })
}


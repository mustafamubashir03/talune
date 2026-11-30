/**
 * Timestamp-preserving chunking for video transcripts.
 *
 * Segments are grouped into ~CHUNK_TARGET_SECONDS windows and ~CHUNK_MAX_CHARS,
 * never splitting a segment, with a small segment overlap for contextual
 * continuity across boundaries. Each chunk keeps startSeconds/endSeconds.
 */

import type { TranscriptSegment } from "./transcript"

export const VIDEO_CHUNK_TARGET_SECONDS = 60
export const VIDEO_CHUNK_MAX_CHARS = 1200
export const VIDEO_CHUNK_OVERLAP_SEGMENTS = 1

export type VideoChunk = {
  chunkIndex: number
  startSeconds: number
  endSeconds: number
  text: string
}

export function chunkTranscriptSegments(segments: TranscriptSegment[]): VideoChunk[] {
  const clean = segments
    .filter((s) => s.text.trim().length > 0)
    .map((s) => ({ ...s, text: s.text.trim() }))
    .sort((a, b) => a.startSeconds - b.startSeconds)

  if (clean.length === 0) return []

  const chunks: VideoChunk[] = []
  let current: TranscriptSegment[] = []
  let currentChars = 0
  let currentStart = clean[0]!.startSeconds

  const flush = (nextFirstSegmentStart?: number) => {
    if (current.length === 0) return
    const last = current[current.length - 1]!
    const text = current.map((s) => s.text).join(" ").replace(/\s+/g, " ").trim()
    chunks.push({
      chunkIndex: chunks.length,
      startSeconds: currentStart,
      endSeconds: Math.max(last.endSeconds, last.startSeconds, nextFirstSegmentStart ?? last.endSeconds),
      text,
    })
  }

  for (const segment of clean) {
    const wouldExceedTime = current.length > 0 && segment.startSeconds - currentStart >= VIDEO_CHUNK_TARGET_SECONDS
    const wouldExceedChars = current.length > 0 && currentChars + segment.text.length + 1 > VIDEO_CHUNK_MAX_CHARS

    if (wouldExceedTime || wouldExceedChars) {
      flush(segment.startSeconds)
      // Keep a small overlap of trailing segments for continuity.
      const overlap = current.slice(-VIDEO_CHUNK_OVERLAP_SEGMENTS)
      current = [...overlap]
      currentChars = overlap.reduce((n, s) => n + s.text.length + 1, 0)
      currentStart = current.length > 0 ? current[0]!.startSeconds : segment.startSeconds
    }

    current.push(segment)
    currentChars += segment.text.length + 1
  }

  flush()
  return chunks
}

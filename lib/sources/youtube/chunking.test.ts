import { describe, expect, it } from "vitest"

import { chunkTranscriptSegments } from "./chunking"
import type { TranscriptSegment } from "./transcript"

function seg(start: number, end: number, text: string): TranscriptSegment {
  return { id: `s${start}`, startSeconds: start, endSeconds: end, text }
}

describe("chunkTranscriptSegments", () => {
  it("preserves timestamps and never splits a segment", () => {
    const segments = [seg(0, 5, "one"), seg(5, 10, "two"), seg(60, 65, "three")]
    const chunks = chunkTranscriptSegments(segments)
    expect(chunks.length).toBeGreaterThanOrEqual(2)
    for (const chunk of chunks) {
      const first = segments.find((s) => s.startSeconds >= chunk.startSeconds && s.endSeconds <= chunk.endSeconds)
      expect(first).toBeDefined()
    }
    // First chunk starts at 0
    expect(chunks[0]!.startSeconds).toBe(0)
    // Last chunk ends at 65
    const last = chunks[chunks.length - 1]!
    expect(last.endSeconds).toBe(65)
  })

  it("each chunk has increasing chunkIndex and sane bounds", () => {
    const segments = Array.from({ length: 20 }, (_, i) =>
      seg(i * 10, i * 10 + 5, `word ${i}`.repeat(20))
    )
    const chunks = chunkTranscriptSegments(segments)
    chunks.forEach((chunk, i) => expect(chunk.chunkIndex).toBe(i))
    for (const chunk of chunks) {
      expect(chunk.endSeconds).toBeGreaterThanOrEqual(chunk.startSeconds)
      expect(chunk.text.length).toBeLessThanOrEqual(1200 + 60) // small slack
    }
  })

  it("empty input yields empty chunks", () => {
    expect(chunkTranscriptSegments([])).toEqual([])
  })

  it("sorts by start time", () => {
    const segments = [seg(20, 25, "b"), seg(0, 5, "a")]
    const chunks = chunkTranscriptSegments(segments)
    expect(chunks[0]!.startSeconds).toBe(0)
  })
})

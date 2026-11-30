import { describe, expect, it } from "vitest"

import {
  formatTimestamp,
  isYouTubeUrl,
  parseYouTubeUrl,
  parseTimestampToSeconds,
  youTubeUrlAt,
} from "./url"

describe("parseYouTubeUrl", () => {
  it("parses watch URLs", () => {
    const p = parseYouTubeUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ")
    expect(p.videoId).toBe("dQw4w9WgXcQ")
    expect(p.kind).toBe("watch")
    expect(p.canonicalUrl).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ")
  })

  it("parses youtu.be URLs", () => {
    const p = parseYouTubeUrl("https://youtu.be/dQw4w9WgXcQ")
    expect(p.videoId).toBe("dQw4w9WgXcQ")
    expect(p.kind).toBe("youtu.be")
  })

  it("parses shorts and embed and live", () => {
    expect(parseYouTubeUrl("https://www.youtube.com/shorts/dQw4w9WgXcQ").kind).toBe("shorts")
    expect(parseYouTubeUrl("https://www.youtube.com/embed/dQw4w9WgXcQ").kind).toBe("embed")
    expect(parseYouTubeUrl("https://www.youtube.com/live/dQw4w9WgXcQ").kind).toBe("live")
  })

  it("parses timestamps in several forms", () => {
    expect(parseYouTubeUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90").startSeconds).toBe(90)
    expect(parseYouTubeUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s").startSeconds).toBe(90)
    expect(parseYouTubeUrl("https://youtu.be/dQw4w9WgXcQ?t=1h2m3s").startSeconds).toBe(3723)
    expect(parseYouTubeUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ#t=90").startSeconds).toBe(90)
    expect(parseYouTubeUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ&start=45").startSeconds).toBe(45)
    expect(parseYouTubeUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ").startSeconds).toBeNull()
  })

  it("rejects non-YouTube hosts and invalid input", () => {
    expect(parseYouTubeUrl("https://example.com/watch?v=x").videoId).toBeNull()
    expect(parseYouTubeUrl("not a url").videoId).toBeNull()
    expect(parseYouTubeUrl("").videoId).toBeNull()
  })

  it("detects playlist-only urls as playlist kind with no video id", () => {
    const p = parseYouTubeUrl("https://www.youtube.com/playlist?list=PLabc")
    expect(p.kind).toBe("playlist")
    expect(p.videoId).toBeNull()
    expect(p.playlistId).toBe("PLabc")
  })
})

describe("isYouTubeUrl", () => {
  it("matches accepted forms", () => {
    expect(isYouTubeUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(true)
    expect(isYouTubeUrl("youtu.be/dQw4w9WgXcQ")).toBe(true)
    expect(isYouTubeUrl("https://www.youtube.com/shorts/dQw4w9WgXcQ")).toBe(true)
  })
  it("rejects others", () => {
    expect(isYouTubeUrl("https://vimeo.com/123")).toBe(false)
    expect(isYouTubeUrl("")).toBe(false)
  })
})

describe("youTubeUrlAt / formatTimestamp", () => {
  it("builds deep links and formats timestamps", () => {
    expect(youTubeUrlAt("dQw4w9WgXcQ", 90)).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90s")
    expect(youTubeUrlAt("dQw4w9WgXcQ")).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ")
    expect(formatTimestamp(90)).toBe("1:30")
    expect(formatTimestamp(3723)).toBe("1:02:03")
    expect(formatTimestamp(5)).toBe("0:05")
  })

  it("parses timestamps", () => {
    expect(parseTimestampToSeconds("1:30")).toBe(90)
    expect(parseTimestampToSeconds("1h2m3s")).toBe(3723)
    expect(parseTimestampToSeconds("45")).toBe(45)
    expect(parseTimestampToSeconds("abc")).toBeNull()
  })
})

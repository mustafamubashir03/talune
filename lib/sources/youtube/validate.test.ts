import { describe, expect, it } from "vitest"

import { validateYouTubeInput } from "./validate"

describe("validateYouTubeInput (Add Source UI)", () => {
  it.each([
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://youtu.be/dQw4w9WgXcQ",
    "https://www.youtube.com/shorts/dQw4w9WgXcQ",
    "https://www.youtube.com/embed/dQw4w9WgXcQ",
    "https://www.youtube.com/live/dQw4w9WgXcQ",
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90",
  ])("accepts %s", (url) => {
    const result = validateYouTubeInput(url)
    expect(result.ok).toBe(true)
    expect(result.videoId).toBe("dQw4w9WgXcQ")
    expect(result.error).toBeNull()
    expect(result.canonicalUrl).toContain("dQw4w9WgXcQ")
  })

  it("rejects empty input with a clear message", () => {
    const result = validateYouTubeInput("  ")
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/paste a youtube video link/i)
  })

  it("explains playlist URLs", () => {
    const result = validateYouTubeInput(
      "https://www.youtube.com/playlist?list=PL1234567890"
    )
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/playlist/i)
  })

  it("rejects non-YouTube URLs with an understandable error", () => {
    const result = validateYouTubeInput("https://vimeo.com/12345")
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/valid youtube link/i)
  })
})

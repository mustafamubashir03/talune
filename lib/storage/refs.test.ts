import { describe, expect, it, vi } from "vitest"

import {
  audioRefFromContent,
  deleteStoredRefs,
  storageRefsFromContent,
} from "./refs"

describe("stored media references", () => {
  it("reads audio and video keys from artifact content", () => {
    const content = {
      audio: { key: "audio-overviews/ws/art/overview.mp3", contentType: "audio/mpeg", bytes: 3 },
      video: { key: "videos/ws/art/clip.mp4" },
      transcript: "not a ref",
    }

    expect(storageRefsFromContent(content)).toEqual([
      { key: "audio-overviews/ws/art/overview.mp3", contentType: "audio/mpeg", bytes: 3 },
      { key: "videos/ws/art/clip.mp4" },
    ])
    expect(audioRefFromContent(content)?.key).toBe(
      "audio-overviews/ws/art/overview.mp3"
    )
  })

  it("ignores malformed references", () => {
    expect(storageRefsFromContent(null)).toEqual([])
    expect(storageRefsFromContent({ audio: { key: 42 } })).toEqual([])
    expect(audioRefFromContent({ audio: "nope" })).toBeNull()
  })

  it("deletes every ref and keeps going after a failure", async () => {
    const deleteRef = vi
      .fn()
      .mockRejectedValueOnce(new Error("store unavailable"))
      .mockResolvedValueOnce(undefined)

    const deleted = await deleteStoredRefs(
      { audio: { key: "a.mp3" }, video: { key: "b.mp4" } },
      { deleteRef }
    )

    expect(deleteRef).toHaveBeenCalledTimes(2)
    expect(deleted).toBe(1)
  })
})

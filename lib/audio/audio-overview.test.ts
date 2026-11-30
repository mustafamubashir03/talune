import { describe, expect, it } from "vitest"

import type { AudioScript } from "@/lib/ai/artifacts/audio-overview"
import {
  audioScriptToTranscript,
  estimateSpokenSeconds,
  emptyAudioOverviewArtifact,
} from "@/lib/ai/artifacts/audio-overview"

describe("audio-overview pure functions", () => {
  it("speaker-labels transcript", () => {
    const script: AudioScript = {
      title: "T",
      language: "en",
      speakers: [
        { id: "host", name: "Host", voice: "af_heart" },
        { id: "guest", name: "Guest", voice: "am_adam" },
      ],
      segments: [
        { speaker: "host", text: "Hello there.", sourceRefs: ["S1"] },
        { speaker: "guest", text: "Hi!", sourceRefs: [] },
      ],
    }
    expect(audioScriptToTranscript(script)).toBe("Host: Hello there.\n\nGuest: Hi!")
  })

  it("estimates spoken seconds (~150 wpm)", () => {
    const script: AudioScript = {
      title: "T",
      language: "en",
      speakers: [{ id: "narrator", name: "Narrator" }],
      segments: [{ speaker: "narrator", text: "word ".repeat(150), sourceRefs: [] }],
    }
    expect(estimateSpokenSeconds(script)).toBe(60)
  })

  it("empty artifact", () => {
    const a = emptyAudioOverviewArtifact()
    expect(a.audio).toBeNull()
    expect(a.style).toBe("conversational")
  })
})

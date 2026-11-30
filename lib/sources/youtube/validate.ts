import { isYouTubeUrl, parseYouTubeUrl } from "./url"

export type YouTubeInputValidation = {
  ok: boolean
  videoId: string | null
  error: string | null
  /** Canonical watch URL used for ingestion. */
  canonicalUrl: string | null
}

/**
 * Single source of truth for YouTube URL validation in the Add Source UI.
 * Kept pure so the UI rule is covered by unit tests.
 */
export function validateYouTubeInput(value: string): YouTubeInputValidation {
  const input = value.trim()
  if (!input) {
    return {
      ok: false,
      videoId: null,
      error: "Paste a YouTube video link.",
      canonicalUrl: null,
    }
  }

  const parsed = parseYouTubeUrl(input)
  if (parsed.videoId) {
    return {
      ok: true,
      videoId: parsed.videoId,
      canonicalUrl: parsed.canonicalUrl,
      error: null,
    }
  }

  if (parsed.playlistId) {
    return {
      ok: false,
      videoId: null,
      canonicalUrl: null,
      error: "That’s a playlist. Open a video in the playlist and paste its link.",
    }
  }

  return {
    ok: false,
    videoId: null,
    canonicalUrl: null,
    error:
      "Enter a valid YouTube link (youtube.com/watch?v=…, youtu.be/…, /shorts/…, /embed/… or /live/…).",
  }
}

export { isYouTubeUrl }

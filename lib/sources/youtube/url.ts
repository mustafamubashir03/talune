/**
 * YouTube URL parsing & validation (no network, no scraping decisions here).
 *
 * Accepted forms:
 *   https://www.youtube.com/watch?v=ID[&t=90s][&list=...]
 *   https://youtu.be/ID[?t=90]
 *   https://www.youtube.com/shorts/ID
 *   https://www.youtube.com/embed/ID
 *   https://www.youtube.com/live/ID
 *   https://m.youtube.com/watch?v=ID
 *   Playlist-only URLs (youtube.com/playlist?list=...) when practical.
 *
 * Video IDs are 11-char base64url tokens. Hosts are restricted to YouTube's
 * own domains to prevent SSRF / open-redirect abuse.
 */

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/
const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
])

export type YouTubeUrlKind = "watch" | "shorts" | "embed" | "live" | "youtu.be" | "playlist"

export type ParsedYouTubeUrl = {
  videoId: string | null
  playlistId: string | null
  kind: YouTubeUrlKind
  /** Start offset in seconds from ?t=/#t=/&start=, if any. */
  startSeconds: number | null
  /** Canonical watch URL (no tracking params). */
  canonicalUrl: string | null
  /** Original URL string. */
  originalUrl: string
}

export function isYouTubeHost(url: URL): boolean {
  return YOUTUBE_HOSTS.has(url.hostname.toLowerCase())
}

/** Parse "90", "90s", "1m30s", "1h2m3s", "1:30", "1:02:03". */
export function parseTimestampToSeconds(value: string | null | undefined): number | null {
  if (!value) return null
  const v = value.trim().toLowerCase()
  if (!v) return null

  // hh:mm:ss or mm:ss
  if (/^\d{1,3}(:\d{2}){1,2}$/.test(v)) {
    const parts = v.split(":").map(Number)
    let seconds = 0
    for (const part of parts) seconds = seconds * 60 + part
    return seconds
  }

  // 1h2m3s style
  const match = v.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/)
  if (match && (match[1] || match[2] || match[3])) {
    return Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0)
  }

  // bare seconds
  if (/^\d+$/.test(v)) return Number(v)
  return null
}

function extractStartSeconds(url: URL, hashFragment: string | null): number | null {
  const candidates = [
    url.searchParams.get("t"),
    url.searchParams.get("start"),
    url.searchParams.get("time_continue"),
  ]
  // hash form: #t=90 or #t=1m30s
  if (hashFragment) {
    const hashMatch = hashFragment.match(/(?:^|&)t=([^&]+)/)
    if (hashMatch) candidates.push(decodeURIComponent(hashMatch[1]!))
  }
  for (const candidate of candidates) {
    const parsed = parseTimestampToSeconds(candidate)
    if (parsed !== null) return parsed
  }
  return null
}

export function parseYouTubeUrl(input: string): ParsedYouTubeUrl {
  const originalUrl = input.trim()
  const empty: ParsedYouTubeUrl = {
    videoId: null,
    playlistId: null,
    kind: "watch",
    startSeconds: null,
    canonicalUrl: null,
    originalUrl,
  }
  if (!originalUrl) return empty

  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(originalUrl) ? originalUrl : `https://${originalUrl}`)
  } catch {
    return empty
  }

  if (!isYouTubeHost(url)) return empty

  const playlistId = url.searchParams.get("list") || null
  const host = url.hostname.toLowerCase()
  const hash = url.hash ? url.hash.replace(/^#/, "") : null
  const startSeconds = extractStartSeconds(url, hash)

  let videoId: string | null = null
  let kind: YouTubeUrlKind = "watch"

  if (host === "youtu.be" || host === "www.youtu.be") {
    kind = "youtu.be"
    const seg = url.pathname.split("/").filter(Boolean)[0]
    if (seg && VIDEO_ID_RE.test(seg)) videoId = seg
  } else {
    const segments = url.pathname.split("/").filter(Boolean)
    const first = segments[0]?.toLowerCase()

    if (first === "watch") {
      const v = url.searchParams.get("v")
      if (v && VIDEO_ID_RE.test(v)) videoId = v
      kind = "watch"
    } else if (first === "shorts") {
      const id = segments[1]
      if (id && VIDEO_ID_RE.test(id)) videoId = id
      kind = "shorts"
    } else if (first === "embed") {
      const id = segments[1]
      if (id && VIDEO_ID_RE.test(id)) videoId = id
      kind = "embed"
    } else if (first === "live") {
      const id = segments[1]
      if (id && VIDEO_ID_RE.test(id)) videoId = id
      kind = "live"
    } else if (first === "playlist" && playlistId) {
      kind = "playlist"
    } else if (url.searchParams.has("v")) {
      const v = url.searchParams.get("v")
      if (v && VIDEO_ID_RE.test(v)) videoId = v
    }
  }

  const canonicalUrl = videoId ? `https://www.youtube.com/watch?v=${videoId}` : null

  return { videoId, playlistId, kind, startSeconds, canonicalUrl, originalUrl }
}

export function isYouTubeUrl(input: string): boolean {
  const parsed = parseYouTubeUrl(input)
  return Boolean(parsed.videoId || parsed.playlistId)
}

/** Deep link to a video at a timestamp. */
export function youTubeUrlAt(videoId: string, startSeconds?: number | null): string {
  const base = `https://www.youtube.com/watch?v=${videoId}`
  if (startSeconds == null || !Number.isFinite(startSeconds) || startSeconds < 0) return base
  return `${base}&t=${Math.floor(startSeconds)}s`
}

export function formatTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m)
  const ss = String(s).padStart(2, "0")
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

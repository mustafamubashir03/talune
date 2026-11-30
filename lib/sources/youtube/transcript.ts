/**
 * Transcript acquisition.
 *
 * Compliance & risk notes (see docs/feature-providers.md):
 * - There is no official YouTube API to read another creator's caption tracks.
 *   Official YouTube Data API v3 `captions.*` requires OAuth authorization by
 *   the video owner. We use it when an OAuth token is supplied (owned videos).
 * - The fallback parses caption tracks that YouTube itself exposes in the
 *   public watch page and fetches those track URLs. These endpoints are NOT
 *   documented/stable; we treat them as best-effort with clear error states
 *   and never bypass private/age/region restrictions. No captions -> honest
 *   "transcript unavailable" rather than fabricated text.
 * - We do not attempt to defeat bot checks, login walls, or PO/token checks.
 */

import { MAX_EXTRACTED_TEXT_LENGTH } from "@/lib/sources/constants"

export type TranscriptSegment = {
  id: string
  startSeconds: number
  endSeconds: number
  text: string
}

export type TranscriptKind = "MANUAL" | "AUTO_GENERATED" | "UNKNOWN" | "NONE"

export type TranscriptResult = {
  status: "READY" | "UNAVAILABLE" | "RESTRICTED" | "FAILED"
  kind: TranscriptKind
  language: string | null
  segments: TranscriptSegment[]
  errorMessage: string | null
}

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"

export function normalizeTranscriptText(text: string): string {
  return text
    .replace(/\r\n?/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

/** Parse YouTube timedtext JSON3 format. */
export function parseJson3(json: unknown, fallbackLanguage: string | null): TranscriptSegment[] {
  if (!json || typeof json !== "object") return []
  const events = (json as { events?: unknown[] }).events
  if (!Array.isArray(events)) return []

  const segments: TranscriptSegment[] = []
  for (const event of events) {
    if (!event || typeof event !== "object") continue
    const e = event as { tStartMs?: number; dDurationMs?: number; segs?: { utf8?: string }[] }
    const startMs = typeof e.tStartMs === "number" ? e.tStartMs : 0
    const durationMs = typeof e.dDurationMs === "number" ? e.dDurationMs : 0
    const text = normalizeTranscriptText((e.segs ?? []).map((s) => s.utf8 ?? "").join(""))
    if (!text) continue
    segments.push({
      id: `seg-${segments.length + 1}`,
      startSeconds: startMs / 1000,
      endSeconds: (startMs + durationMs) / 1000,
      text,
    })
  }
  // YouTube occasionally emits zero-duration tail events; clamp end >= start.
  for (const segment of segments) {
    if (segment.endSeconds < segment.startSeconds) segment.endSeconds = segment.startSeconds
  }
  void fallbackLanguage
  return segments
}

/** Parse legacy timedtext XML (<text start= dur=>). */
export function parseTimedTextXml(xml: string): TranscriptSegment[] {
  const segments: TranscriptSegment[] = []
  const re = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi
  let match: RegExpExecArray | null
  while ((match = re.exec(xml)) !== null) {
    const attrs = match[1] ?? ""
    const start = Number(attrs.match(/\bstart="([^"]*)"/)?.[1] ?? 0)
    const dur = Number(attrs.match(/\bdur="([^"]*)"/)?.[1] ?? 0)
    const text = normalizeTranscriptText(match[2] ?? "")
    if (!text) continue
    segments.push({
      id: `seg-${segments.length + 1}`,
      startSeconds: Number.isFinite(start) ? start : 0,
      endSeconds: Number.isFinite(start + dur) ? start + dur : start,
      text,
    })
  }
  return segments
}

type CaptionTrack = {
  baseUrl: string
  languageCode?: string
  kind?: string // "asr" for auto-generated
  name?: { simpleText?: string; runs?: { text?: string }[] }
}

function extractCaptionTracks(html: string): CaptionTrack[] {
  // Prefer the captionTracks array directly. The full ytInitialPlayerResponse
  // object is huge and non-greedy matching truncates it, which makes JSON.parse
  // throw; that must not prevent us from trying the direct array.
  const direct = html.match(/"captionTracks"\s*:\s*(\[[\s\S]*?\])/)
  if (direct) {
    try {
      const tracks = JSON.parse(direct[1]!) as CaptionTrack[]
      if (Array.isArray(tracks) && tracks.length > 0) return tracks
    } catch {
      // fall through to the player-response strategy
    }
  }

  const playerMarker = html.match(/ytInitialPlayerResponse\s*=\s*(\{[\s\S]+?\})\s*;/)
  if (playerMarker) {
    try {
      const player = JSON.parse(playerMarker[1]!) as {
        captions?: {
          playerCaptionsTracklistRenderer?: { captionTracks?: CaptionTrack[] }
        }
      }
      return player.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []
    } catch {
      // malformed/truncated player response; no tracks recoverable
    }
  }

  return []
}

function pickTrack(tracks: CaptionTrack[], preferredLanguages: string[]): CaptionTrack | null {
  if (tracks.length === 0) return null
  const langs = preferredLanguages.map((l) => l.toLowerCase())
  // Prefer manual captions in a preferred language, then any preferred, then ASR, then first.
  const score = (t: CaptionTrack) => {
    const code = (t.languageCode ?? "").toLowerCase()
    const asr = t.kind === "asr" ? 1 : 0
    const langRank = langs.findIndex((l) => code === l || code.startsWith(l) || l.startsWith(code))
    return (langRank >= 0 ? 0 : 100 + (asr ? 50 : 0)) + asr
  }
  return [...tracks].sort((a, b) => score(a) - score(b))[0] ?? null
}

async function fetchTrackSegments(track: CaptionTrack): Promise<TranscriptSegment[]> {
  const url = new URL(track.baseUrl)
  url.searchParams.set("fmt", "json3")
  const response = await fetch(url.toString(), { headers: { "User-Agent": USER_AGENT } })
  if (response.ok) {
    const json = await response.json().catch(() => null)
    const segments = parseJson3(json, track.languageCode ?? null)
    if (segments.length > 0) return segments
  }
  // Fall back to XML format.
  const xmlUrl = new URL(track.baseUrl)
  const xmlResponse = await fetch(xmlUrl.toString(), { headers: { "User-Agent": USER_AGENT } })
  if (!xmlResponse.ok) return []
  const xml = await xmlResponse.text()
  return parseTimedTextXml(xml)
}

/**
 * Best-effort public-caption fetch. Never throws; returns honest status.
 */
export async function fetchYouTubeTranscript(input: {
  videoId: string
  preferredLanguages?: string[]
  /** Optional OAuth access token for owned videos (official captions API). */
  oauthAccessToken?: string | null
  /** Optional official Data API key for metadata-grade access. */
  apiKey?: string | null
}): Promise<TranscriptResult> {
  const preferredLanguages = input.preferredLanguages ?? ["en"]

  // 1) Official captions API (requires OAuth by video owner).
  if (input.oauthAccessToken) {
    try {
      const listResp = await fetch(
        `https://www.googleapis.com/youtube/v3/captions?part=snippet&videoId=${encodeURIComponent(input.videoId)}`,
        { headers: { Authorization: `Bearer ${input.oauthAccessToken}` } }
      )
      if (listResp.ok) {
        const list = (await listResp.json()) as { items?: { id?: string; snippet?: { language?: string; trackKind?: string } }[] }
        const track = list.items?.[0]
        if (track?.id) {
          const dlResp = await fetch(
            `https://www.googleapis.com/youtube/v3/captions/${encodeURIComponent(track.id)}?tfmt=json3`,
            { headers: { Authorization: `Bearer ${input.oauthAccessToken}` } }
          )
          if (dlResp.ok) {
            const segments = parseJson3(await dlResp.json().catch(() => null), track.snippet?.language ?? null)
            if (segments.length > 0) {
              return {
                status: "READY",
                kind: track.snippet?.trackKind === "asr" ? "AUTO_GENERATED" : "MANUAL",
                language: track.snippet?.language ?? null,
                segments,
                errorMessage: null,
              }
            }
          }
        }
      }
    } catch {
      // fall through to public caption tracks
    }
  }

  // 2) Public watch-page caption tracks (best-effort, undocumented; risks documented).
  try {
    const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(input.videoId)}&hl=en`
    const response = await fetch(watchUrl, {
      headers: { "User-Agent": USER_AGENT, "Accept-Language": "en" },
    })

    if (response.status === 403 || response.status === 429) {
      return { status: "RESTRICTED", kind: "NONE", language: null, segments: [], errorMessage: "YouTube blocked automated access; no transcript could be read." }
    }
    if (!response.ok) {
      return { status: "FAILED", kind: "NONE", language: null, segments: [], errorMessage: `YouTube returned ${response.status}.` }
    }

    const html = await response.text()

    // Honest signals for restricted videos.
    if (/"status":"(LOGIN_REQUIRED|UNPLAYABLE|ERROR)"/.test(html) || /Sign in to confirm your age/.test(html)) {
      return { status: "RESTRICTED", kind: "NONE", language: null, segments: [], errorMessage: "This video is restricted (private, age-gated, or login-required)." }
    }

    const tracks = extractCaptionTracks(html)
    if (tracks.length === 0) {
      return { status: "UNAVAILABLE", kind: "NONE", language: null, segments: [], errorMessage: "This video has no available captions/transcript." }
    }

    const track = pickTrack(tracks, preferredLanguages)
    if (!track) {
      return { status: "UNAVAILABLE", kind: "NONE", language: null, segments: [], errorMessage: "No usable caption track in a supported language." }
    }

    const segments = await fetchTrackSegments(track)
    if (segments.length === 0) {
      return { status: "UNAVAILABLE", kind: "NONE", language: track.languageCode ?? null, segments: [], errorMessage: "The caption track was empty." }
    }

    return {
      status: "READY",
      kind: track.kind === "asr" ? "AUTO_GENERATED" : "MANUAL",
      language: track.languageCode ?? null,
      segments,
      errorMessage: null,
    }
  } catch (error) {
    return {
      status: "FAILED",
      kind: "NONE",
      language: null,
      segments: [],
      errorMessage: error instanceof Error ? error.message : "Transcript fetch failed.",
    }
  }
}

/** Flatten segments into timestamped text bounded by MAX_EXTRACTED_TEXT_LENGTH. */
export function transcriptToTimestampedText(segments: TranscriptSegment[]): string {
  const out: string[] = []
  let length = 0
  for (const segment of segments) {
    const line = `[${formatClock(segment.startSeconds)}] ${segment.text}`
    if (length + line.length + 1 > MAX_EXTRACTED_TEXT_LENGTH) break
    out.push(line)
    length += line.length + 1
  }
  return out.join("\n")
}

function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m)
  const ss = String(s).padStart(2, "0")
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

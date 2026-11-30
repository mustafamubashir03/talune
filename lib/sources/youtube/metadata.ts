/**
 * YouTube video metadata.
 *
 * Official YouTube Data API v3 when `YOUTUBE_API_KEY` is configured
 * (https://developers.google.com/youtube/v3/getting-started; default free
 * quota 10,000 units/day; a videos.list call costs 1 unit). Falls back to
 * YouTube's public oEmbed endpoint (no key, title/author/thumbnail only).
 * No bypassing of private/age/region restrictions.
 */

export type YouTubeMetadata = {
  videoId: string
  url: string
  title: string | null
  description: string | null
  channel: string | null
  channelId: string | null
  thumbnailUrl: string | null
  durationSeconds: number | null
  publishedAt: string | null
  language: string | null
  isLive: boolean
  embeddable: boolean
}

function parseIso8601Duration(value: string | null | undefined): number | null {
  if (!value) return null
  const match = value.match(/^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/)
  if (!match) return null
  const days = Number(match[1] ?? 0)
  const hours = Number(match[2] ?? 0)
  const minutes = Number(match[3] ?? 0)
  const seconds = Number(match[4] ?? 0)
  return days * 86400 + hours * 3600 + minutes * 60 + seconds
}

export async function fetchYouTubeMetadata(input: {
  videoId: string
  apiKey?: string | null
}): Promise<YouTubeMetadata> {
  const { videoId } = input
  const url = `https://www.youtube.com/watch?v=${videoId}`
  const base: YouTubeMetadata = {
    videoId,
    url,
    title: null,
    description: null,
    channel: null,
    channelId: null,
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    durationSeconds: null,
    publishedAt: null,
    language: null,
    isLive: false,
    embeddable: true,
  }

  const apiKey = input.apiKey?.trim() || process.env.YOUTUBE_API_KEY?.trim() || null

  if (apiKey) {
    try {
      const apiUrl =
        `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,status&id=${encodeURIComponent(videoId)}&key=${encodeURIComponent(apiKey)}`
      const response = await fetch(apiUrl)
      if (response.ok) {
        const data = (await response.json()) as {
          items?: {
            snippet?: {
              title?: string
              description?: string
              channelTitle?: string
              channelId?: string
              publishedAt?: string
              defaultAudioLanguage?: string
              defaultLanguage?: string
              liveBroadcastContent?: string
              thumbnails?: Record<string, { url?: string }>
            }
            contentDetails?: { duration?: string }
            status?: { embeddable?: boolean }
          }[]
        }
        const item = data.items?.[0]
        if (item) {
          const thumbs = item.snippet?.thumbnails ?? {}
          const thumb = thumbs.maxres?.url ?? thumbs.high?.url ?? thumbs.medium?.url ?? thumbs.default?.url
          return {
            ...base,
            title: item.snippet?.title ?? null,
            description: item.snippet?.description ?? null,
            channel: item.snippet?.channelTitle ?? null,
            channelId: item.snippet?.channelId ?? null,
            thumbnailUrl: thumb ?? base.thumbnailUrl,
            durationSeconds: parseIso8601Duration(item.contentDetails?.duration),
            publishedAt: item.snippet?.publishedAt ?? null,
            language: item.snippet?.defaultAudioLanguage ?? item.snippet?.defaultLanguage ?? null,
            isLive: item.snippet?.liveBroadcastContent === "live",
            embeddable: item.status?.embeddable ?? true,
          }
        }
      }
    } catch {
      // fall through to oEmbed
    }
  }

  // oEmbed fallback (official, keyless, limited fields).
  try {
    const response = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`)
    if (response.ok) {
      const data = (await response.json()) as { title?: string; author_name?: string; thumbnail_url?: string }
      return {
        ...base,
        title: data.title ?? null,
        channel: data.author_name ?? null,
        thumbnailUrl: data.thumbnail_url ?? base.thumbnailUrl,
      }
    }
    if (response.status === 401 || response.status === 403 || response.status === 404) {
      return { ...base, embeddable: false }
    }
  } catch {
    // ignore; return base
  }

  return base
}

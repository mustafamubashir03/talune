import { getStorageProvider } from "@/lib/storage"
import {
  getSessionUser,
  notFoundResponse,
  unauthorizedResponse,
} from "@/modules/auth/actions"
import { prisma } from "@/lib/prisma"
import { getOwnedWorkspace } from "@/modules/workspaces/service"

type Context = { params: Promise<{ id: string; artifactId: string }> }

function allowedKeys(content: unknown): Set<string> {
  const keys = new Set<string>()
  if (content && typeof content === "object") {
    const c = content as Record<string, unknown>
    for (const field of ["audio", "video"]) {
      const ref = c[field]
      if (ref && typeof ref === "object" && typeof (ref as { key?: unknown }).key === "string") {
        keys.add((ref as { key: string }).key)
      }
    }
  }
  return keys
}

export async function GET(request: Request, context: Context) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  const { id: workspaceId, artifactId } = await context.params
  const workspace = await getOwnedWorkspace(workspaceId, user.id)
  if (!workspace) return notFoundResponse()

  const artifact = await prisma.artifact.findFirst({ where: { id: artifactId, workspaceId } })
  if (!artifact) return notFoundResponse()

  const url = new URL(request.url)
  const key = url.searchParams.get("key")
  if (!key || !allowedKeys(artifact.content).has(key)) return notFoundResponse()

  // Cross-check the artifact's own stored reference for content type.
  const content = artifact.content as Record<string, unknown>
  const ref =
    [(content.audio as { key?: string } | null)?.key === key ? content.audio : null,
     (content.video as { key?: string } | null)?.key === key ? content.video : null].find(Boolean) as
    | { contentType?: string }
    | undefined

  const storage = await getStorageProvider()
  let data: Buffer
  try {
    data = await storage.get({ key })
  } catch {
    return notFoundResponse()
  }

  const contentType = ref?.contentType ?? (key.endsWith(".mp4") ? "video/mp4" : "audio/mpeg")
  const download = url.searchParams.get("download") === "1"
  const total = data.byteLength

  // HTTP Range support for seeking in audio/video players.
  const rangeHeader = request.headers.get("range")
  const rangeMatch = rangeHeader?.match(/bytes=(\d+)-(\d*)/)
  if (rangeMatch && !download) {
    const start = Number(rangeMatch[1])
    const end = rangeMatch[2] ? Math.min(Number(rangeMatch[2]), total - 1) : total - 1
    if (start >= total || start > end) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${total}` } })
    }
    const slice = new Uint8Array(data.subarray(start, end + 1))
    return new Response(slice, {
      status: 206,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(slice.byteLength),
        "Content-Range": `bytes ${start}-${end}/${total}`,
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=0",
      },
    })
  }

  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(total),
      "Cache-Control": "private, max-age=0",
      "Content-Disposition": download ? `attachment; filename="${key.split("/").pop()}"` : "inline",
      ...(download ? {} : { "Accept-Ranges": "bytes" }),
    },
  })
}




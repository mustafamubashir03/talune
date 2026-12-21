import {
  getStorageProvider,
  StorageRangeNotSatisfiableError,
} from "@/lib/storage"
import { storageRefsFromContent } from "@/lib/storage/refs"
import {
  getSessionUser,
  notFoundResponse,
  unauthorizedResponse,
} from "@/modules/auth/actions"
import { prisma } from "@/lib/prisma"
import { getOwnedWorkspace } from "@/modules/workspaces/service"

type Context = { params: Promise<{ id: string; artifactId: string }> }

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
  // Only keys already persisted in this owned artifact may be streamed.
  const ref = key ? storageRefsFromContent(artifact.content).find((item) => item.key === key) : null
  if (!key || !ref) return notFoundResponse()

  const storage = await getStorageProvider()
  const contentType = ref.contentType ?? (key.endsWith(".mp4") ? "video/mp4" : "audio/mpeg")
  const download = url.searchParams.get("download") === "1"

  // HTTP Range support for seeking in audio/video players.
  const rangeHeader = request.headers.get("range")
  const rangeMatch = rangeHeader?.match(/bytes=(\d+)-(\d*)/)
  if (rangeMatch && !download) {
    const start = Number(rangeMatch[1])
    const end = rangeMatch[2] ? Number(rangeMatch[2]) : undefined

    if (storage.getRange && Number.isSafeInteger(start) && start >= 0) {
      try {
        const result = await storage.getRange({ key }, { start, end })
        const slice = new Uint8Array(result.data)
        return new Response(slice, {
          status: 206,
          headers: {
            "Content-Type": contentType,
            "Content-Length": String(slice.byteLength),
            "Content-Range": `bytes ${result.start}-${result.end}/${result.totalBytes}`,
            "Accept-Ranges": "bytes",
            "Cache-Control": "private, max-age=0",
          },
        })
      } catch (error) {
        if (error instanceof StorageRangeNotSatisfiableError) {
          return new Response(null, {
            status: 416,
            headers: { "Content-Range": `bytes */${error.totalBytes}` },
          })
        }
        return notFoundResponse()
      }
    }
  }

  let data: Buffer
  try {
    data = await storage.get({ key })
  } catch {
    return notFoundResponse()
  }

  const total = data.byteLength

  if (rangeMatch && !download) {
    const start = Number(rangeMatch[1])
    const end = rangeMatch[2] ? Math.min(Number(rangeMatch[2]), total - 1) : total - 1
    if (!Number.isSafeInteger(start) || start < 0 || start >= total || start > end) {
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

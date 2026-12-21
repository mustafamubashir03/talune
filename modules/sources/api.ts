import { apiFetch, streamNdjson } from "@/lib/api/client"
import { filePath } from "@/lib/sources/shared"
import type {
  SourceDto,
  SourceKind,
  UploadStreamEvent,
} from "@/modules/sources/types"

export type SourceInput = {
  title: string
  kind?: SourceKind
  originalUrl?: string | null
  extractedText?: string
}

export type UploadSessionFile = {
  name: string
  size: number
  pathname: string
  contentType: string
  uploadUrl: string
}

export type UploadSession = {
  token: string
  expiresAt: number
  files: UploadSessionFile[]
}

function sourceCollectionPath(workspaceId: string) {
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/sources`
}

function sourceItemPath(workspaceId: string, sourceId: string) {
  return `${sourceCollectionPath(workspaceId)}/${encodeURIComponent(sourceId)}`
}

/**
 * Browser PUT to a presigned object-storage URL. XHR is used instead of fetch
 * only because it exposes upload progress.
 */
function putFile(input: {
  url: string
  file: File
  contentType: string
  signal?: AbortSignal
  onProgress: (loaded: number, total: number) => void
}) {
  return new Promise<void>((resolve, reject) => {
    if (input.signal?.aborted) {
      reject(new Error("Upload cancelled."))
      return
    }

    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    const cleanup = () => input.signal?.removeEventListener("abort", abort)

    xhr.open("PUT", input.url)
    xhr.setRequestHeader("Content-Type", input.contentType)
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) input.onProgress(event.loaded, event.total)
    }
    xhr.onload = () => {
      cleanup()
      if (xhr.status >= 200 && xhr.status < 300) resolve()
      else reject(new Error(`The upload failed (${xhr.status}).`))
    }
    xhr.onerror = () => {
      cleanup()
      reject(new Error("The upload failed. Check your connection and try again."))
    }
    xhr.onabort = () => {
      cleanup()
      reject(new Error("Upload cancelled."))
    }

    input.signal?.addEventListener("abort", abort, { once: true })
    xhr.send(input.file)
  })
}

async function discardUpload(
  workspaceId: string,
  token: string,
  pathnames: string[]
) {
  if (pathnames.length === 0) return
  try {
    await apiFetch(`${sourceCollectionPath(workspaceId)}/upload/discard`, {
      method: "POST",
      body: JSON.stringify({ token, pathnames }),
    })
  } catch {
    // Best effort; abandoned objects also expire and are cleaned on a schedule.
  }
}

export const sourceApi = {
  list: (workspaceId: string) =>
    apiFetch<SourceDto[]>(sourceCollectionPath(workspaceId)),

  get: (workspaceId: string, sourceId: string) =>
    apiFetch<SourceDto>(sourceItemPath(workspaceId, sourceId)),

  create: (workspaceId: string, input: SourceInput) =>
    apiFetch<SourceDto>(sourceCollectionPath(workspaceId), {
      method: "POST",
      body: JSON.stringify(input),
    }),

  update: (workspaceId: string, sourceId: string, input: Partial<SourceInput>) =>
    apiFetch<SourceDto>(sourceItemPath(workspaceId, sourceId), {
      method: "PATCH",
      body: JSON.stringify(input),
    }),

  remove: (workspaceId: string, sourceId: string) =>
    apiFetch<{ id: string }>(sourceItemPath(workspaceId, sourceId), {
      method: "DELETE",
    }),

  retry: (workspaceId: string, sourceId: string) =>
    apiFetch<SourceDto>(`${sourceItemPath(workspaceId, sourceId)}/retry`, {
      method: "POST",
    }),

  /**
   * Direct-to-object-storage upload. The server authorizes the batch and
   * returns exact pathnames; file bytes go from the browser to Vercel Blob.
   * Throws `blob_not_configured` when no Blob read-write token is available.
   */
  uploadDirect: async (
    workspaceId: string,
    files: File[],
    onEvent: (event: UploadStreamEvent) => void,
    signal?: AbortSignal
  ) => {
    const collection = sourceCollectionPath(workspaceId)
    const session = await apiFetch<UploadSession>(`${collection}/upload/session`, {
      method: "POST",
      body: JSON.stringify({
        files: files.map((file) => ({
          name: filePath(file),
          size: file.size,
        })),
      }),
      signal,
    })

    const uploaded: string[] = []

    try {
      for (const [index, file] of files.entries()) {
        const target = session.files[index]
        if (!target) {
          throw new Error("The upload session did not include every file.")
        }

        await putFile({
          url: target.uploadUrl,
          file,
          contentType: target.contentType,
          signal,
          onProgress: (loaded, total) => {
            onEvent({
              type: "uploading",
              fileName: target.name,
              index: index + 1,
              total: session.files.length,
              loaded,
              totalBytes: total,
              percentage: total > 0 ? Math.round((loaded / total) * 100) : 0,
            })
          },
        })
        uploaded.push(target.pathname)
      }
    } catch (error) {
      await discardUpload(workspaceId, session.token, uploaded)
      throw error
    }

    return streamNdjson<UploadStreamEvent>(
      `${collection}/upload/complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: session.token, pathnames: uploaded }),
      },
      onEvent,
      signal
    )
  },

  /** Local-development multipart fallback. Rejected in production. */
  upload: (
    workspaceId: string,
    files: File[],
    onEvent: (event: UploadStreamEvent) => void,
    signal?: AbortSignal
  ) => {
    const form = new FormData()
    for (const file of files) {
      form.append("files", file, filePath(file))
    }

    return streamNdjson<UploadStreamEvent>(
      `${sourceCollectionPath(workspaceId)}/upload`,
      { method: "POST", body: form },
      onEvent,
      signal
    )
  },
}

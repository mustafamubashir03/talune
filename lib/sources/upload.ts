import {
  MAX_UPLOAD_FILE_BYTES,
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_TOTAL_BYTES,
} from "@/lib/sources/constants"
import {
  canonicalContentTypeForFileName,
  expectedContentTypesForFileName,
  fileNameOf,
  isSupportedFileName,
} from "@/lib/sources/shared"

export type UploadBatch = {
  files: File[]
  totalBytes: number
}

export type UploadFileDescriptor = {
  name: string
  size: number
}

type ReadUploadResult =
  | { ok: true; batch: UploadBatch }
  | { ok: false; status: number; message: string }

// Multipart boundaries and headers add a small amount beyond the file bytes.
const MULTIPART_OVERHEAD_BYTES = 1024 * 1024

/** Sanitized final path segment. The server, never the browser, builds object keys. */
export function safeUploadFileName(name: string) {
  const cleaned = fileNameOf(name)
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/^\.+/, "")
  return cleaned || "file"
}

export function canonicalMimeForUpload(name: string) {
  return canonicalContentTypeForFileName(name)
}

export function acceptedMimesForUpload(name: string) {
  return expectedContentTypesForFileName(name)
}

/**
 * Shared byte/count/extension checks. Descriptors come either from a FileList
 * (legacy multipart) or from the upload-session request (direct uploads).
 * Sizes are only a preflight guard here; completion re-checks the stored object.
 */
export function validateUploadDescriptors(files: UploadFileDescriptor[]) {
  if (files.length === 0) {
    throw new Error("Choose at least one file to upload.")
  }

  if (files.length > MAX_UPLOAD_FILES) {
    throw new Error(`Upload at most ${MAX_UPLOAD_FILES} files at a time.`)
  }

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0)
  if (totalBytes > MAX_UPLOAD_TOTAL_BYTES) {
    throw new Error("This upload is too large. Keep it under 60 MB.")
  }

  for (const file of files) {
    if (file.size === 0) {
      throw new Error(`${fileNameOf(file.name)} is empty.`)
    }
    if (file.size > MAX_UPLOAD_FILE_BYTES) {
      throw new Error(`${fileNameOf(file.name)} is larger than 20 MB.`)
    }
    if (!isSupportedFileName(file.name)) {
      throw new Error(`${fileNameOf(file.name)} isn’t a supported file type.`)
    }
  }

  return totalBytes
}

export function validateUploadFiles(files: File[]) {
  return validateUploadDescriptors(
    files.map((file) => ({ name: file.name, size: file.size }))
  )
}

/** Legacy local-development multipart reader. Never used on Vercel/production. */
export async function readUploadRequest(
  request: Request
): Promise<ReadUploadResult> {
  const contentLength = Number(request.headers.get("content-length") ?? 0)
  if (
    Number.isFinite(contentLength) &&
    contentLength > MAX_UPLOAD_TOTAL_BYTES + MULTIPART_OVERHEAD_BYTES
  ) {
    return {
      ok: false,
      status: 413,
      message: "This upload is too large. Keep it under 60 MB.",
    }
  }

  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return {
      ok: false,
      status: 400,
      message: "The upload could not be read.",
    }
  }

  const files = formData
    .getAll("files")
    .filter((entry): entry is File => typeof entry !== "string")

  try {
    const totalBytes = validateUploadFiles(files)
    return {
      ok: true,
      batch: { files, totalBytes },
    }
  } catch (error) {
    return {
      ok: false,
      status: 400,
      message: error instanceof Error ? error.message : "Those files can’t be uploaded.",
    }
  }
}

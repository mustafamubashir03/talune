import {
  MAX_UPLOAD_FILE_BYTES,
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_TOTAL_BYTES,
} from "@/lib/sources/constants"
import { fileNameOf, isSupportedFileName } from "@/lib/sources/shared"

export type UploadBatch = {
  files: File[]
  totalBytes: number
}

type ReadUploadResult =
  | { ok: true; batch: UploadBatch }
  | { ok: false; status: number; message: string }

// Multipart boundaries and headers add a small amount beyond the file bytes.
const MULTIPART_OVERHEAD_BYTES = 1024 * 1024

export function validateUploadFiles(files: File[]) {
  if (files.length === 0) {
    throw new Error("Choose at least one file to upload.")
  }

  if (files.length > MAX_UPLOAD_FILES) {
    throw new Error(`Upload at most ${MAX_UPLOAD_FILES} files at a time.`)
  }

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0)
  if (totalBytes > MAX_UPLOAD_TOTAL_BYTES) {
    throw new Error("This upload is too large. Keep it under 30 MB.")
  }

  for (const file of files) {
    if (file.size === 0) {
      throw new Error(`${fileNameOf(file.name)} is empty.`)
    }
    if (file.size > MAX_UPLOAD_FILE_BYTES) {
      throw new Error(`${fileNameOf(file.name)} is larger than 10 MB.`)
    }
    if (!isSupportedFileName(file.name)) {
      throw new Error(`${fileNameOf(file.name)} isn’t a supported file type.`)
    }
  }
}

/** Reads and validates the multipart upload once, before the stream starts. */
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
      message: "This upload is too large. Keep it under 30 MB.",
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
    validateUploadFiles(files)
  } catch (error) {
    return {
      ok: false,
      status: 400,
      message: error instanceof Error ? error.message : "Those files can’t be uploaded.",
    }
  }

  return {
    ok: true,
    batch: {
      files,
      totalBytes: files.reduce((sum, file) => sum + file.size, 0),
    },
  }
}

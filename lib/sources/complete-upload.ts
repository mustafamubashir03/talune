import type { StorageObjectMetadata } from "@/lib/storage"
import { MAX_UPLOAD_FILE_BYTES } from "@/lib/sources/constants"

import {
  acceptedMimesForUpload,
  canonicalMimeForUpload,
} from "./upload"

export type VerifiedUpload = {
  key: string
  fileName: string
  size: number
  contentType: string
  uploadedAt: Date
  bytes: Buffer
}

export type UploadVerificationStorage = {
  head?(ref: { key: string }): Promise<StorageObjectMetadata | null>
  get(ref: { key: string }): Promise<Buffer>
}

/**
 * Stable reference persisted on the source. It is used for idempotent
 * completion, never for serving the file back (extracted text is the source).
 */
export function uploadSourceMetadata(upload: {
  key: string
  contentType: string
  size: number
  uploadedAt: Date
}) {
  return {
    upload: {
      provider: "backblaze-b2",
      key: upload.key,
      contentType: upload.contentType,
      size: upload.size,
      uploadedAt: upload.uploadedAt.toISOString(),
    },
  }
}

/**
 * Server-side completion gate. Object metadata is read from the storage
 * provider; browser-supplied size/MIME/ownership are never used to create or
 * activate sources.
 */
export async function verifyUploadedObject(
  input: { pathname: string; fileName: string; declaredSize?: number },
  storage: UploadVerificationStorage
): Promise<VerifiedUpload> {
  if (!storage.head) {
    throw new Error("Upload verification is not available.")
  }

  const metadata = await storage.head({ key: input.pathname })
  if (!metadata) {
    throw new Error("The upload did not complete. Please try again.")
  }
  if (
    !Number.isFinite(metadata.size) ||
    metadata.size <= 0 ||
    metadata.size > MAX_UPLOAD_FILE_BYTES
  ) {
    throw new Error(`${input.fileName} is outside the 20 MB upload limit.`)
  }
  if (input.declaredSize !== undefined && metadata.size > input.declaredSize) {
    throw new Error(`${input.fileName} changed size during upload.`)
  }
  if (!acceptedMimesForUpload(input.fileName).includes(metadata.contentType)) {
    throw new Error(`${input.fileName} has an unexpected file type.`)
  }

  const bytes = await storage.get({ key: input.pathname })
  if (bytes.byteLength !== metadata.size) {
    throw new Error(`${input.fileName} changed while it was being stored.`)
  }

  return {
    key: input.pathname,
    fileName: input.fileName,
    size: metadata.size,
    contentType: canonicalMimeForUpload(input.fileName),
    uploadedAt: metadata.uploadedAt,
    bytes,
  }
}

/**
 * Object-storage abstraction. Large binaries (audio/video and direct-upload
 * source files) are NEVER stored in Postgres. Production uses Backblaze B2
 * through its S3-compatible API; local development can use the filesystem.
 */

export type StorageRef = {
  provider: string
  key: string
  contentType: string
  bytes: number
}

export type StorageObjectMetadata = {
  key: string
  size: number
  contentType: string
  uploadedAt: Date
}

export type StorageListedObject = {
  key: string
  size: number
  uploadedAt: Date
}

export type StorageRange = {
  start: number
  /** Inclusive. Omit to read through the end of the object. */
  end?: number
}

export type StorageRangeResult = {
  data: Buffer
  start: number
  end: number
  totalBytes: number
}

export class StorageRangeNotSatisfiableError extends Error {
  readonly totalBytes: number

  constructor(totalBytes: number) {
    super("The requested byte range is not available.")
    this.name = "StorageRangeNotSatisfiableError"
    this.totalBytes = totalBytes
  }
}

export interface StorageProvider {
  readonly id: string
  put(input: {
    key: string
    data: Buffer | Uint8Array
    contentType: string
  }): Promise<StorageRef>
  get(ref: { key: string }): Promise<Buffer>
  delete(ref: { key: string }): Promise<void>
  /** Whether a key exists. */
  has(ref: { key: string }): Promise<boolean>

  /** Object metadata, or null when the key does not exist. */
  head?(ref: { key: string }): Promise<StorageObjectMetadata | null>
  /** Reads one byte range without buffering the whole object. */
  getRange?(ref: { key: string }, range: StorageRange): Promise<StorageRangeResult>
  /** Lists objects under a prefix, bounded by maxObjects. */
  list?(
    prefix: string,
    options?: { maxObjects?: number }
  ): Promise<StorageListedObject[]>
  /** Short-lived direct-upload URL for one exact key and content type. */
  presignPut?(input: {
    key: string
    contentType: string
    expiresInSeconds?: number
  }): Promise<string>
}

let provider: StorageProvider | null = null

export function setStorageProvider(p: StorageProvider) {
  provider = p
}

import { isB2Configured } from "./b2-config"

export { isB2Configured }

/**
 * The local adapter is an explicit development convenience. On Vercel or in
 * production it is never selected, even if storage credentials are missing.
 */
export function shouldUseLocalStorage() {
  const mode = process.env.STORAGE_PROVIDER?.trim().toLowerCase()
  const production =
    process.env.VERCEL === "1" || process.env.NODE_ENV === "production"

  // Production never persists binaries to the deployment filesystem, even if
  // a local override was left in the environment.
  if (production) return false
  if (mode === "local") return true
  if (mode === "b2") return false
  return !isB2Configured()
}

export async function getStorageProvider(): Promise<StorageProvider> {
  if (provider) return provider

  if (shouldUseLocalStorage()) {
    const { LocalFileStorageProvider } = await import("./local")
    provider = new LocalFileStorageProvider()
    return provider
  }

  if (!isB2Configured()) {
    throw new Error(
      "Object storage is not configured. Set B2_ENDPOINT, B2_REGION, B2_BUCKET, B2_ACCESS_KEY_ID and B2_SECRET_ACCESS_KEY."
    )
  }

  const { B2StorageProvider } = await import("./b2")
  provider = new B2StorageProvider()
  return provider
}

/** Namespaced key; rejects traversal. */
export function safeKey(parts: string[]): string {
  return parts
    .map((p) => p.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, ""))
    .filter(Boolean)
    .join("/")
}

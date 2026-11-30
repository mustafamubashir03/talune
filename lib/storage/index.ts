/**
 * Object-storage abstraction. Large binaries (audio/video) are NEVER stored in
 * Postgres. The default provider writes to a local directory; an S3/R2/
 * Supabase-style provider can be added without touching call sites.
 */

export type StorageRef = {
  provider: string
  key: string
  contentType: string
  bytes: number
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
}

let provider: StorageProvider | null = null

export function setStorageProvider(p: StorageProvider) {
  provider = p
}

export async function getStorageProvider(): Promise<StorageProvider> {
  if (provider) return provider
  const { LocalFileStorageProvider } = await import("./local")
  provider = new LocalFileStorageProvider()
  return provider
}

/** Namespaced key; rejects traversal. */
export function safeKey(parts: string[]): string {
  return parts
    .map((p) => p.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, ""))
    .filter(Boolean)
    .join("/")
}

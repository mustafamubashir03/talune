import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"

import type { StorageProvider, StorageRef } from "./index"

/**
 * Local filesystem storage. Files live OUTSIDE `public/` and are served only
 * through authorized API routes. Root = STORAGE_DIR (default `.talune-storage`).
 */
export class LocalFileStorageProvider implements StorageProvider {
  readonly id = "local-file"
  private readonly root: string

  constructor(root?: string) {
    this.root = path.resolve(/*turbopackIgnore: true*/ root ?? process.env.STORAGE_DIR?.trim() ?? ".talune-storage")
  }

  private resolveKey(key: string): string {
    const cleaned = key.replace(/\\/g, "/").split("/").filter((s) => s && s !== "." && s !== "..").join("/")
    const full = path.resolve(this.root, cleaned)
    if (full !== this.root && !full.startsWith(this.root + path.sep)) {
      throw new Error("Invalid storage key")
    }
    return full
  }

  async put(input: { key: string; data: Buffer | Uint8Array; contentType: string }): Promise<StorageRef> {
    const full = this.resolveKey(input.key)
    await mkdir(path.dirname(full), { recursive: true })
    const data = Buffer.from(input.data)
    await writeFile(full, data)
    return { provider: this.id, key: input.key, contentType: input.contentType, bytes: data.byteLength }
  }

  async get(ref: { key: string }): Promise<Buffer> {
    return readFile(this.resolveKey(ref.key))
  }

  async delete(ref: { key: string }): Promise<void> {
    await rm(this.resolveKey(ref.key), { force: true })
  }

  async has(ref: { key: string }): Promise<boolean> {
    try {
      await stat(this.resolveKey(ref.key))
      return true
    } catch {
      return false
    }
  }
}

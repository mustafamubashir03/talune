import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"

import {
  StorageRangeNotSatisfiableError,
  type StorageListedObject,
  type StorageObjectMetadata,
  type StorageProvider,
  type StorageRange,
  type StorageRangeResult,
  type StorageRef,
} from "./index"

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

  async head(ref: { key: string }): Promise<StorageObjectMetadata | null> {
    try {
      const info = await stat(this.resolveKey(ref.key))
      return {
        key: ref.key,
        size: info.size,
        contentType: "application/octet-stream",
        uploadedAt: info.mtime,
      }
    } catch {
      return null
    }
  }

  async getRange(
    ref: { key: string },
    range: StorageRange
  ): Promise<StorageRangeResult> {
    const data = await this.get(ref)
    if (range.start < 0 || range.start >= data.byteLength) {
      throw new StorageRangeNotSatisfiableError(data.byteLength)
    }
    const end = Math.min(range.end ?? data.byteLength - 1, data.byteLength - 1)
    if (end < range.start) {
      throw new StorageRangeNotSatisfiableError(data.byteLength)
    }
    return {
      data: data.subarray(range.start, end + 1),
      start: range.start,
      end,
      totalBytes: data.byteLength,
    }
  }

  async list(
    prefix: string,
    options: { maxObjects?: number } = {}
  ): Promise<StorageListedObject[]> {
    const maxObjects = Math.max(1, options.maxObjects ?? 1000)
    const base = this.resolveKey(prefix)
    const results: StorageListedObject[] = []

    const addFile = async (fullPath: string) => {
      if (results.length >= maxObjects) return
      const info = await stat(fullPath)
      results.push({
        key: path.relative(this.root, fullPath).split(path.sep).join("/"),
        size: info.size,
        uploadedAt: info.mtime,
      })
    }

    const walk = async (directory: string) => {
      if (results.length >= maxObjects) return
      let entries
      try {
        entries = await readdir(directory, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (results.length >= maxObjects) return
        const fullPath = path.join(directory, entry.name)
        if (entry.isDirectory()) await walk(fullPath)
        else if (entry.isFile()) await addFile(fullPath)
      }
    }

    try {
      const info = await stat(base)
      if (info.isFile()) await addFile(base)
      else if (info.isDirectory()) await walk(base)
    } catch {
      return []
    }

    return results
  }
}

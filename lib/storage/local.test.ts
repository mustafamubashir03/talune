import { mkdtemp, readFile, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { LocalFileStorageProvider } from "./local"

let root: string
let provider: LocalFileStorageProvider

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "talune-storage-"))
  provider = new LocalFileStorageProvider(root)
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe("local storage adapter", () => {
  it("round-trips objects by key", async () => {
    const data = Buffer.from("local bytes")
    const ref = await provider.put({
      key: "audio-overviews/ws-1/art-1/overview.mp3",
      data,
      contentType: "audio/mpeg",
    })

    expect(ref).toMatchObject({
      provider: "local-file",
      key: "audio-overviews/ws-1/art-1/overview.mp3",
      contentType: "audio/mpeg",
      bytes: data.byteLength,
    })
    expect(await provider.has({ key: ref.key })).toBe(true)
    expect(await provider.get({ key: ref.key })).toEqual(data)

    await provider.delete({ key: ref.key })
    expect(await provider.has({ key: ref.key })).toBe(false)
    // Deleting twice is safe.
    await provider.delete({ key: ref.key })
  })

  it("reads byte ranges, metadata, and bounded listings", async () => {
    await provider.put({
      key: "uploads/a.txt",
      data: Buffer.from("0123456789"),
      contentType: "text/plain",
    })
    await provider.put({
      key: "uploads/nested/b.txt",
      data: Buffer.from("b"),
      contentType: "text/plain",
    })

    const range = await provider.getRange(
      { key: "uploads/a.txt" },
      { start: 2, end: 5 }
    )
    expect(range.data.toString()).toBe("2345")
    expect(range).toMatchObject({ start: 2, end: 5, totalBytes: 10 })

    await expect(
      provider.getRange({ key: "uploads/a.txt" }, { start: 20 })
    ).rejects.toThrow("range")

    expect((await provider.head({ key: "uploads/a.txt" }))?.size).toBe(10)
    expect(await provider.head({ key: "missing.txt" })).toBeNull()

    const listed = await provider.list("uploads/")
    expect(listed.map((object) => object.key).sort()).toEqual([
      "uploads/a.txt",
      "uploads/nested/b.txt",
    ])
    expect(await provider.list("uploads/", { maxObjects: 1 })).toHaveLength(1)
  })

  it("neutralizes traversal segments instead of escaping the root", async () => {
    await provider.put({
      key: "../../escape.txt",
      data: Buffer.from("contained"),
      contentType: "text/plain",
    })

    expect(await readFile(path.join(root, "escape.txt"), "utf8")).toBe(
      "contained"
    )
  })

  it("rejects reads of missing keys", async () => {
    await expect(provider.get({ key: "missing.bin" })).rejects.toThrow()
  })
})

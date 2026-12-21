import { describe, expect, it } from "vitest"

import type { StorageObjectMetadata } from "@/lib/storage"

import { MAX_UPLOAD_FILE_BYTES } from "./constants"
import {
  uploadSourceMetadata,
  verifyUploadedObject,
  type UploadVerificationStorage,
} from "./complete-upload"

const uploadedAt = new Date("2026-12-21T12:00:00Z")

function metadata(overrides: Partial<StorageObjectMetadata> = {}): StorageObjectMetadata {
  return {
    key: "uploads/a.pdf",
    size: 10,
    contentType: "application/pdf",
    uploadedAt,
    ...overrides,
  }
}

function storage(
  head: StorageObjectMetadata | null,
  bytes = Buffer.alloc(0)
): UploadVerificationStorage {
  return {
    head: async () => head,
    get: async () => bytes,
  }
}

describe("uploaded object verification", () => {
  it("rejects an object that never finished uploading", async () => {
    await expect(
      verifyUploadedObject(
        { pathname: "uploads/a.pdf", fileName: "a.pdf" },
        storage(null)
      )
    ).rejects.toThrow("did not complete")
  })

  it("rejects an object over the per-file limit", async () => {
    await expect(
      verifyUploadedObject(
        { pathname: "uploads/a.pdf", fileName: "a.pdf" },
        storage(metadata({ size: MAX_UPLOAD_FILE_BYTES + 1 }))
      )
    ).rejects.toThrow("20 MB upload limit")
  })

  it("rejects an object larger than the signed session declared", async () => {
    await expect(
      verifyUploadedObject(
        { pathname: "uploads/a.pdf", fileName: "a.pdf", declaredSize: 5 },
        storage(metadata({ size: 6 }))
      )
    ).rejects.toThrow("changed size")
  })

  it("rejects a content type the extension cannot produce", async () => {
    await expect(
      verifyUploadedObject(
        { pathname: "uploads/a.pdf", fileName: "a.pdf" },
        storage(metadata({ contentType: "text/html" }))
      )
    ).rejects.toThrow("unexpected file type")
  })

  it("rejects when stored bytes disagree with object metadata", async () => {
    await expect(
      verifyUploadedObject(
        { pathname: "uploads/a.txt", fileName: "a.txt" },
        storage(metadata({ size: 20, contentType: "text/plain" }), Buffer.from("short"))
      )
    ).rejects.toThrow("changed while it was being stored")
  })

  it("returns server-owned metadata and bytes on success", async () => {
    const result = await verifyUploadedObject(
      { pathname: "uploads/a.txt", fileName: "a.txt" },
      storage(metadata({ size: 5, contentType: "text/plain" }), Buffer.from("hello"))
    )

    expect(result).toMatchObject({
      key: "uploads/a.txt",
      fileName: "a.txt",
      size: 5,
      contentType: "text/plain",
      uploadedAt,
    })
    expect(result.bytes.toString()).toBe("hello")
  })
})

describe("upload source metadata", () => {
  it("stores the verified object reference for idempotent completion", () => {
    expect(
      uploadSourceMetadata({
        key: "uploads/u/w/b/1-notes.txt",
        contentType: "text/plain",
        size: 5,
        uploadedAt,
      })
    ).toEqual({
      upload: {
        provider: "backblaze-b2",
        key: "uploads/u/w/b/1-notes.txt",
        contentType: "text/plain",
        size: 5,
        uploadedAt: uploadedAt.toISOString(),
      },
    })
  })
})

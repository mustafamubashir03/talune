import { describe, expect, it } from "vitest"

import {
  MAX_UPLOAD_FILE_BYTES,
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_TOTAL_BYTES,
} from "./constants"
import {
  acceptedMimesForUpload,
  canonicalMimeForUpload,
  safeUploadFileName,
  validateUploadDescriptors,
} from "./upload"

const descriptor = (name: string, size: number) => ({ name, size })

describe("upload descriptor validation", () => {
  it("accepts a batch exactly at the per-file and total limits", () => {
    const files = Array.from({ length: 3 }, (_, index) =>
      descriptor(`paper-${index}.pdf`, MAX_UPLOAD_FILE_BYTES)
    )
    expect(validateUploadDescriptors(files)).toBe(MAX_UPLOAD_TOTAL_BYTES)
  })

  it("rejects an empty batch", () => {
    expect(() => validateUploadDescriptors([])).toThrow("Choose at least one file")
  })

  it("rejects more than the file-count limit", () => {
    const files = Array.from({ length: MAX_UPLOAD_FILES + 1 }, (_, index) =>
      descriptor(`note-${index}.txt`, 1)
    )
    expect(() => validateUploadDescriptors(files)).toThrow(
      `at most ${MAX_UPLOAD_FILES} files`
    )
  })

  it("rejects a file over 20 MB", () => {
    expect(() =>
      validateUploadDescriptors([
        descriptor("big.pdf", MAX_UPLOAD_FILE_BYTES + 1),
      ])
    ).toThrow("larger than 20 MB")
  })

  it("rejects a batch over 60 MB", () => {
    expect(() =>
      validateUploadDescriptors([
        descriptor("a.pdf", 20 * 1024 * 1024),
        descriptor("b.pdf", 20 * 1024 * 1024),
        descriptor("c.pdf", 20 * 1024 * 1024 + 1),
      ])
    ).toThrow("under 60 MB")
  })

  it("rejects empty and unsupported files", () => {
    expect(() => validateUploadDescriptors([descriptor("empty.txt", 0)])).toThrow(
      "is empty"
    )
    expect(() =>
      validateUploadDescriptors([descriptor("script.exe", 10)])
    ).toThrow("isn’t a supported file type")
  })
})

describe("upload file naming", () => {
  it("keeps only a sanitized final path segment", () => {
    expect(safeUploadFileName("folder/sub dir/My Notes!.txt")).toBe(
      "My_Notes_.txt"
    )
    expect(safeUploadFileName("../../.env")).toBe("env")
    expect(safeUploadFileName("")).toBe("file")
  })

  it("derives canonical MIME types from the validated extension", () => {
    expect(canonicalMimeForUpload("notes.md")).toBe("text/markdown")
    expect(canonicalMimeForUpload("paper.pdf")).toBe("application/pdf")
    expect(acceptedMimesForUpload("notes.txt")).toContain("text/plain")
    expect(acceptedMimesForUpload("paper.pdf")).not.toContain("text/plain")
  })
})

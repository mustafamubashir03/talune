import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { MAX_UPLOAD_FILE_BYTES } from "./constants"
import {
  createUploadSession,
  uploadIndexForPathname,
  uploadPathnames,
  verifyUploadSessionToken,
} from "./upload-session"

const files = [
  { name: "notes.txt", size: 10 },
  { name: "paper.pdf", size: 20 },
]
const owner = { userId: "user-1", workspaceId: "workspace-1" }

beforeEach(() => {
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret")
  vi.stubEnv("UPLOAD_SESSION_SECRET", "")
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe("upload sessions", () => {
  it("round-trips and binds pathnames to the owner and batch", () => {
    const { payload, token } = createUploadSession({ ...owner, files })
    const verified = verifyUploadSessionToken(token, owner)

    expect(verified.batchId).toBe(payload.batchId)
    expect(verified.files).toEqual(files)

    const pathnames = uploadPathnames(verified)
    expect(pathnames[0]).toMatch(
      /^uploads\/user-1\/workspace-1\/[0-9a-f-]+\/1-notes\.txt$/
    )
    expect(uploadIndexForPathname(pathnames[1]!, verified)).toBe(1)
    expect(() => uploadIndexForPathname("uploads/other/1-notes.txt", verified)).toThrow(
      "does not belong"
    )
  })

  it("rejects a tampered signature or payload", () => {
    const { token } = createUploadSession({ ...owner, files })
    expect(() =>
      verifyUploadSessionToken(`${token.slice(0, -1)}x`, owner)
    ).toThrow("Invalid upload session")

    const [payload, signature] = token.split(".")
    const decoded = JSON.parse(Buffer.from(payload!, "base64url").toString())
    decoded.workspaceId = "workspace-2"
    const forged = `${Buffer.from(JSON.stringify(decoded)).toString("base64url")}.${signature}`
    expect(() => verifyUploadSessionToken(forged, owner)).toThrow(
      "Invalid upload session"
    )
  })

  it("rejects another user or workspace", () => {
    const { token } = createUploadSession({ ...owner, files })
    expect(() =>
      verifyUploadSessionToken(token, { ...owner, userId: "user-2" })
    ).toThrow("another account or workspace")
    expect(() =>
      verifyUploadSessionToken(token, { ...owner, workspaceId: "workspace-2" })
    ).toThrow("another account or workspace")
  })

  it("expires after the session TTL", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-21T12:00:00Z"))
    const { token } = createUploadSession({ ...owner, files })
    vi.advanceTimersByTime(16 * 60_000)
    expect(() => verifyUploadSessionToken(token, owner)).toThrow("expired")
  })

  it("refuses to create oversized or empty sessions", () => {
    expect(() =>
      createUploadSession({
        ...owner,
        files: [{ name: "big.pdf", size: MAX_UPLOAD_FILE_BYTES + 1 }],
      })
    ).toThrow("larger than 20 MB")
    expect(() =>
      createUploadSession({ ...owner, files: [{ name: "empty.txt", size: 0 }] })
    ).toThrow("is empty")
  })

  it("fails closed when no signing secret is configured", () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "")
    vi.stubEnv("UPLOAD_SESSION_SECRET", "")
    expect(() => createUploadSession({ ...owner, files })).toThrow(
      "not configured"
    )
  })
})

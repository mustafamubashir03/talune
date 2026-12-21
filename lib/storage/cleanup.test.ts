import { afterEach, describe, expect, it, vi } from "vitest"

import { cleanupOrphanedObjects } from "./cleanup"

const now = Date.parse("2026-12-21T12:00:00Z")
const stale = new Date(now - 7 * 60 * 60_000)
const recent = new Date(now - 60_000)

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("storage cleanup", () => {
  it("skips when object storage is not configured and no dependencies are supplied", async () => {
    vi.stubEnv("B2_ENDPOINT", "")
    vi.stubEnv("B2_REGION", "")
    vi.stubEnv("B2_BUCKET", "")
    vi.stubEnv("B2_ACCESS_KEY_ID", "")
    vi.stubEnv("B2_SECRET_ACCESS_KEY", "")

    const result = await cleanupOrphanedObjects({ now })
    expect(result).toMatchObject({ skipped: true, deletedUploads: 0, deletedAudio: 0 })
  })

  it("deletes stale upload objects and keeps recent ones", async () => {
    const deleted: string[] = []
    const result = await cleanupOrphanedObjects({
      now,
      listObjects: async (prefix) =>
        prefix === "uploads/"
          ? [
              { pathname: "uploads/u/w/b/1-old.pdf", uploadedAt: stale },
              { pathname: "uploads/u/w/b/2-new.pdf", uploadedAt: recent },
            ]
          : [],
      deleteObjects: async (pathnames) => {
        deleted.push(...pathnames)
      },
      findArtifacts: async () => [],
    })

    expect(deleted).toEqual(["uploads/u/w/b/1-old.pdf"])
    expect(result).toMatchObject({
      skipped: false,
      scannedUploads: 2,
      deletedUploads: 1,
      deletedAudio: 0,
    })
  })

  it("keeps audio that a ready artifact still references", async () => {
    const key = "audio-overviews/ws-1/art-1/overview.mp3"
    const deleted: string[] = []
    const result = await cleanupOrphanedObjects({
      now,
      listObjects: async (prefix) =>
        prefix === "audio-overviews/"
          ? [{ pathname: key, uploadedAt: stale }]
          : [],
      deleteObjects: async (pathnames) => {
        deleted.push(...pathnames)
      },
      findArtifacts: async () => [
        { id: "art-1", workspaceId: "ws-1", content: { audio: { key } } },
      ],
    })

    expect(deleted).toEqual([])
    expect(result.deletedAudio).toBe(0)
  })

  it("deletes unreferenced audio and audio owned by another workspace", async () => {
    const referenced = "audio-overviews/ws-1/art-1/overview.mp3"
    const wrongWorkspace = "audio-overviews/ws-1/art-2/overview.mp3"
    const orphaned = "audio-overviews/ws-1/art-3/overview.mp3"
    const deleted: string[] = []

    const result = await cleanupOrphanedObjects({
      now,
      listObjects: async (prefix) =>
        prefix === "audio-overviews/"
          ? [referenced, wrongWorkspace, orphaned].map((pathname) => ({
              pathname,
              uploadedAt: stale,
            }))
          : [],
      deleteObjects: async (pathnames) => {
        deleted.push(...pathnames)
      },
      findArtifacts: async () => [
        { id: "art-1", workspaceId: "ws-1", content: { audio: { key: referenced } } },
        { id: "art-2", workspaceId: "ws-2", content: { audio: { key: wrongWorkspace } } },
      ],
    })

    expect(deleted.sort()).toEqual([orphaned, wrongWorkspace].sort())
    expect(result.deletedAudio).toBe(2)
  })

  it("ignores recent audio even when unreferenced", async () => {
    const key = "audio-overviews/ws-1/art-1/overview.mp3"
    const deleted: string[] = []
    await cleanupOrphanedObjects({
      now,
      listObjects: async (prefix) =>
        prefix === "audio-overviews/"
          ? [{ pathname: key, uploadedAt: recent }]
          : [],
      deleteObjects: async (pathnames) => {
        deleted.push(...pathnames)
      },
      findArtifacts: async () => [],
    })

    expect(deleted).toEqual([])
  })
})

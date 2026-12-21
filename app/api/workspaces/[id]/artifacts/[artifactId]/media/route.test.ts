import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  getSessionUser: vi.fn(),
  getOwnedWorkspace: vi.fn(),
  findFirst: vi.fn(),
  getStorageProvider: vi.fn(),
}))

vi.mock("@/modules/auth/actions", () => ({
  getSessionUser: mocks.getSessionUser,
  unauthorizedResponse: () => new Response(null, { status: 401 }),
  notFoundResponse: () => new Response(null, { status: 404 }),
}))
vi.mock("@/modules/workspaces/service", () => ({
  getOwnedWorkspace: mocks.getOwnedWorkspace,
}))
vi.mock("@/lib/prisma", () => ({
  prisma: { artifact: { findFirst: mocks.findFirst } },
}))
vi.mock("@/lib/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storage")>()
  return { ...actual, getStorageProvider: mocks.getStorageProvider }
})

import { StorageRangeNotSatisfiableError } from "@/lib/storage"

import { GET } from "./route"

const fullObject = Buffer.from("0123456789")
const getRange = vi.fn(
  async (_ref: { key: string }, range: { start: number; end?: number }) => {
    if (range.start >= fullObject.byteLength) {
      throw new StorageRangeNotSatisfiableError(fullObject.byteLength)
    }
    const end = Math.min(range.end ?? fullObject.byteLength - 1, fullObject.byteLength - 1)
    return {
      data: fullObject.subarray(range.start, end + 1),
      start: range.start,
      end,
      totalBytes: fullObject.byteLength,
    }
  }
)

const context = {
  params: Promise.resolve({ id: "ws-1", artifactId: "art-1" }),
} as never
const key = "audio-overviews/ws-1/art-1/overview.mp3"
const url = (search = `?key=${encodeURIComponent(key)}`) =>
  `http://localhost/api/workspaces/ws-1/artifacts/art-1/media${search}`

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getSessionUser.mockResolvedValue({ id: "user-1" })
  mocks.getOwnedWorkspace.mockResolvedValue({ id: "ws-1" })
  mocks.findFirst.mockResolvedValue({
    id: "art-1",
    content: { audio: { key, contentType: "audio/mpeg" } },
  })
  mocks.getStorageProvider.mockResolvedValue({
    get: vi.fn(async () => fullObject),
    getRange,
  })
})

describe("artifact media route", () => {
  it("requires a session", async () => {
    mocks.getSessionUser.mockResolvedValue(null)
    expect((await GET(new Request(url()), context)).status).toBe(401)
  })

  it("hides workspaces the user does not own", async () => {
    mocks.getOwnedWorkspace.mockResolvedValue(null)
    expect((await GET(new Request(url()), context)).status).toBe(404)
  })

  it("rejects keys not persisted in the artifact", async () => {
    const response = await GET(new Request(url("?key=other.mp3")), context)
    expect(response.status).toBe(404)
  })

  it("does not leak storage errors", async () => {
    mocks.getStorageProvider.mockResolvedValue({
      get: vi.fn(async () => {
        throw new Error("store unavailable")
      }),
    })
    expect((await GET(new Request(url()), context)).status).toBe(404)
  })

  it("streams the full object with range support advertised", async () => {
    const response = await GET(new Request(url()), context)
    expect(response.status).toBe(200)
    expect(response.headers.get("Content-Type")).toBe("audio/mpeg")
    expect(response.headers.get("Accept-Ranges")).toBe("bytes")
    expect(await response.text()).toBe("0123456789")
  })

  it("serves byte ranges for audio seeking through the storage provider", async () => {
    const response = await GET(
      new Request(url(), { headers: { range: "bytes=2-5" } }),
      context
    )
    expect(response.status).toBe(206)
    expect(response.headers.get("Content-Range")).toBe("bytes 2-5/10")
    expect(await response.text()).toBe("2345")
    expect(getRange).toHaveBeenCalledWith({ key }, { start: 2, end: 5 })
  })

  it("falls back to slicing when the provider has no range API", async () => {
    mocks.getStorageProvider.mockResolvedValueOnce({
      get: vi.fn(async () => fullObject),
    })
    const response = await GET(
      new Request(url(), { headers: { range: "bytes=2-5" } }),
      context
    )
    expect(response.status).toBe(206)
    expect(await response.text()).toBe("2345")
  })

  it("rejects an unsatisfiable range", async () => {
    const response = await GET(
      new Request(url(), { headers: { range: "bytes=20-" } }),
      context
    )
    expect(response.status).toBe(416)
    expect(response.headers.get("Content-Range")).toBe("bytes */10")
  })
})

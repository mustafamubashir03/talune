import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { StorageBudgetExceededError } from "@/lib/storage/budget"
import { verifyUploadSessionToken } from "@/lib/sources/upload-session"

const mocks = vi.hoisted(() => ({
  getSessionUser: vi.fn(),
  getOwnedWorkspace: vi.fn(),
  getStorageProvider: vi.fn(),
  reserveStorage: vi.fn(),
  releaseExpired: vi.fn(),
}))

vi.mock("@/modules/auth/actions", () => ({
  getSessionUser: mocks.getSessionUser,
  unauthorizedResponse: () => new Response(null, { status: 401 }),
  notFoundResponse: () => new Response(null, { status: 404 }),
}))
vi.mock("@/modules/workspaces/service", () => ({
  getOwnedWorkspace: mocks.getOwnedWorkspace,
}))
vi.mock("@/lib/storage", () => ({
  getStorageProvider: mocks.getStorageProvider,
}))
vi.mock("@/lib/storage/budget", () => ({
  reserveStorage: mocks.reserveStorage,
  releaseExpiredStorageReservations: mocks.releaseExpired,
  StorageBudgetExceededError: class StorageBudgetExceededError extends Error {},
}))

import { POST } from "./route"

const context = { params: Promise.resolve({ id: "ws-1" }) } as never

const request = (files: Array<{ name: string; size: number }>) =>
  new Request("http://localhost/api/workspaces/ws-1/sources/upload/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ files }),
  })

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret")
  vi.stubEnv("UPLOAD_SESSION_SECRET", "")
  mocks.getSessionUser.mockResolvedValue({ id: "user-1" })
  mocks.getOwnedWorkspace.mockResolvedValue({ id: "ws-1" })
  mocks.getStorageProvider.mockResolvedValue({
    presignPut: vi.fn(
      async ({ key }: { key: string }) => `https://b2.example/${key}?sig`
    ),
  })
  mocks.reserveStorage.mockResolvedValue({ totalBytes: 30n, alerts: [] })
  mocks.releaseExpired.mockResolvedValue(0)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("upload session route", () => {
  it("requires a session and an owned workspace", async () => {
    mocks.getSessionUser.mockResolvedValueOnce(null)
    expect((await POST(request([{ name: "a.txt", size: 1 }]), context)).status).toBe(
      401
    )

    mocks.getOwnedWorkspace.mockResolvedValueOnce(null)
    expect((await POST(request([{ name: "a.txt", size: 1 }]), context)).status).toBe(
      404
    )
  })

  it("reports missing storage configuration so the client can fall back", async () => {
    mocks.getStorageProvider.mockResolvedValueOnce({})
    const response = await POST(request([{ name: "a.txt", size: 1 }]), context)
    const body = (await response.json()) as { error: { code: string } }

    expect(response.status).toBe(503)
    expect(body.error.code).toBe("storage_not_configured")
  })

  it("validates counts and sizes before issuing a session", async () => {
    const tooMany = Array.from({ length: 31 }, (_, index) => ({
      name: `note-${index}.txt`,
      size: 1,
    }))
    expect((await POST(request(tooMany), context)).status).toBe(400)

    const tooLarge = await POST(
      request([{ name: "big.pdf", size: 21 * 1024 * 1024 }]),
      context
    )
    expect(tooLarge.status).toBe(400)
    expect(
      ((await tooLarge.json()) as { error: { message: string } }).error.message
    ).toContain("20 MB")
  })

  it("blocks the batch when the storage budget is exhausted", async () => {
    mocks.reserveStorage.mockRejectedValueOnce(new StorageBudgetExceededError(1n))
    const response = await POST(request([{ name: "a.txt", size: 1 }]), context)
    const body = (await response.json()) as { error: { code: string } }

    expect(response.status).toBe(507)
    expect(body.error.code).toBe("storage_budget_exceeded")
  })

  it("returns owner-bound pathnames, presigned URLs, and a verifiable token", async () => {
    const response = await POST(
      request([
        { name: "folder/notes.txt", size: 10 },
        { name: "paper.pdf", size: 20 },
      ]),
      context
    )
    const body = (await response.json()) as {
      success: true
      data: {
        token: string
        files: Array<{
          name: string
          pathname: string
          contentType: string
          uploadUrl: string
        }>
      }
    }

    expect(response.status).toBe(200)
    expect(body.data.files[0]).toMatchObject({
      name: "notes.txt",
      contentType: "text/plain",
    })
    expect(body.data.files[0]!.pathname).toMatch(
      /^uploads\/user-1\/ws-1\/[0-9a-f-]+\/1-notes\.txt$/
    )
    expect(body.data.files[0]!.uploadUrl).toContain("b2.example")
    expect(mocks.reserveStorage).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ bytes: 10, expiresAt: expect.any(Date) }),
        expect.objectContaining({ bytes: 20, expiresAt: expect.any(Date) }),
      ])
    )

    const verified = verifyUploadSessionToken(body.data.token, {
      userId: "user-1",
      workspaceId: "ws-1",
    })
    expect(verified.files).toHaveLength(2)
    expect(() =>
      verifyUploadSessionToken(body.data.token, {
        userId: "user-1",
        workspaceId: "ws-2",
      })
    ).toThrow("another account or workspace")
  })
})

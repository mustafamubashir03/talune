import { beforeEach, describe, expect, it, vi } from "vitest"

import { runArtifactGraphStream } from "@/lib/ai/artifact-graph"
import { createFailedArtifact } from "@/modules/artifacts/service"
import { getSessionUser } from "@/modules/auth/actions"
import { getOwnedWorkspace, getReadySourceIds } from "@/modules/workspaces/service"
import { parseJsonBody } from "@/lib/api/request"

import { POST } from "./route"

vi.mock("@/lib/ai/artifact-graph", () => ({ runArtifactGraphStream: vi.fn() }))
vi.mock("@/lib/api/request", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/request")>()
  return { ...actual, parseJsonBody: vi.fn() }
})
vi.mock("@/modules/auth/actions", () => ({
  getSessionUser: vi.fn(),
  internalServerErrorResponse: vi.fn(() => new Response(null, { status: 500 })),
  notFoundResponse: vi.fn(() => new Response(null, { status: 404 })),
  unauthorizedResponse: vi.fn(() => new Response(null, { status: 401 })),
}))
vi.mock("@/modules/workspaces/service", () => ({
  getOwnedWorkspace: vi.fn(),
  getReadySourceIds: vi.fn(),
}))
vi.mock("@/modules/artifacts/service", () => ({
  appendArtifactContent: vi.fn(),
  createArtifact: vi.fn(),
  createFailedArtifact: vi.fn(),
  findOwnedArtifact: vi.fn(),
  listArtifacts: vi.fn(),
  serializeArtifact: vi.fn((value) => value),
}))

const mockGraph = runArtifactGraphStream as unknown as ReturnType<typeof vi.fn>
const mockParse = parseJsonBody as unknown as ReturnType<typeof vi.fn>
const mockUser = getSessionUser as unknown as ReturnType<typeof vi.fn>
const mockWorkspace = getOwnedWorkspace as unknown as ReturnType<typeof vi.fn>
const mockReady = getReadySourceIds as unknown as ReturnType<typeof vi.fn>
const mockFailed = createFailedArtifact as unknown as ReturnType<typeof vi.fn>

const context = {
  params: Promise.resolve({ id: "workspace-1" }),
} as never

const requestBody = {
  type: "GLOSSARY",
  sourceIds: ["source-1"],
}

describe("artifact generation route", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUser.mockResolvedValue({ id: "user-1" })
    mockWorkspace.mockResolvedValue({ id: "workspace-1" })
    mockReady.mockReturnValue(["source-1"])
    mockParse.mockResolvedValue({ ok: true, data: requestBody })
    mockFailed.mockImplementation(async (input) => ({ id: "failed-1", ...input }))
  })

  it("persists attempt diagnostics when generation returns no content", async () => {
    mockGraph.mockImplementation((_input, config) => {
      config.onDiagnostic?.({
        attempt: 1,
        code: "invalid_json",
        message: "The response was not valid JSON.",
        strategy: "tool",
        failureStage: "no_candidate",
        model: "test/free-model",
      })
      return {
        next: async () => ({ done: true, value: { content: null, error: null } }),
      }
    })

    const response = await POST(new Request("http://localhost"), context)
    await response.text()

    expect(mockFailed).toHaveBeenCalledTimes(1)
    const input = mockFailed.mock.calls[0]![0] as Record<string, unknown>
    expect(input.errorMessage).toBe("The model did not return usable content. Try again.")
    expect(input.generationDiagnostics).toMatchObject({
      code: "invalid_json",
      attempts: 1,
      recovered: false,
      attemptLog: [
        expect.objectContaining({
          code: "invalid_json",
          failureStage: "no_candidate",
          model: "test/free-model",
        }),
      ],
    })
  })

  it("persists fallback diagnostics when the stream throws", async () => {
    mockGraph.mockImplementation(() => {
      throw new Error("Generation failed (rate_limited, 3 attempts): slow down")
    })

    const response = await POST(new Request("http://localhost"), context)
    const body = await response.text()

    expect(body).toContain("rate_limited")
    expect(mockFailed).toHaveBeenCalledTimes(1)
    const input = mockFailed.mock.calls[0]![0] as Record<string, unknown>
    expect(input.errorMessage).toContain("rate_limited, 3 attempts")
    expect(input.generationDiagnostics).toMatchObject({
      code: "provider_error",
      attempts: 1,
      recovered: false,
    })
  })
})

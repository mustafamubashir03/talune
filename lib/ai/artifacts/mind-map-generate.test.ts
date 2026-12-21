import { beforeEach, describe, expect, it, vi, type Mock } from "vitest"

import { invokeStructured, StructuredOutputError } from "../structured"
import { generateMindMapArtifact } from "./mind-map-generate"

vi.mock("../structured", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../structured")>()
  return { ...actual, invokeStructured: vi.fn() }
})

const mockInvoke = invokeStructured as unknown as Mock
const labels = [
  { refId: "S1", sourceId: "source-1", sourceTitle: "Lecture notes" },
]

const rawMap = {
  centralTopic: "Database systems",
  title: "Database systems",
  summary: "Core concepts.",
  nodes: [
    {
      id: "central",
      label: "Database systems",
      kind: "central",
      sourceRefs: ["S1"],
    },
  ],
  edges: [],
}

describe("generateMindMapArtifact", () => {
  beforeEach(() => {
    mockInvoke.mockReset()
    mockInvoke.mockResolvedValue(rawMap)
  })

  it("uses the shared structured transport with the detailed token budget", async () => {
    const controller = new AbortController()
    const onDiagnostic = vi.fn()

    const result = await generateMindMapArtifact("short context", labels, {
      size: "detailed",
      focus: "query planning",
      signal: controller.signal,
      onDiagnostic,
    })

    expect(result.size).toBe("detailed")
    expect(result.nodes[0]?.sources).toEqual([
      { refId: "S1", sourceId: "source-1", sourceTitle: "Lecture notes" },
    ])
    expect(mockInvoke).toHaveBeenCalledTimes(1)
    const options = mockInvoke.mock.calls[0]![2] as Record<string, unknown>
    expect(options.maxTokens).toBe(8000)
    expect(options.signal).toBe(controller.signal)
    expect(options.onDiagnostic).toBe(onDiagnostic)
    expect(options.schemaHint).toContain("centralTopic")
  })

  it("falls back to a minimal map after an unrecoverable structured failure", async () => {
    mockInvoke
      .mockRejectedValueOnce(
        new StructuredOutputError("The model stopped at its output token limit.", {
          code: "truncated",
          attempts: 3,
        })
      )
      .mockResolvedValueOnce(rawMap)

    const result = await generateMindMapArtifact("context", labels, {
      size: "detailed",
    })

    expect(mockInvoke).toHaveBeenCalledTimes(2)
    const fallbackSystem = String(
      (mockInvoke.mock.calls[1]![1] as Array<{ content: unknown }>)[0]!.content
    )
    expect(fallbackSystem).toContain("compact fallback")
    expect(result.nodes.length).toBeGreaterThan(0)
  })

  it("bounds oversized context before handing it to the shared transport", async () => {
    const context = `${"A".repeat(24_000)}END_MARKER`

    await generateMindMapArtifact(context, labels, { size: "compact" })

    const messages = mockInvoke.mock.calls[0]![1] as Array<{ content: unknown }>
    const humanText = String(messages[1]!.content)
    const options = mockInvoke.mock.calls[0]![2] as Record<string, unknown>
    expect(humanText).not.toContain("END_MARKER")
    expect(humanText.endsWith("…")).toBe(true)
    expect(options.maxTokens).toBe(5000)
  })

  it("unwraps model envelopes through the shared structured normalizer", async () => {
    mockInvoke.mockImplementationOnce(
      async (
        _schema: unknown,
        _messages: unknown,
        options: { normalize: (value: unknown) => unknown }
      ) => options.normalize({ mindMap: rawMap })
    )

    const result = await generateMindMapArtifact("short context", labels)

    expect(result.centralTopic).toBe("Database systems")
    const options = mockInvoke.mock.calls[0]![2] as {
      normalize: (value: unknown) => unknown
    }
    expect(options.normalize({ mindMap: rawMap })).toEqual(rawMap)
  })
})

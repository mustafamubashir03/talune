import { beforeEach, describe, expect, it, vi, type Mock } from "vitest"

import { invokeStructured, StructuredOutputError } from "../structured"
import {
  glossaryArtifactSchema,
  normalizeGlossaryOutput,
} from "./schemas"
import { generateGlossaryArtifact } from "./generators"

vi.mock("../structured", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../structured")>()
  return { ...actual, invokeStructured: vi.fn() }
})

const mockInvoke = invokeStructured as unknown as Mock
const labels = [
  { refId: "S1", sourceId: "source-1", sourceTitle: "Lecture notes" },
]

const term = (name: string) => ({
  term: name,
  definition: `${name} is defined in the source.`,
  sourceRefs: "S1",
})

function messageText(message: { content: unknown }) {
  return typeof message.content === "string"
    ? message.content
    : JSON.stringify(message.content)
}

describe("glossary normalization", () => {
  beforeEach(() => {
    mockInvoke.mockReset()
  })

  it("recovers incomplete entries and skips unusable or duplicate ones", () => {
    const result = normalizeGlossaryOutput(
      {
        terms: [
          {
            term: "Index",
            contextualExplanation: "A structure that speeds up lookups.",
            sourceRefs: "S1",
          },
          { term: "index", definition: "Duplicate term." },
          { definition: "A term without a name." },
          {
            term: "Join",
            meaning: "Combines rows from two relations.",
            examples: ["INNER JOIN", "LEFT JOIN"],
            relatedTerms: ["Index"],
            importance: "core",
            sourceRefs: "S1",
          },
        ],
      },
      labels
    )

    expect(result.terms.map((item) => item.term)).toEqual(["Index", "Join"])
    expect(result.terms[0]?.definition).toBe("A structure that speeds up lookups.")
    expect(result.terms[1]).toMatchObject({
      examples: ["INNER JOIN", "LEFT JOIN"],
      relatedTerms: ["Index"],
      importance: "core",
    })
    expect(result.skipped).toBe(2)
    expect(glossaryArtifactSchema.safeParse({ terms: result.terms }).success).toBe(true)
  })

  it("keeps a successful batch when a later chunk fails", async () => {
    const firstBatch = Array.from({ length: 12 }, (_, index) => term(`Term ${index + 1}`))
    const lastBatch = [term("Term 13"), term("Term 14")]
    const progress: Array<[number, number]> = []
    const diagnostics: string[] = []

    mockInvoke
      .mockResolvedValueOnce({ terms: firstBatch })
      .mockRejectedValueOnce(
        new StructuredOutputError("The response was truncated before the JSON was complete.", {
          code: "truncated",
          attempts: 3,
        })
      )
      .mockResolvedValueOnce({ terms: lastBatch })

    const result = await generateGlossaryArtifact("context", labels, { itemCount: 14 }, {
      onProgress: (completed, total) => progress.push([completed, total]),
      onDiagnostic: (diagnostic) => diagnostics.push(diagnostic.message),
    })

    expect(result.terms.map((item) => item.term)).toEqual([
      ...firstBatch.map((item) => item.term),
      ...lastBatch.map((item) => item.term),
    ])
    expect(progress.at(-1)).toEqual([14, 14])
    expect(diagnostics.some((message) => message.includes("keeping 12 recovered terms"))).toBe(true)
  })

  it("dedupes chunks, tells the model what exists, and keeps partial results", async () => {
    const firstBatch = Array.from({ length: 12 }, (_, index) => term(`Term ${index + 1}`))
    const diagnostics: string[] = []

    mockInvoke
      .mockResolvedValueOnce({ terms: firstBatch })
      .mockResolvedValueOnce({ terms: [firstBatch[0]!] })
      .mockResolvedValueOnce({ terms: [firstBatch[1]!] })

    const result = await generateGlossaryArtifact(
      "context",
      labels,
      { itemCount: 13 },
      { onDiagnostic: (diagnostic) => diagnostics.push(diagnostic.message) }
    )

    expect(result.terms).toHaveLength(12)
    expect(diagnostics.some((message) => message.includes("12 of 13"))).toBe(true)
    const secondSystem = messageText(
      (mockInvoke.mock.calls[1]![1] as Array<{ content: unknown }>)[0]!
    )
    expect(secondSystem).toContain("already-collected terms")
  })

  it("threads signal and diagnostics into every structured call", async () => {
    const controller = new AbortController()
    const onDiagnostic = vi.fn()

    mockInvoke.mockResolvedValueOnce({ terms: [term("Index")] })

    await generateGlossaryArtifact("context", labels, { itemCount: 3 }, {
      signal: controller.signal,
      onDiagnostic,
    })

    expect(mockInvoke).toHaveBeenCalledTimes(1)
    const options = mockInvoke.mock.calls[0]![2] as Record<string, unknown>
    expect(options.signal).toBe(controller.signal)
    expect(options.onDiagnostic).toBe(onDiagnostic)
    const systemMessage = mockInvoke.mock.calls[0]![1] as Array<{ content: unknown }>
    expect(messageText(systemMessage[0]!)).toContain("sourceRefs")
  })
})

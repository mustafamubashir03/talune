import { describe, expect, it, vi } from "vitest"
import { HumanMessage } from "@langchain/core/messages"
import type { ChatOpenRouter } from "@langchain/openrouter"
import { z } from "zod"

import {
  invokeStructured,
  StructuredOutputError,
  type StructuredAttemptDiagnostic,
} from "./structured"

const schema = z.object({
  title: z.string().min(1),
  tags: z.array(z.string()).default([]),
})

const messages = [new HumanMessage("Generate the object.")]

type ResponseShape = {
  content?: unknown
  tool_calls?: Array<{ args?: unknown }>
  response_metadata?: Record<string, unknown>
}

function response(
  json: string,
  metadata: Record<string, unknown> = {}
): ResponseShape {
  return {
    tool_calls: [{ args: json }],
    content: "",
    response_metadata: {
      finish_reason: "stop",
      usage: { promptTokens: 12, completionTokens: 8 },
      ...metadata,
    },
  }
}

function fakeModel(responses: Array<ResponseShape | Error>) {
  const invoke = vi.fn(async (...args: unknown[]) => {
    void args
    const next = responses.shift()
    if (next instanceof Error) throw next
    if (next === undefined) throw new Error("No mocked response left")
    return next
  })
  return {
    model: { invoke } as unknown as ChatOpenRouter,
    invoke,
  }
}

function messageText(message: HumanMessage) {
  return typeof message.content === "string" ? message.content : JSON.stringify(message.content)
}

async function failure(run: Promise<unknown>): Promise<StructuredOutputError> {
  await expect(run).rejects.toBeInstanceOf(StructuredOutputError)
  return run.catch((error: unknown) => error as StructuredOutputError) as Promise<
    StructuredOutputError
  >
}

describe("invokeStructured", () => {
  it("uses a schema-bearing tool call first and accepts raw JSON", async () => {
    const { model, invoke } = fakeModel([
      response('{"title":"Map","tags":["db"]}'),
    ])

    const result = await invokeStructured(schema, messages, { model })

    expect(result).toEqual({ title: "Map", tags: ["db"] })
    expect(invoke).toHaveBeenCalledTimes(1)
    const options = invoke.mock.calls[0]![1] as Record<string, unknown>
    expect(options.tools).toBeDefined()
    expect(options.tool_choice).toBeDefined()
  })

  it("extracts JSON from markdown fences", async () => {
    const { model } = fakeModel([
      response('Here you go:\n```json\n{"title":"Fenced"}\n```\nThanks.'),
    ])
    await expect(invokeStructured(schema, messages, { model })).resolves.toEqual({
      title: "Fenced",
      tags: [],
    })
  })

  it("extracts one JSON object from explanatory prose", async () => {
    const { model } = fakeModel([
      response('Sure — {"title":"Prose","tags":["a"]} — done.'),
    ])
    await expect(invokeStructured(schema, messages, { model })).resolves.toEqual({
      title: "Prose",
      tags: ["a"],
    })
  })

  it("handles whitespace and escaped characters", async () => {
    const escaped = JSON.stringify({ title: 'A "quoted"\n title', tags: ["x"] })
    const { model } = fakeModel([response(`  \n${escaped}\n `)])
    const result = await invokeStructured(schema, messages, { model })
    expect(result.title).toContain("quoted")
    expect(result.tags).toEqual(["x"])
  })

  it("strips unknown fields through the Zod schema", async () => {
    const { model } = fakeModel([
      response('{"title":"Clean","tags":[],"extra":"ignored"}'),
    ])
    await expect(invokeStructured(schema, messages, { model })).resolves.toEqual({
      title: "Clean",
      tags: [],
    })
  })

  it("reports an empty response and retries with a correction", async () => {
    const { model, invoke } = fakeModel([
      response(""),
      response('{"title":"Recovered"}'),
    ])

    await expect(invokeStructured(schema, messages, { model })).resolves.toEqual({
      title: "Recovered",
      tags: [],
    })
    expect(invoke).toHaveBeenCalledTimes(2)
    const secondMessages = invoke.mock.calls[1]![0] as HumanMessage[]
    expect(secondMessages.length).toBeGreaterThan(messages.length)
  })

  it("does not silently repair incomplete JSON without a model correction", async () => {
    const { model, invoke } = fakeModel([
      response('{"title":"Broken"'),
      response('{"title":"Fixed"}'),
    ])

    await expect(invokeStructured(schema, messages, { model })).resolves.toEqual({
      title: "Fixed",
      tags: [],
    })
    const secondMessages = invoke.mock.calls[1]![0] as HumanMessage[]
    expect(messageText(secondMessages.at(-1)!)).toContain("complete JSON object")
  })

  it("feeds schema issues into a focused repair prompt", async () => {
    const diagnostics: StructuredAttemptDiagnostic[] = []
    const { model, invoke } = fakeModel([
      response('{"tags":["a"]}'),
      response('{"title":"Now valid","tags":["a"]}'),
    ])

    await expect(
      invokeStructured(schema, messages, {
        model,
        onDiagnostic: (entry) => diagnostics.push(entry),
      })
    ).resolves.toMatchObject({ title: "Now valid" })

    expect(diagnostics[0]?.code).toBe("schema_mismatch")
    expect(diagnostics[0]?.issues?.[0]?.path).toBe("title")
    const secondMessages = invoke.mock.calls[1]![0] as HumanMessage[]
    expect(messageText(secondMessages.at(-1)!)).toContain("title")
  })

  it("does not accept truncated JSON or a length finish reason", async () => {
    const { model, invoke } = fakeModel([
      response('{"title":"Cut off","tags":', { finish_reason: "length" }),
      response('{"title":"Complete"}'),
    ])

    await expect(invokeStructured(schema, messages, { model })).resolves.toEqual({
      title: "Complete",
      tags: [],
    })
    const secondOptions = invoke.mock.calls[1]![1] as Record<string, unknown>
    expect(secondOptions.maxTokens).toBeGreaterThan(4096)
  })

  it("respects the retry budget for repeated invalid output", async () => {
    const { model, invoke } = fakeModel([
      response("not json"),
      response("still not json"),
      response("again not json"),
    ])
    const error = await failure(
      invokeStructured(schema, messages, { model, maxAttempts: 3 })
    )
    expect(error.code).toBe("invalid_json")
    expect(error.attempts).toBe(3)
    expect(invoke).toHaveBeenCalledTimes(3)
  })

  it("flips to JSON mode after repeated invalid output and records the model", async () => {
    const diagnostics: StructuredAttemptDiagnostic[] = []
    const { model, invoke } = fakeModel([
      response("not json"),
      response("still not json"),
      { content: '{"title":"Recovered"}', response_metadata: { finish_reason: "stop" } },
    ])

    await expect(
      invokeStructured(schema, messages, {
        model,
        modelName: "test/free-model",
        onDiagnostic: (entry) => diagnostics.push(entry),
      })
    ).resolves.toMatchObject({ title: "Recovered" })

    expect(diagnostics.map((entry) => entry.code)).toEqual([
      "invalid_json",
      "invalid_json",
    ])
    expect(diagnostics.every((entry) => entry.model === "test/free-model")).toBe(true)
    expect(diagnostics[0]?.failureStage).toBe("no_candidate")
    expect(diagnostics[1]?.failureStage).toBe("no_candidate")
    const thirdOptions = invoke.mock.calls[2]![1] as Record<string, unknown>
    expect(thirdOptions.response_format).toEqual({ type: "json_object" })
    expect(thirdOptions.tools).toBeUndefined()
  })

  it("recovers glossary and mind-map payloads after malformed responses", async () => {
    const glossarySchema = z.object({
      terms: z
        .array(
          z.object({
            term: z.string(),
            definition: z.string(),
            sourceRefs: z.string(),
          })
        )
        .min(1),
    })
    const mindMapSchema = z.object({
      centralTopic: z.string(),
      nodes: z.array(z.object({ id: z.string(), label: z.string() })).min(1),
    })

    const glossaryModel = fakeModel([
      response("not json"),
      response("still not json"),
      {
        content: '{"terms":[{"term":"Index","definition":"Speeds lookups.","sourceRefs":"S1"}]}',
      },
    ])
    const mindMapModel = fakeModel([
      response("not json"),
      response("still not json"),
      { content: '{"centralTopic":"Databases","nodes":[{"id":"a","label":"Index"}]}' },
    ])

    await expect(
      invokeStructured(glossarySchema, messages, { model: glossaryModel.model })
    ).resolves.toMatchObject({ terms: [{ term: "Index" }] })
    await expect(
      invokeStructured(mindMapSchema, messages, { model: mindMapModel.model })
    ).resolves.toMatchObject({ centralTopic: "Databases" })

    for (const invoke of [glossaryModel.invoke, mindMapModel.invoke]) {
      const thirdOptions = invoke.mock.calls[2]![1] as Record<string, unknown>
      expect(thirdOptions.response_format).toEqual({ type: "json_object" })
    }
  })

  it("distinguishes malformed JSON from a missing candidate", async () => {
    const diagnostics: StructuredAttemptDiagnostic[] = []
    const { model } = fakeModel([
      response('{"title":,}'),
      response('{"title":"Recovered"}'),
    ])

    await expect(
      invokeStructured(schema, messages, {
        model,
        onDiagnostic: (entry) => diagnostics.push(entry),
      })
    ).resolves.toMatchObject({ title: "Recovered" })

    expect(diagnostics[0]?.code).toBe("invalid_json")
    expect(diagnostics[0]?.failureStage).toBe("parse_error")
  })

  it("classifies provider timeout and overload separately", async () => {
    const timeout = fakeModel([
      new Error("Request timed out"),
      response('{"title":"After timeout"}'),
    ])
    await expect(
      invokeStructured(schema, messages, { model: timeout.model, retryDelayMs: 0 })
    ).resolves.toMatchObject({ title: "After timeout" })

    const overload = fakeModel([
      new Error("provider overloaded (503)"),
      response('{"title":"After overload"}'),
    ])
    const diagnostics: StructuredAttemptDiagnostic[] = []
    await expect(
      invokeStructured(schema, messages, {
        model: overload.model,
        retryDelayMs: 0,
        onDiagnostic: (entry) => diagnostics.push(entry),
      })
    ).resolves.toMatchObject({ title: "After overload" })
    expect(diagnostics.map((entry) => entry.code)).toEqual([
      "provider_overload",
    ])
  })

  it("respects Retry-After and retries rate limits", async () => {
    const rateLimited = Object.assign(new Error("429 rate limit"), {
      retryAfter: 0,
    })
    const { model, invoke } = fakeModel([
      rateLimited,
      response('{"title":"After limit"}'),
    ])
    await expect(
      invokeStructured(schema, messages, { model, retryDelayMs: 0 })
    ).resolves.toMatchObject({ title: "After limit" })
    expect(invoke).toHaveBeenCalledTimes(2)
  })

  it("switches from tools to JSON mode after unsupported parameters", async () => {
    const { model, invoke } = fakeModel([
      new Error("unsupported parameter: response_format"),
      response('{"title":"Fallback"}'),
    ])

    await expect(invokeStructured(schema, messages, { model })).resolves.toEqual({
      title: "Fallback",
      tags: [],
    })
    const secondOptions = invoke.mock.calls[1]![1] as Record<string, unknown>
    expect(secondOptions.response_format).toEqual({ type: "json_object" })
    expect(secondOptions.tools).toBeUndefined()
  })

  it("does not retry a refusal", async () => {
    const { model, invoke } = fakeModel([
      response("I can't help with that request."),
    ])
    const error = await failure(invokeStructured(schema, messages, { model }))
    expect(error.code).toBe("refusal")
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it("does not retry a permanent provider failure", async () => {
    const { model, invoke } = fakeModel([new Error("401 unauthorized")])
    const error = await failure(invokeStructured(schema, messages, { model }))
    expect(error.code).toBe("permanent_error")
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it("stops retrying when cancelled", async () => {
    const controller = new AbortController()
    const invoke = vi.fn(async () => {
      controller.abort()
      return response("invalid")
    })
    const model = { invoke } as unknown as ChatOpenRouter

    const error = await failure(
      invokeStructured(schema, messages, {
        model,
        signal: controller.signal,
        retryDelayMs: 50,
      })
    )
    expect(error.code).toBe("aborted")
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it("sanitizes diagnostic excerpts", async () => {
    const { model } = fakeModel([
      response('{"title":"sk-secretvalue1234"}'),
    ])
    const error = await failure(
      invokeStructured(
        z.object({ title: z.string(), required: z.string() }),
        messages,
        { model }
      )
    )
    const serialized = JSON.stringify(error.diagnostics)
    expect(serialized).not.toContain("sk-secretvalue1234")
    expect(serialized).toContain("[redacted]")
  })
})

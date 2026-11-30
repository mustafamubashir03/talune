/**
 * Phase 2 golden eval.
 *
 * - verifies every golden evidence span exists verbatim in the normalized source
 *   and reports which app-exact chunks contain it vs my hand-authored
 *   `expected_chunks`
 * - indexes all sources into a SCRATCH Pinecone namespace using the app's own
 *   `upsertSourceChunks`, runs the app's own retrieval (`retrieveLabeledDocuments`,
 *   topK=4) + grounded answer (`streamGroundAnswer`, app system prompt) +
 *   citation resolution, AND a bare-LLM baseline (no retrieval, no system
 *   prompt, same chat model, same standalone question)
 * - also retrieves (read-only) from the REAL test-user namespace for the
 *   grocery cases, and verifies my reconstructed chunks == real Pinecone chunks
 * - cleans up the scratch namespace afterwards; never writes to user data
 */
import { readFile, writeFile, mkdir } from "node:fs/promises"

import { HumanMessage } from "@langchain/core/messages"
import { Pinecone } from "@pinecone-database/pinecone"
import dotenv from "dotenv"
import { it } from "vitest"

dotenv.config({ path: "G:\\talune\\.env" })
// Fall back to direct Voyage API (app getEmbeddingConfig uses VOYAGE_API_KEY
// when EMBEDDING_MODEL_END_POINT is unset) to avoid the MongoDB-hosted free
// tier's 3 RPM limit; NOT a code change, only this eval process env.
if (process.env.VOYAGE_API_KEY?.trim()) {
  process.env.EMBEDDING_MODEL_END_POINT = ""
}

import { getChatModel } from "@/lib/ai/model"
import {
  extractCitationRefsFromAnswer,
  prepareStandaloneQuestion,
  resolveCitations,
  retrieveLabeledDocuments,
  streamGroundAnswer,
  type LabeledDocument,
  type RecentChatMessage,
} from "@/lib/ai/rag-chat"
import { deleteWorkspaceVectors, upsertSourceChunks } from "@/lib/ai/vector-store"

const WORK = "C:\\Users\\MUSTAFA\\AppData\\Local\\Temp\\opencode\\golden-work"
const GOLDEN = "G:\\talune\\eval\\golden\\golden-cases.json"
const OUT_DIR = "G:\\talune\\eval\\results"
const SCRATCH_WORKSPACE = `golden_eval_tmp_${Date.now()}`
const TOP_K = 4

const REAL_WORKSPACE = "cmwz0a9pg00001wuh32wyg6nk"
const REAL_GROCERY_SOURCE = "cmwz0dfla00021wuhek1u10jf"

type SourceDump = {
  key: string
  title: string
  kind: string
  origin: string
  rawChars: number
  normalizedChars: number
  normalized: string
  chunks: { id: string; chunkIndex: number; text: string }[]
}

type GoldenCase = {
  id: string
  test_user: string
  source_key: string | null
  question: string
  question_type: string
  answerable: boolean
  expected_answer: string
  evidence: { text: string; note?: string }[]
  expected_chunks: string[]
  also_relevant_chunks?: string[]
  all_selected_sources?: string[]
  recentMessages?: RecentChatMessage[]
  required_facts: string[]
  [k: string]: unknown
}

type GoldenFile = {
  dataset_name: string
  version: number
  cases: GoldenCase[]
  [k: string]: unknown
}

function chunksContaining(source: SourceDump, evidence: string) {
  return source.chunks.filter((c) => c.text.includes(evidence)).map((c) => c.id)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Retry on Voyage/embedding 429 rate limits (free tier = 3 RPM). */
async function withRetry<T>(label: string, fn: () => Promise<T>, tries = 10): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn()
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e)
      const rateLimited = /429|RateLimit|rate limit|quota/i.test(msg)
      if (!rateLimited || attempt >= tries - 1) throw e
      const wait = Math.min(5000 * 2 ** attempt, 45_000)
      console.log(`[retry] ${label} rate-limited; waiting ${wait}ms (attempt ${attempt + 1}/${tries})`)
      await sleep(wait)
    }
  }
}

async function collectAnswer(gen: AsyncGenerator<string, string>) {
  let out = ""
  while (true) {
    const r = await gen.next()
    if (r.done) return out + (out ? "" : r.value ?? "")
    out += r.value
  }
}

it("runs golden eval: verify golden + retrieval + RAG vs bare-LLM", async () => {
  await mkdir(OUT_DIR, { recursive: true })

  const sources = JSON.parse(
    await readFile(`${WORK}\\sources.json`, "utf8")
  ) as SourceDump[]
  const sourceByKey = new Map(sources.map((s) => [s.key, s]))
  const golden = JSON.parse(
    (await readFile(GOLDEN, "utf8")).replace(/^\uFEFF/, "")
  ) as GoldenFile

  // ---------- verify my golden chunking + evidence against app-exact chunks ----------
  const verification = golden.cases.map((c) => {
    const srcKey = c.source_key
    const src = srcKey ? sourceByKey.get(srcKey) : undefined
    const evidenceChecks = c.evidence.map((ev) => {
      const inNormalized = src ? src.normalized.includes(ev.text) : null
      const foundChunks = src ? chunksContaining(src, ev.text) : []
      return { text: ev.text.slice(0, 80), inNormalized, foundChunks }
    })
    const expected = c.expected_chunks
    const actuallyContainEvidence = [
      ...new Set(c.evidence.flatMap((ev) => (src ? chunksContaining(src, ev.text) : []))),
    ].sort()
    return {
      id: c.id,
      evidenceAllInNormalized: evidenceChecks.every((e) => e.inNormalized !== false),
      evidenceChecks,
      myExpectedChunks: expected,
      chunksContainingEvidence: actuallyContainEvidence,
      expectedMatchesReality:
        expected.length === 0
          ? true
          : expected.some((e) => actuallyContainEvidence.includes(e)) ||
            actuallyContainEvidence.every((a) => expected.includes(a)),
    }
  })

  // ---------- index scratch namespace with app's own indexing path ----------
  const caseFilter = (process.env.CASE_FILTER ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)
  const selectedCases = caseFilter.length ? golden.cases.filter((c) => caseFilter.includes(c.id)) : golden.cases

  for (const s of sources) {
    await withRetry(`upsert ${s.key}`, () => upsertSourceChunks({
      workspaceId: SCRATCH_WORKSPACE,
      sourceId: s.key,
      sourceTitle: s.title,
      extractedText: s.normalized,
    }))
  }

  // ---------- verify my reconstructed grocery chunks == real Pinecone chunks ----------
  let realChunkMatch: unknown = null
  try {
    const pc = new Pinecone({ apiKey: process.env.PINECONE_API_KEY!.trim() })
    const ns = pc.index({
      name: process.env.PINECONE_INDEX!.trim(),
      namespace: `workspace_${REAL_WORKSPACE}`,
    })
    const listed = await ns.documents.list({ limit: 100 })
    const ids = (listed.documents ?? []).map((d) => d._id)
    const fetched = await ns.documents.fetch({ ids, includeFields: ["chunkText", "chunkIndex", "sourceId"] })
    const realDocs = Object.values(fetched.documents ?? {})
      .map((d) => ({ id: d._id, chunkIndex: Number((d as { chunkIndex?: number }).chunkIndex ?? 0), text: String((d as { chunkText?: string }).chunkText ?? "") }))
      .filter((d) => d.id.startsWith(REAL_GROCERY_SOURCE))
      .sort((a, b) => a.chunkIndex - b.chunkIndex)
    const reconstructed = sourceByKey.get("eval-grocery")!.chunks
    realChunkMatch = {
      realCount: realDocs.length,
      reconstructedCount: reconstructed.length,
      identicalTexts:
        realDocs.length === reconstructed.length &&
        realDocs.every((r, i) => r.text === reconstructed[i]!.text),
      samples: realDocs.slice(0, 2).map((r) => ({ id: r.id, len: r.text.length })),
    }
  } catch (e) {
    realChunkMatch = { error: String(e instanceof Error ? e.message : e) }
  }

  // ---------- per-case retrieval + answers ----------
  const chat = await getChatModel()
  const results: unknown[] = []

  try {
    for (const c of selectedCases) {
      const recent = c.recentMessages ?? []
      const standalone = prepareStandaloneQuestion(c.question, recent)
      const allSources = c.all_selected_sources ?? (c.source_key ? [c.source_key] : [...sourceByKey.keys()])
      const sourceIds = allSources

      // scratch namespace retrieval (what the app would retrieve)
      const documents: LabeledDocument[] = await withRetry(`retrieve ${c.id}`, () => retrieveLabeledDocuments({
        workspaceId: SCRATCH_WORKSPACE,
        sourceIds,
        question: standalone,
      }))
      const actualChunks = documents.map((d) => ({
        id: `${d.sourceId}_${d.chunkIndex}`,
        sourceId: d.sourceId,
        chunkIndex: d.chunkIndex,
        refId: d.refId,
        score: d.score,
        excerptPreview: d.text.replace(/\s+/g, " ").slice(0, 120),
      }))

      // retrieval metrics vs golden
      const retrievedIds = actualChunks.map((a) => a.id)
      const expected = c.expected_chunks
      const hits = expected.filter((e) => retrievedIds.includes(e))
      const retrieval = {
        topK: TOP_K,
        retrievedCount: retrievedIds.length,
        expectedCount: expected.length,
        hits,
        recallAtK: expected.length ? hits.length / expected.length : null,
        // relevant = expected + also_relevant
        recallAtKWithAlsoRelevant:
          expected.length + (c.also_relevant_chunks?.length ?? 0)
            ? [...hits, ...(c.also_relevant_chunks ?? []).filter((a) => retrievedIds.includes(a))].length /
              (expected.length + (c.also_relevant_chunks?.length ?? 0))
            : null,
        mrr: (() => {
          for (let i = 0; i < retrievedIds.length; i++) {
            if (expected.includes(retrievedIds[i]!)) return 1 / (i + 1)
          }
          return expected.length ? 0 : null
        })(),
        hitSourceCorrect: c.source_key
          ? retrievedIds.every((id) => id.startsWith(`${c.source_key}_`) || !expected.includes(id))
          : null,
      }

      // read-only retrieval against the REAL test-user namespace (grocery cases only)
      let realNamespaceActual: unknown = null
      if (c.source_key === "eval-grocery" && sourceIds.includes("eval-grocery")) {
        try {
          const pc = new Pinecone({ apiKey: process.env.PINECONE_API_KEY!.trim() })
          const ns = pc.index({ name: process.env.PINECONE_INDEX!.trim(), namespace: `workspace_${REAL_WORKSPACE}` })
          const { getEmbeddingModel } = await import("@/lib/ai/model")
          const embeddings = await getEmbeddingModel("query")
          const queryVector = await withRetry(`embedQuery real ${c.id}`, () => embeddings.embedQuery(standalone.trim()))
          const resp = await withRetry(`realNs search ${c.id}`, () => ns.documents.search({
            scoreBy: [{ type: "dense_vector", field: "text", values: queryVector }],
            topK: TOP_K,
            includeFields: ["workspaceId", "sourceId", "sourceTitle", "chunkIndex", "chunkText"],
            filter: { workspaceId: { $eq: REAL_WORKSPACE }, sourceId: { $in: [REAL_GROCERY_SOURCE] } },
          }))
          const matches = resp.matches ?? []
          const realIds = matches.map((m) => `eval-grocery_${Number((m as { chunkIndex?: number }).chunkIndex ?? 0)}`)
          // real namespace ids are <realSourceId>_N; normalize to eval ids for comparison
          const realRaw = matches.map((m) => m._id)
          const normReal = realRaw.map((id) => `eval-grocery_${id.split("_").pop()}`)
          const realHits = expected.filter((e) => normReal.includes(e))
          realNamespaceActual = {
            rawIds: realRaw,
            scorePreview: matches.map((m) => Math.round((m._score ?? 0) * 1000) / 1000),
            recallAtK: expected.length ? realHits.length / expected.length : null,
            hits: realHits,
            normalizedIds: normReal,
          }
          void realIds
        } catch (e) {
          realNamespaceActual = { error: String(e instanceof Error ? e.message : e) }
        }
      }

      // RAG answer via app pipeline
      let ragAnswer = ""
      let ragError: string | null = null
      try {
        ragAnswer = await withRetry(`rag answer ${c.id}`, () => collectAnswer(streamGroundAnswer(standalone, documents)))
      } catch (e) {
        ragError = String(e instanceof Error ? e.message : e)
      }
      const knownRefs = new Set(documents.map((d) => d.refId))
      const citedRefs = extractCitationRefsFromAnswer(ragAnswer, documents)
      const allSRefs = ragAnswer.match(/\bS\d+\b/g) ?? []
      const hallucinatedRefs = [...new Set(allSRefs.filter((r) => !knownRefs.has(r)))]
      const citations = resolveCitations(citedRefs, documents)

      // bare-LLM baseline: same model, same standalone question, NO sources, NO system prompt
      let bareAnswer = ""
      let bareError: string | null = null
      try {
        const res = await withRetry(`bare llm ${c.id}`, () => chat.invoke([new HumanMessage(standalone)]))
        const content = res.content
        bareAnswer =
          typeof content === "string"
            ? content
            : Array.isArray(content)
              ? content.map((p) => (typeof p === "string" ? p : (p as { text?: string }).text ?? "")).join("")
              : String(content ?? "")
      } catch (e) {
        bareError = String(e instanceof Error ? e.message : e)
      }

      results.push({
        id: c.id,
        test_user: c.test_user,
        source_key: c.source_key,
        question: c.question,
        standalone_question: standalone,
        question_type: c.question_type,
        answerable: c.answerable,
        sourceIds,
        recentMessages: recent,
        expected_answer: c.expected_answer,
        required_facts: c.required_facts,
        expected_chunks: expected,
        actual_chunks: actualChunks,
        retrieval,
        real_namespace_actual: realNamespaceActual,
        rag_answer: ragAnswer,
        rag_error: ragError,
        citations,
        citedRefs,
        hallucinatedRefs,
        bare_llm_answer: bareAnswer,
        bare_llm_error: bareError,
      })

      console.log(`case ${c.id}: retrieved=[${retrievedIds.join(",")}] recall=${retrieval.recallAtK}`)
    }
  } finally {
    // cleanup scratch namespace
    try {
      await deleteWorkspaceVectors(SCRATCH_WORKSPACE)
    } catch (e) {
      console.error("scratch cleanup failed", e instanceof Error ? e.message : e)
    }
  }

  const output = {
    ranAt: new Date().toISOString(),
    chatModel: process.env.CHAT_MODEL?.trim() || "openai/gpt-4o-mini",
    embeddingModel: "voyage-4-large",
    topK: TOP_K,
    scratchWorkspace: SCRATCH_WORKSPACE,
    goldenVerification: verification,
    realChunkMatch,
    sources: sources.map((s) => ({ key: s.key, title: s.title, kind: s.kind, rawChars: s.rawChars, normalizedChars: s.normalizedChars, chunkCount: s.chunks.length, chunks: s.chunks })),
    results,
  }

  await writeFile(`${OUT_DIR}\\results.json`, JSON.stringify(output, null, 2), "utf8")

  // merged dataset: golden + actual
  const merged = {
    ...golden,
    generatedAt: output.ranAt,
    note: "expected_* = my hand-authored ground truth; actual_chunks/retrieval/rag_answer/bare_llm_answer filled by eval/run-eval.test.ts against the real pipeline (scratch Pinecone namespace; user data untouched).",
    sources: sources.map((s) => ({ key: s.key, title: s.title, kind: s.kind, origin: s.origin, normalizedChars: s.normalizedChars, chunkCount: s.chunks.length, chunks: s.chunks })),
    goldenVerification: verification,
    cases: (results as { id: string }[]).map((r) => ({ ...golden.cases.find((g) => g.id === r.id), ...r })),
  }
  await writeFile(`G:\\talune\\eval\\golden\\talune-golden-v1.json`, JSON.stringify(merged, null, 2), "utf8")

  const verFailed = verification.filter((v) => !v.evidenceAllInNormalized || !v.expectedMatchesReality)
  console.log(`\nGolden verification failures: ${verFailed.length}`)
  for (const v of verFailed) console.log(JSON.stringify(v, null, 1))
  console.log(`Real chunk match: ${JSON.stringify(realChunkMatch)}`)
})

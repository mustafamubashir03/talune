/**
 * Phase 1: extract PDFs with the app's own extractor, normalize with the app's
 * own normalizeExtractedText, split with the app's own splitter config
 * (RecursiveCharacterTextSplitter, chunkSize=1000, chunkOverlap=150), and dump
 * a chunk snapshot for golden-case authoring + verification.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises"

import { Document } from "@langchain/core/documents"
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters"
import { Client } from "pg"
import { it } from "vitest"

import { extractPdfText } from "@/lib/sources/extract/pdf"
import { normalizeExtractedText } from "@/lib/sources/shared"

const CHUNK_SIZE = 1000 // must match lib/ai/vector-store.ts
const CHUNK_OVERLAP = 150 // must match lib/ai/vector-store.ts

const SHORT_PDF =
  "G:\\agentic-engineering\\ai-engineering\\data\\Profile.pdf"
const LONG_PDF = "G:\\Solar-Design-Blueprint.pdf"

const OUT_DIR = "C:\\Users\\MUSTAFA\\AppData\\Local\\Temp\\opencode\\golden-work"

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

async function chunkSource(
  key: string,
  title: string,
  kind: string,
  origin: string,
  extractedText: string
): Promise<SourceDump> {
  const normalized = normalizeExtractedText(extractedText)
  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize: CHUNK_SIZE,
    chunkOverlap: CHUNK_OVERLAP,
  })
  const docs = await splitter.splitDocuments([
    new Document({ pageContent: normalized, metadata: {} }),
  ])
  return {
    key,
    title,
    kind,
    origin,
    rawChars: extractedText.length,
    normalizedChars: normalized.length,
    normalized,
    chunks: docs.map((doc, index) => ({
      id: `${key}_${index}`,
      chunkIndex: index,
      text: doc.pageContent,
    })),
  }
}

it("dumps app-exact chunks for the golden dataset", async () => {
  await mkdir(OUT_DIR, { recursive: true })

  // --- Source 1: shorter PDF on disk ---
  const shortBuf = await readFile(SHORT_PDF)
  const shortArray = shortBuf.buffer.slice(
    shortBuf.byteOffset,
    shortBuf.byteOffset + shortBuf.byteLength
  )
  const shortText = await extractPdfText(shortArray)
  const short = await chunkSource(
    "eval-profile",
    "Profile.pdf",
    "PDF (1 page)",
    SHORT_PDF,
    shortText
  )

  // --- Source 2: larger PDF on disk ---
  const longBuf = await readFile(LONG_PDF)
  const longArray = longBuf.buffer.slice(
    longBuf.byteOffset,
    longBuf.byteOffset + longBuf.byteLength
  )
  const longText = await extractPdfText(longArray)
  const long = await chunkSource(
    "eval-solar",
    "Solar-Design-Blueprint.pdf",
    "PDF (1 page, 2.8MB file)",
    LONG_PDF,
    longText
  )

  // --- Source 3: real test-user source already in this app (Postgres + Pinecone) ---
  const dbUrl =
    process.env.DATABASE_URL ??
    "postgresql://neondb_owner:npg_AW8hVIKuei7F@ep-aged-tree-bdrp2iwg-pooler.c-8.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require"
  const client = new Client({ connectionString: dbUrl })
  await client.connect()
  const res = await client.query(
    `select id, title, kind::text, status::text, "extractedText", "workspaceId", "fileName", "mimeType", "fileSize"
     from source where id = $1`,
    ["cmwz0dfla00021wuhek1u10jf"]
  )
  await client.end()
  const row = res.rows[0]
  const grocery = await chunkSource(
    "eval-grocery",
    row.title,
    `app ${row.kind} source`,
    `Postgres source ${row.id} (workspace ${row.workspaceId}, Pinecone namespace workspace_${row.workspaceId})`,
    row.extractedText
  )

  const sources: SourceDump[] = [short, long, grocery]
  await writeFile(
    `${OUT_DIR}\\sources.json`,
    JSON.stringify(sources, null, 2),
    "utf8"
  )

  // Raw normalized full texts for my own reading
  for (const s of sources) {
    await writeFile(
      `${OUT_DIR}\\${s.key}.txt`,
      s.chunks.map((c) => c.text).join("\n"),
      "utf8"
    )
    await writeFile(`${OUT_DIR}\\${s.key}.normalized.txt`, s.normalized, "utf8")
  }

  console.log(
    sources
      .map(
        (s) =>
          `${s.key}: raw=${s.rawChars} normalized=${s.normalizedChars} chunks=${s.chunks.length}`
      )
      .join("\n")
  )
})

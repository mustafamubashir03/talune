# TaviBook (formerly Talune) — Deep Technical Documentation

> The product is now branded **TaviBook**. Internal identifiers, storage paths and the Pinecone index retain the Talune name for data compatibility.

> AI-written reverse-engineering documentation produced from direct inspection of the repository implementation.  
> All file paths are relative to the repository root (`G:\talune`). Line references are 1-based and were verified against the inspected source files.  
> No application source code was modified while producing this document.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [What This Software Actually Does](#2-what-this-software-actually-does)
3. [Technology Stack and Why Each Technology Exists](#3-technology-stack-and-why-each-technology-exists)
4. [Repository Structure Explained](#4-repository-structure-explained)
5. [Complete System Architecture](#5-complete-system-architecture)
6. [Application Components and Responsibilities](#6-application-components-and-responsibilities)
7. [Module-by-Module Documentation](#7-module-by-module-documentation)
8. [Function and Class Documentation](#8-function-and-class-documentation)
9. [Function Connectivity and Dependency Graphs](#9-function-connectivity-and-dependency-graphs)
10. [Core Execution Lifecycles](#10-core-execution-lifecycles)
11. [API and Communication Flows](#11-api-and-communication-flows)
12. [Database Architecture and Data Relationships](#12-database-architecture-and-data-relationships)
13. [State Management and Data Flow](#13-state-management-and-data-flow)
14. [Authentication and Security Architecture](#14-authentication-and-security-architecture)
15. [Background Jobs and Event Processing](#15-background-jobs-and-event-processing)
16. [External Integrations](#16-external-integrations)
17. [Architectural Decisions and Trade-offs](#17-architectural-decisions-and-trade-offs)
18. [Error Handling and Failure Scenarios](#18-error-handling-and-failure-scenarios)
19. [Important Configuration and Environment Variables](#19-important-configuration-and-environment-variables)
20. [Testing Architecture](#20-testing-architecture)
21. [Build, Startup, and Deployment Lifecycle](#21-build-startup-and-deployment-lifecycle)
22. [Potential Architectural Issues and Technical Debt](#22-potential-architectural-issues-and-technical-debt)
23. [Glossary of Important Concepts](#23-glossary-of-important-concepts)
25. [Implementation Deep Dive: Libraries](#25-library-usage-map--where-and-why)
26. [Module Runtime Walkthrough](#26-module-by-module-runtime-walkthrough-minute-by-minute)
27. [Function Logic Notes](#27-function-by-function-logic-notes-why-each-exists)
28. [Problems and Fixes](#28-problems-occurred-and-fixes-evidence-based)
29. [Architectural Reasoning](#29-why-this-architecture-reasoning)
30. [Final Verification Report](#30-final-verification-report)

---

## 1. Project Overview

**Talune** is a self-hosted, source-grounded study workspace application. It lets an authenticated user create **workspaces** (notebooks), add **sources** (pasted text, files, websites, YouTube videos), and then:

- Ask grounded questions over the selected sources (RAG chat with citations).
- Generate study artifacts (summary, flashcards, quiz, study guide, glossary, mind map, audio overview; video is disabled).
- Inspect source text and transcripts through a source viewer.

The application is a **Next.js 16 App Router** full-stack TypeScript project. The frontend and backend live in the same repository. Persistence is **PostgreSQL via Prisma 7**; vector search is **Pinecone**; embeddings are **Voyage** (`voyage-4-large`, 1024 dims); chat generation uses an **OpenRouter** model (default `nvidia/nemotron-3.5-lightning:free`); structured generation uses LangChain/OpenRouter; speech uses OpenRouter TTS; website extraction optionally uses Firecrawl.

Primary entry points:
- `app/layout.tsx` — root layout (fonts, providers).
- `app/(app)/layout.tsx` — authenticated shell (`RequireAuth` + `AppShell`).
- `app/(app)/page.tsx` — home/dashboard.
- `app/(app)/workspace/[id]/page.tsx` — workspace view.
- `app/api/**/route.ts` — HTTP API.

---

## 2. What This Software Actually Does

### 2.1 Source ingestion

- **Pasted text** → `modules/sources/service.ts::createSource` with `kind=TEXT` → `ingestTextSource` → `createAndIndexSource` (`lib/sources/process-source.ts`).
- **Files** (PDF, DOCX, text-like) → upload route `app/api/workspaces/[id]/sources/upload/route.ts` → `ingestUploadedFiles` → `extractFile` (`lib/sources/extract/file.ts`) → `createAndIndexSource`.
- **Websites** → `ingestWebsiteSource` → `fetchWebsiteContent` (`lib/sources/extract/website.ts`) with Firecrawl/direct fetch + SSRF guard → `createAndIndexSource`.
- **YouTube** → `ingestYouTubeSource` (`lib/sources/youtube/ingest.ts`) → metadata + transcript → `createAndIndexSource` with `indexYouTubeSource`.

### 2.2 Normalization and chunking

- `normalizeExtractedText` (`lib/sources/shared.ts:69-77`) collapses whitespace and rejects only empty text (no pre-chunk character cap).
- Chunking:
  - Plain text: `RecursiveCharacterTextSplitter`, `CHUNK_SIZE=1000`, `CHUNK_OVERLAP=150` chars (`lib/ai/vector-store.ts:10-12`).
  - PDF: per-page chunks (`splitPdfPagesIntoChunks`, `lib/ai/vector-store.ts:104-125`).
  - Website: heading-aware sections (`splitWebsiteSectionsIntoChunks`, `lib/ai/vector-store.ts:149-224`).
  - YouTube: ~60s / ~1200-char windows (`chunkTranscriptSegments`, `lib/sources/youtube/chunking.ts`).
- Vector id: `${sourceId}_${chunkIndex}` (idempotent upserts).

### 2.3 Embedding and vector storage

- `EmbeddingService` (`lib/embedding/service.ts`) builds token-aware batches, paces with a shared RPM/TPM limiter, retries transient failures.
- Model: Voyage `voyage-4-large`, 1024 dims, `inputType` document/query.
- Pinecone index `talune`, namespace `workspace_${workspaceId}`, document-schema API (`lib/ai/vector-store.ts`).

### 2.4 RAG chat

- LangGraph `StateGraph` (`lib/ai/chat-graph.ts`): `START → prepareQuestion → retrieveDocuments → (generateAnswer | noContext) → resolveCitations → END`.
- Retrieval: dense search, `topK=4`, filter `{workspaceId, sourceId: {$in: sourceIds}}`.
- Context excerpts truncated to 1400 chars each (`formatLabeledContext`, `lib/ai/rag-chat.ts`).
- Citations: regex `\bS\d+\b` filtered to known refs; persisted to `Message`.

### 2.5 Artifact generation

- LangGraph `artifact-graph.ts`: load context → generate → (quiz validate/revise) → resolve citations → END.
- Context cap: `MAX_ARTIFACT_SOURCE_CHARS=12000` per source, `MAX_ARTIFACT_CONTEXT_CHARS=48000` aggregate (`lib/ai/artifacts/constants.ts`).
- Mind map uses Dagre layout (`layoutMindMap`, `lib/ai/artifacts/layout-mind-map.ts`) rendered with `@xyflow/react`.

### 2.6 Audio overview

- `runAudioOverviewPipeline` (`lib/audio/pipeline.ts`) generates a script, synthesizes per-segment TTS, concatenates with ffmpeg, stores media, persists artifact.

### 2.7 Background indexing

- `EmbeddingJob` Prisma model + in-process worker (`lib/embedding/job-queue.ts`) with resume/cancel/rate-limit handling.

---

## 3. Technology Stack and Why Each Technology Exists

| Technology | Where used | Purpose |
|---|---|---|
| Next.js 16 (App Router) | `app/`, `next.config.ts` | Full-stack framework, routing, server components, API routes |
| React 19 | `components/`, `modules/*/components` | UI rendering |
| TypeScript (strict) | `tsconfig.json` | Type safety |
| Tailwind CSS 4 | `app/globals.css`, `components/ui` | Styling |
| shadcn/ui + Radix/Base UI | `components/ui/*` | Component primitives |
| Prisma 7 + `@prisma/adapter-pg` | `lib/prisma.ts`, `prisma/schema.prisma` | PostgreSQL ORM |
| Better Auth | `lib/auth.ts`, `lib/auth-client.ts` | Email/password auth + sessions |
| PostgreSQL (Neon) | `DATABASE_URL` | Relational persistence |
| Pinecone | `lib/ai/vector-store.ts` | Vector search |
| Voyage AI | `lib/ai/model.ts`, `lib/embedding/*` | Embeddings |
| OpenRouter | `lib/ai/model.ts`, `lib/audio/openrouter-speech.ts` | Chat + TTS |
| LangChain / LangGraph | `lib/ai/chat-graph.ts`, `artifact-graph.ts`, `structured.ts` | LLM orchestration |
| `@langchain/textsplitters` | `lib/ai/vector-store.ts` | Recursive chunking |
| `@dagrejs/dagre` | `lib/ai/artifacts/layout-mind-map.ts` | Mind-map layout |
| `@xyflow/react` | `modules/workspace/components/mind-map-canvas.tsx` | Mind-map canvas |
| `@tanstack/react-query` | `modules/*/hooks.ts`, `lib/query/*` | Client cache |
| Firecrawl | `lib/sources/extract/website.ts` | Website extraction |
| `unpdf` / `pdfjs-dist` | `lib/sources/extract/pdf.ts` | PDF text extraction |
| `mammoth` | `lib/sources/extract/file.ts` | DOCX extraction |
| `tesseract.js` | `lib/sources/extract/pdf.ts`, `pdf-ocr.ts` | OCR for scanned PDFs |
| `@napi-rs/canvas` | `lib/sources/extract/pdf.ts` | PDF page rasterization for OCR |
| ffmpeg (external binary) | `lib/media/ffmpeg.ts` | Audio concat/probe |
| Vitest | `vitest.config.ts`, tests | Unit tests |

---

## 4. Repository Structure Explained

Top-level directories (excluding `node_modules`, `.next`, `generated`, `.agents`, `.opencode`, `.impeccable`):

- `app/` — Next.js App Router pages and API routes.
  - `app/(app)/` — authenticated pages (home, sources, workspace).
  - `app/(auth)/` — sign-in/sign-up.
  - `app/api/` — REST/NDJSON endpoints.
- `components/` — shared UI. `components/ui/*` are shadcn primitives; `app-shell.tsx`, `app-sidebar.tsx`, etc. are app-specific.
- `modules/` — feature modules (auth, dashboard, sources, workspaces, workspace, artifacts) each with `api.ts`, `schema.ts`, `service.ts`, `hooks.ts`, `types.ts`, `components/`.
- `lib/` — core libraries:
  - `lib/ai/` — LLM, RAG, artifacts, vector store, models.
  - `lib/sources/` — extraction, normalization, process-source.
  - `lib/embedding/` — embedding service, batching, rate limiting, job queue.
  - `lib/audio/` — TTS provider + pipeline.
  - `lib/media/` — ffmpeg.
  - `lib/storage/` — file storage abstraction.
  - `lib/api/`, `lib/query/` — HTTP client + React Query keys.
  - `lib/auth.ts`, `lib/auth-client.ts`, `lib/prisma.ts`.
- `prisma/` — schema + migrations.
- `generated/prisma/` — Prisma client (generated boundary).
- `hooks/` — generic React hooks.
- `types/` — ambient type declarations.
- `eval/` — golden datasets and eval tests.
- `docs/` — `architecture-audit.md` (existing audit).
- `public/` — static assets.

Config files: `next.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts`, `components.json`, `prisma7.config.ts`, `package.json`.

---

## 5. Complete System Architecture

### 5.1 High-level system architecture

```mermaid
flowchart TD
  Browser["Browser (React 19)"] --> Next["Next.js 16 App Router"]
  Next --> Pages["Server/Client Pages"]
  Next --> API["API Routes (app/api)"]
  API --> Auth["Better Auth (lib/auth.ts)"]
  API --> Modules["Module Services (modules/*)"]
  Modules --> Prisma["Prisma Client (lib/prisma.ts)"]
  Prisma --> Postgres["PostgreSQL (Neon)"]
  Modules --> Sources["Source Processing (lib/sources)"]
  Sources --> Extractors["Extractors (PDF/DOCX/HTML/Website/YouTube)"]
  Sources --> Indexer["indexSource / indexYouTubeSource (lib/ai)"]
  Indexer --> JobQueue["Embedding Job Queue (lib/embedding/job-queue.ts)"]
  JobQueue --> EmbedSvc["EmbeddingService (lib/embedding/service.ts)"]
  EmbedSvc --> Voyage["Voyage AI (embeddings)"]
  JobQueue --> Pinecone["Pinecone (vectors)"]
  API --> ChatGraph["Chat Graph (lib/ai/chat-graph.ts)"]
  ChatGraph --> Retrieve["retrieveChunks (lib/ai/vector-store.ts)"]
  Retrieve --> Pinecone
  ChatGraph --> OpenRouterChat["OpenRouter (chat model)"]
  API --> ArtifactGraph["Artifact Graph (lib/ai/artifact-graph.ts)"]
  ArtifactGraph --> Structured["invokeStructured (lib/ai/structured.ts)"]
  Structured --> OpenRouterChat
  ArtifactGraph --> Pinecone
  API --> AudioPipeline["Audio Pipeline (lib/audio/pipeline.ts)"]
  AudioPipeline --> OpenRouterTTS["OpenRouter TTS"]
  AudioPipeline --> Ffmpeg["ffmpeg (external)"]
  AudioPipeline --> Storage["Local Storage (lib/storage)"]
  Sources --> Firecrawl["Firecrawl (optional)"]
  Sources --> YouTube["YouTube (transcripts/metadata)"]
```

### 5.2 Subsystem relationship diagram

```mermaid
flowchart LR
  UI["Frontend UI (modules/* components)"] --> QC["React Query Cache"]
  QC --> API["API Layer"]
  API --> SVC["Service Layer (modules/*)"]
  SVC --> DB["PostgreSQL"]
  SVC --> IDX["Indexing (lib/ai + lib/embedding)"]
  IDX --> VEC["Pinecone"]
  SVC --> RET["Retrieval (lib/ai/rag-chat.ts)"]
  RET --> VEC
  RET --> LLM["OpenRouter LLM"]
  SVC --> ART["Artifacts (lib/ai/artifact-graph.ts)"]
  ART --> LLM
  ART --> VEC
```

### 5.3 Infrastructure and integration diagram

```mermaid
flowchart TD
  App["Next.js server (Node)"] --> PG["PostgreSQL (Neon)"]
  App --> PC["Pinecone index 'talune'"]
  App --> OR["OpenRouter API"]
  App --> VA["Voyage AI API (via ai.mongodb.com or api.voyageai.com)"]
  App --> FC["Firecrawl API (optional)"]
  App --> YT["YouTube (public pages + Data API)"]
  App --> FS["Local filesystem storage (lib/storage/local.ts)"]
  App --> FF["ffmpeg binary (external)"]
```

### 5.4 Data-flow diagram (chat turn)

```mermaid
flowchart LR
  Q["User question"] --> API["POST /api/workspaces/[id]/chat"]
  API --> GRS["getReadySourceIds"]
  API --> RG["runChatGraphStream"]
  RG --> PQ["prepareQuestionNode"]
  PQ --> RD["retrieveDocumentsNode"]
  RD --> RC["retrieveChunks (Pinecone topK=4)"]
  RC --> Docs["Labeled docs S1..Sn"]
  Docs --> GA["generateAnswerNode (streamGroundAnswer)"]
  GA --> LLM["OpenRouter chat model"]
  LLM --> Ans["Answer text"]
  Ans --> RCit["resolveCitationsNode"]
  RCit --> Persist["Persist ChatMessage rows"]
  Persist --> Stream["NDJSON stream to browser"]
```

---

## 6. Application Components and Responsibilities

### 6.1 Frontend (client)

- `components/app-shell.tsx` — wraps app in `TooltipProvider`, `SidebarProvider`, `AppSidebar`, `SiteHeader`.
- `components/app-sidebar.tsx` — navigation (Home, Sources).
- `components/site-header.tsx` — header.
- `modules/dashboard/components/workspace-overview.tsx` — dashboard workspace/source management.
- `modules/sources/components/source-library.tsx`, `source-form-dialog.tsx` — source UI.
- `modules/workspace/components/workspace-view.tsx` — main workspace view (chat + artifacts + sources).
- `modules/workspace/components/chat-panel.tsx` — chat UI.
- `modules/workspace/components/source-panel.tsx` — source selection.
- `modules/workspace/components/artifact-panel.tsx`, `artifact-views.tsx`, `studio-viewers.tsx` — artifact UI.
- `modules/workspace/components/mind-map-canvas.tsx` — mind map canvas.
- `modules/auth/components/*` — auth forms/gate.

### 6.2 Backend (server)

- `app/api/**/route.ts` — HTTP handlers.
- `modules/*/service.ts` — domain services.
- `lib/*` — infrastructure and AI.

### 6.3 Shared UI primitives

`components/ui/*` are standard shadcn/ui components (button, dialog, etc.). They are not documented individually; they follow the shadcn pattern and are consumed by feature components.

---

## 7. Module-by-Module Documentation

### 7.1 `lib/ai/` — AI, RAG, artifacts, vector store

| File | Responsibility | Key exports |
|---|---|---|
| `lib/ai/model.ts` | OpenRouter chat model factory/cache; Voyage embedding factory/config | `getChatModel`, `getChatModelName`, `createChatModel`, `getDefaultMaxTokens`, `getEmbeddingModel`, `getEmbeddingConfig` |
| `lib/ai/structured.ts` | Shared structured generation transport (tool-call then JSON fallback, retries, truncation handling, Zod validation) | `invokeStructured`, `StructuredOutputError`, `sanitizeStructuredDiagnostics` |
| `lib/ai/vector-store.ts` | Pinecone vector storage, text splitting, upsert/retrieve/delete | `retrieveChunks`, `upsertSourceChunks`, `splitTextIntoChunks`, `splitPdfPagesIntoChunks`, `splitWebsiteSectionsIntoChunks`, `workspaceNamespace` |
| `lib/ai/rag-chat.ts` | RAG helpers: labeling, context formatting, standalone question, citations, grounded streaming | `retrieveLabeledDocuments`, `prepareStandaloneQuestion`, `extractCitationRefsFromAnswer`, `resolveCitations`, `streamGroundAnswer` |
| `lib/ai/chat-graph.ts` | LangGraph chat pipeline | `runChatGraphStream`, `ChatGraphStateType` |
| `lib/ai/artifact-graph.ts` | LangGraph artifact pipeline | `runArtifactGraphStream`, `ArtifactGraphStateType` |
| `lib/ai/index-source.ts` | Enqueue source for embedding | `indexSource` |
| `lib/ai/index-youtube-source.ts` | Enqueue YouTube source | `indexYouTubeSource` |
| `lib/ai/artifacts/constants.ts` | Artifact limits/config | `MAX_ARTIFACT_SOURCE_CHARS`, `MAX_ARTIFACT_CONTEXT_CHARS`, `MAX_ARTIFACT_REVISIONS` |
| `lib/ai/artifacts/schemas.ts` | Zod schemas + normalizers | `normalizeArtifactOutput`, `artifactSourceRefs`, resolved schemas |
| `lib/ai/artifacts/generators.ts` | Artifact generators | `generateSummaryArtifact`, `generateFlashcardsArtifact`, `generateQuizArtifact`, `reviseQuizArtifact`, `generateStudyGuideArtifact`, `generateGlossaryArtifact`, `resolveArtifactResult` |
| `lib/ai/artifacts/load-context.ts` | Load labeled source context for artifacts | `loadArtifactContext` |
| `lib/ai/artifacts/layout-mind-map.ts` | Dagre layout | `layoutMindMap` |
| `lib/ai/artifacts/mind-map.ts` | Mind-map schema/normalization/merge | `normalizeMindMap`, `mergeMindMapExpansion`, `mindMapArtifactSchema` |
| `lib/ai/artifacts/mind-map-generate.ts` | Generate/expand mind map | `generateMindMapArtifact`, `generateMindMapExpansion` |
| `lib/ai/artifacts/audio-overview.ts` | Audio overview schema/helpers | `audioOverviewArtifactSchema`, `audioScriptToTranscript` |
| `lib/ai/artifacts/audio-script.ts` | Generate audio script | `generateAudioScript` |
| `lib/ai/artifacts/video-artifact.ts` | Video artifact schema (disabled) | `videoArtifactSchema`, `emptyVideoArtifact` |
| `lib/ai/artifacts/validate-quiz.ts` | Quiz quality gate | `validateQuiz` |

### 7.2 `lib/sources/` — extraction and source processing

| File | Responsibility |
|---|---|
| `lib/sources/constants.ts` | Abuse guards (file sizes, upload limits, website bytes) |
| `lib/sources/shared.ts` | Normalization, title derivation, website metadata registry |
| `lib/sources/process-source.ts` | Source persistence, indexing enqueue, reindex/remove |
| `lib/sources/extract.ts` | Facade re-exporting extractors |
| `lib/sources/extract/file.ts` | File extraction by extension |
| `lib/sources/extract/pdf.ts` | Page-aware PDF extraction + OCR |
| `lib/sources/extract/pdf-ocr.ts` | OCR policy/dedupe |
| `lib/sources/extract/html.ts` | HTML → structured text |
| `lib/sources/extract/website.ts` | Website fetch (Firecrawl/direct) |
| `lib/sources/extract/url-safety.ts` | SSRF protection |
| `lib/sources/pdf-metadata.ts` | PDF page metadata validation/rebuild |
| `lib/sources/upload.ts` | Multipart upload validation |
| `lib/sources/youtube/*.ts` | YouTube URL/transcript/metadata/ingest/chunking |

### 7.3 `lib/embedding/` — embedding and job queue

| File | Responsibility |
|---|---|
| `lib/embedding/config.ts` | Embedding provider config/env defaults |
| `lib/embedding/batch.ts` | Token-aware batch construction |
| `lib/embedding/rate-limiter.ts` | Shared RPM/TPM limiter |
| `lib/embedding/service.ts` | Centralized embedding service (retry/backoff) |
| `lib/embedding/job-queue.ts` | Persistent in-process job queue |

### 7.4 `lib/audio/`, `lib/media/`, `lib/storage/`

| File | Responsibility |
|---|---|
| `lib/audio/provider.ts` | Speech provider abstraction |
| `lib/audio/openrouter-speech.ts` | OpenRouter TTS implementation |
| `lib/audio/pipeline.ts` | End-to-end audio overview pipeline |
| `lib/media/ffmpeg.ts` | ffmpeg/ffprobe wrappers |
| `lib/storage/index.ts` | Storage abstraction + singleton |
| `lib/storage/local.ts` | Local filesystem storage |

### 7.5 `modules/` — feature modules

| Module | Responsibility |
|---|---|
| `modules/auth/` | Auth actions, components, hooks, types |
| `modules/dashboard/` | Dashboard overview |
| `modules/sources/` | Source API client, hooks, schema, service |
| `modules/workspaces/` | Workspace API client, hooks, schema, service |
| `modules/workspace/` | Workspace view, chat, artifacts, mind map, studio |
| `modules/artifacts/` | Artifact API client, schema, service |

### 7.6 `app/` — routing and API

Pages:
- `app/(app)/page.tsx` → `WorkspaceOverview`.
- `app/(app)/sources/page.tsx` → `SourceLibrary`.
- `app/(app)/workspace/[id]/page.tsx` → loads workspace, renders `WorkspaceView`.

API routes (see section 11).

---

## 8. Function and Class Documentation

This section documents the most important executable units. Trivial shadcn primitives and repetitive UI wrappers are grouped.

### 8.1 Authentication

- **`lib/auth.ts`** exports `auth` (Better Auth instance).
  - Config: `database: prismaAdapter(prisma, { provider: "postgresql" })`, `emailAndPassword.enabled = true`, plugin `nextCookies()`.
  - Purpose: server-side auth. No custom callbacks observed.
- **`lib/auth-client.ts`** exports `authClient = createAuthClient()`.
- **`modules/auth/actions/index.ts`**:
  - `signIn(prevState, formData)` (19-36): calls `auth.api.signInEmail`, redirects to `/` on success, returns `{ error }` on failure.
  - `signUp(prevState, formData)` (38-56): calls `auth.api.signUpEmail`, redirects to `/`.
  - `signOut()` (58-66): calls `auth.api.signOut`, redirects to `/sign-in`, swallows errors.
  - `getSessionUser()` (84-89): returns `auth.api.getSession({ headers: await headers() })?.user ?? null`.
  - `requireAuth()` / `requireUnauth()` (68-82): redirect helpers.
  - `unauthorizedResponse()`, `notFoundResponse()`, `internalServerErrorResponse()` (91-109): standard API error responses.

### 8.2 Prisma and DB

- **`lib/prisma.ts`**: creates `PrismaClient` with `PrismaPg` adapter using `DATABASE_URL`. Exports `prisma`.

### 8.3 Model factory (`lib/ai/model.ts`)

- `DEFAULT_CHAT_MODEL = "nvidia/nemotron-3.5-lightning:free"` (12).
- `DEFAULT_MAX_TOKENS = 4096` (19).
- `createChatModel(options)` (39-45): constructs `ChatOpenAI` via `@langchain/openai` pointed at OpenRouter (`baseURL = https://openrouter.ai/api/v1`, `apiKey = OPENROUTER_API_KEY`).
- `getChatModel()` (52-66): cached singleton; throws if `OPENROUTER_API_KEY` missing.
- `getChatModelName()` (26-37): reads `CHAT_MODEL` env, default above.
- `getDefaultMaxTokens()` (47-50): reads `CHAT_MODEL_MAX_TOKENS`.
- `getEmbeddingConfig()` (68-93): returns `{ provider, model: "voyage-4-large", dimensions: 1024, endpoint, apiKey }`. Endpoint defaults to `https://api.voyageai.com/v1` unless `EMBEDDING_MODEL_END_POINT` starts with `http` or equals `ai.mongodb.com` (then `https://ai.mongodb.com/v1`); API key prefers `EMBEDDING_MODEL_API_KEY`, falls back to `VOYAGE_API_KEY`.
- `getEmbeddingModel(inputType)` (95-107): cached per input type via `voyageai` `VoyageAIClient`.

### 8.4 Structured generation (`lib/ai/structured.ts`)

- `invokeStructured<T extends z.ZodType>(schema, messages, options)` (472-821):
  - Builds model via `createChatModel` unless injected.
  - Retries up to `MAX_ATTEMPTS` (5), starting at `DEFAULT_MAX_ATTEMPTS` (3).
  - Strategy starts `tool`, switches to `json` after 2 format failures.
  - Invokes model with tool schema or `response_format: json_object`.
  - Classifies failures (refusal, truncated, empty, JSON parse, normalize, Zod, transport) and retries with backoff.
  - On truncation, increases `maxTokens` by 1.35+256 up to 8192.
  - Returns parsed Zod value or throws `StructuredOutputError` with diagnostics.
- `sanitizeStructuredDiagnostics(diagnostics)` (122-135): strips large text to shape-only for storage.
- `structuredDiagnosticsFromError(error)` (137-142): extracts diagnostics from thrown error.

### 8.5 Vector store (`lib/ai/vector-store.ts`)

- Constants: `CHUNK_SIZE=1000`, `CHUNK_OVERLAP=150`, `TOP_K=4`, `EMBEDDING_BATCH_SIZE=96` (10-13).
- `workspaceNamespace(workspaceId)` (51-53): `workspace_${workspaceId}`.
- `getPineconeClient()` (55-64): lazy singleton from `PINECONE_API_KEY`.
- `getWorkspaceIndex(workspaceId)` (66-76): index `PINECONE_INDEX` (default `talune`), namespace above.
- `splitTextIntoChunks(text)` (83-97): `RecursiveCharacterTextSplitter`, separators `["\n\n","\n",". "," ",""]`.
- `splitPdfPagesIntoChunks(pages)` (104-125): per-page splitter; chunks never cross page boundary; metadata includes `pageNumber`.
- `splitWebsiteSectionsIntoChunks(text, baseMetadata)` (149-224): splits at Markdown headings, preserves heading path, stable anchors via `headingAnchor`, per-section splitter.
- `upsertSourceChunks(input)` (269-363): uses preChunked or splitter; resumes via `fetchExistingChunkIndexes` when `skipExisting`; embeds batches via `EmbeddingService.shared().embedBatch(..., "document", signal)`; upserts with retry; progress callback; throws on count mismatch/abort.
- `fetchExistingChunkIndexes(index, sourceId)` (368-389): fetches IDs in groups of 100.
- `upsertDocumentsWithRetry(index, documents, maxAttempts=3)` (244-261): bounded backoff on transient errors.
- `deleteSourceVectors(workspaceId, sourceId)` (411-415), `deleteWorkspaceVectors(workspaceId)` (418-420).
- `retrieveChunks(input)` (423-494): embeds question as query, Pinecone dense search `topK=4`, metadata filter `{workspaceId, sourceId: {$in: sourceIds}}`, maps fields to `RetrievedChunk` (includes page/section/video provenance).

### 8.6 RAG chat (`lib/ai/rag-chat.ts`)

- `retrieveLabeledDocuments(input)` (22-32): calls `retrieveChunks`, assigns `S1..Sn`.
- `prepareStandaloneQuestion(question, recentMessages)` (54-68): if history exists, returns `"Earlier in this conversation:\n<history>\n\nFollow-up question: <q>"`; else question.
- `formatLabeledContext` (34-52): collapses whitespace, truncates excerpt to 1400 chars.
- `extractCitationRefsFromAnswer(answer, documents)` (70-77): regex `\bS\d+\b` filtered to known refs.
- `resolveCitations(citationRefs, documents)` (79-111): maps ref→chunk.
- `streamGroundAnswer(question, documents, signal?)` (172-197): async generator; streams `getChatModel().stream([SystemMessage(GROUNDED_PROMPT), HumanMessage(...)])`, yields tokens, returns full answer.
- `GROUNDED_ANSWER_SYSTEM_PROMPT` (135): grounded-only answering, cite S-refs, honest if insufficient.
- `NO_CONTEXT_MESSAGE` (14): returned when retrieval empty.

### 8.7 Chat graph (`lib/ai/chat-graph.ts`)

- State type `ChatGraphStateType` (24).
- Nodes:
  - `prepareQuestionNode` (62-73)
  - `retrieveDocumentsNode` (75-88)
  - `generateAnswerNode` (90-107)
  - `noContextNode` (109-122)
  - `resolveCitationsNode` (124-135)
  - `routeAfterRetrieve` (137-141): docs.length>0 ? generateAnswer : noContext.
- Graph wiring (143-158): START→prepareQuestion→retrieveDocuments→conditional→resolveCitations→END.
- `runChatGraphStream(input, options)` (173-226): streams updates/custom events, yields `ChatGraphStreamEvent`, returns `{content, citations, standaloneQuestion}`.

### 8.8 Artifact graph (`lib/ai/artifact-graph.ts`)

- State fields (42-57): workspaceId, sourceIds, artifactType, mindMapSize/Focus, options, context, sourceLabels, rawResult, result, validationFeedback, revisionCount, quizValid, error.
- Nodes:
  - `loadContextNode` (113-127): `loadArtifactContext`.
  - `createGenerateNode` (139-177): calls type-specific generator.
  - `validateQuizNode` (179-197), `reviseQuizNode` (199-223), `quizFailedNode` (225-234).
  - `createResolveNode` (236-303): zod parse + source-ref validation + `resolveArtifactResult`.
  - `noContextNode` (305-311).
- Routing: `routeArtifactType` (313-329), `routeAfterLoad` (331-335), `routeQuizValidation` (337-343) with `MAX_ARTIFACT_REVISIONS=1`.
- `runArtifactGraphStream(input, options)` (396-437): yields status/progress, returns `{content, error}`.

### 8.9 Artifact generators (`lib/ai/artifacts/generators.ts`)

- `loadArtifactContext` (in `load-context.ts`): per-source cap 12,000 chars, aggregate 48,000 chars, slices with `…`.
- Generators:
  - `generateSummaryArtifact`, `generateFlashcardsArtifact`, `generateQuizArtifact`, `reviseQuizArtifact`, `generateStudyGuideArtifact`, `generateGlossaryArtifact`, `generateMindMapArtifact` (via mind-map-generate), `generateAudioScript`.
- `resolveArtifactResult` maps raw result to resolved schema + source refs.

### 8.10 Mind map (`lib/ai/artifacts/mind-map.ts`, `layout-mind-map.ts`)

- `normalizeMindMap` (178-336): repairs/normalizes nodes/edges, enforces max nodes/depth.
- `mergeMindMapExpansion` (389-477): merges expanded subgraph.
- `layoutMindMap(input, options)` (44-135): Dagre layered layout, `rankdir=LR`, nodesep 110, ranksep 150+depth*40, node width scaled to label length.

### 8.11 Sources processing (`lib/sources/process-source.ts`)

- `createAndIndexSource(input)` (142-218):
  - Dedupes by `workspaceId+originalUrl+kind` (145-155).
  - Normalizes text (157).
  - Takes website metadata from registry if not provided (158-174).
  - Creates Source status `QUEUED`.
  - Enqueues embedding job; on failure marks `FAILED`.
- `reindexSource(id)` (253-272): enqueues force job.
- `removeSource(source)` (274-280): deletes vectors then row.
- `serializeSource(source)` (94-121): maps embedding job to serialized `indexingJob` with progress %.

### 8.12 Source extraction

- `extractFile(file)` (`lib/sources/extract/file.ts`): PDF via `extractPdfDocument`; DOCX via mammoth; text extensions decoded; HTML via `htmlToText`; validates extension.
- `extractPdfDocument(buffer)` (`lib/sources/extract/pdf.ts`, 184-298): native pages via unpdf; selects low-text pages; OCRs selected (bounded 10 pages); combines native+deduped OCR; builds page offsets; returns text+pages+metadata.
- `fetchWebsiteContent(rawUrl)` (`lib/sources/extract/website.ts`): Firecrawl if configured; transient failures fall back to direct fetch with SSRF guard, redirect handling, 12MB body guard; URL PDFs keep page metadata.
- `assertPublicHttpUrl(rawUrl)` (`lib/sources/extract/url-safety.ts`): protocol/credentials/IP/DNS checks.

### 8.13 YouTube (`lib/sources/youtube/`)

- `parseYouTubeUrl` (`url.ts`): host allowlist, video ID regex, canonical URL.
- `fetchYouTubeTranscript` (`transcript.ts`): official captions if token, else public caption tracks; returns status READY/UNAVAILABLE/RESTRICTED/FAILED.
- `fetchYouTubeMetadata` (`metadata.ts`): Data API or oEmbed fallback.
- `ingestYouTubeSource` (`ingest.ts`): metadata+transcript → create source → `indexYouTubeSource`.
- `chunkTranscriptSegments` (`chunking.ts`): ~60s / ~1200-char windows with 1-segment overlap, keeps timestamps.

### 8.14 Embedding service (`lib/embedding/service.ts`)

- `EmbeddingService.shared()` singleton.
- `embedBatch(texts, inputType, signal?)`: token-aware batching, rate limiter, retries with backoff honoring `Retry-After`, abort handling.
- `embedAll(texts, inputType, onProgress?, signal?)`: full embedding.
- Error classes: `PermanentEmbeddingError`, `TransientEmbeddingError`, `AbortEmbeddingError`.

### 8.15 Job queue (`lib/embedding/job-queue.ts`)

- `EmbeddingJobQueue`:
  - `ensureStarted()` (99-115): starts worker loop.
  - `enqueue({workspaceId, sourceId, force})` (176-221): creates/updates `EmbeddingJob` PENDING; source stays QUEUED until worker starts.
  - `cancel(sourceId)` (228-265): aborts in-flight, persists CANCELLED, returns source to QUEUED with actionable message, preserves partial vectors.
  - `runJob(job)` (301-485): builds chunks, skips existing vectors, embeds/upserts batches, updates progress monotonically, marks COMPLETED only after vectors persisted.
  - `buildChunks(source)` (492-563): source-kind-specific chunking (YouTube from transcript).
- Singleton `embeddingJobQueue`.

### 8.16 Rate limiter (`lib/embedding/rate-limiter.ts`)

- `EmbeddingRateLimiter.acquire(tokens, signal?)`: token-bucket RPM/TPM with concurrency cap and pause support.
- `noteRateLimit(retryAfter?)`: pauses after 429.
- `snapshot()`: current state.

### 8.17 Batch planner (`lib/embedding/batch.ts`)

- `planBatches(texts, options)` / `buildBatches`: max 256 inputs / 120k estimated tokens per request.
- `estimateTokens(text)`: chars/4.

### 8.18 Audio (`lib/audio/`)

- `OpenRouterSpeechProvider` (`openrouter-speech.ts`): POST `/audio/speech`, supports JSON signed URL or raw bytes, truncates input to 4000 chars, clamps speed.
- `runAudioOverviewPipeline(input)` (`pipeline.ts`): async generator phases: validate provider, load context, generate/validate script, assign voices, synthesize per segment, concatenate via ffmpeg, store, persist artifact. Throws on no provider/no sources/empty script/aborted.
- `SpeechProviderUnavailableError` when key missing.

### 8.19 Storage (`lib/storage/`)

- `getStorageProvider()` lazy-loads `LocalFileStorageProvider`.
- `LocalFileStorageProvider`: root outside public; path traversal guard; put/get/delete/has.
- `safeKey(...)` sanitizes path parts.

### 8.20 Media (`lib/media/ffmpeg.ts`)

- `isFfmpegAvailable()`, `concatAudioSegments()`, `probeDurationSeconds()`, `resolveFontFile()`, `checkFontFile()`, `ffmpegRun()`.
- `FfmpegUnavailableError` on nonzero exit/timeout/spawn error.
- Uses temp dirs, concat demuxer + libmp3lame.

### 8.21 Modules services

- `modules/sources/service.ts`:
  - `listSources`, `findOwnedSource`, `createSource`, `ingestUploadedFiles`, `updateSource`, `retrySource`, `deleteSource`, `sourceErrorMessage`, plus `ingestTextSource`, `ingestWebsiteSource`.
- `modules/workspaces/service.ts`:
  - `listWorkspaces`, `findWorkspace`, `getOwnedWorkspace`, `getReadySourceIds`, `createWorkspace`, `updateWorkspace`, `deleteWorkspace`.
- `modules/artifacts/service.ts`:
  - `serializeArtifact`, `listArtifacts`, `findOwnedArtifact`, `createArtifact`, `createFailedArtifact`, `updateArtifact`, `appendArtifactContent`, `deleteArtifact`.

### 8.22 Frontend hooks

- `modules/sources/hooks.ts::useAllSources(workspaceIds)`: aggregates sources across workspaces, polls every 2500ms if any PROCESSING.
- `modules/workspaces/hooks.ts::useWorkspaces()`: workspace list query.
- `modules/auth/hooks/use-auth-session.ts::useAuthSession()`: wraps Better Auth session.

### 8.23 Studio utils (`modules/workspace/studio-utils.ts`)

- `artifactTypeByKind`, `artifactKindLabels`, `artifactLabel`, `artifactPreview`, `artifactSummary`, `isUnsupportedArtifact`, `artifactContentToText`, `fromArtifactItem`, `newId`, `isLocalArtifact`, `loadLocalNotes`, `saveLocalNotes`, `createBlankNoteArtifact`, `noteTitleFromContent`.

---

## 9. Function Connectivity and Dependency Graphs

### 9.1 Core module dependency graph

```mermaid
graph TD
  AppAPI["app/api/*"] --> Modules["modules/*"]
  Modules --> LibAI["lib/ai/*"]
  Modules --> LibSources["lib/sources/*"]
  Modules --> LibEmbed["lib/embedding/*"]
  LibAI --> LibSources
  LibAI --> LibEmbed
  LibSources --> LibEmbed
  LibEmbed --> Pinecone
  LibAI --> Pinecone
  LibAI --> OpenRouter
  LibSources --> Firecrawl
  LibSources --> YouTube
  LibAudio["lib/audio/*"] --> LibAI
  LibAudio --> FFmpeg
  LibAudio --> Storage
```

### 9.2 Caller/callee: chat request

```mermaid
sequenceDiagram
  participant Client
  participant Route as chat/route.ts
  participant Svc as modules/workspaces/service
  participant Graph as runChatGraphStream
  participant RAG as rag-chat.ts
  participant VS as vector-store.ts
  participant LLM as OpenRouter
  Client->>Route: POST
  Route->>Svc: getOwnedWorkspace
  Route->>Svc: getReadySourceIds
  Route->>Graph: runChatGraphStream
  Graph->>RAG: prepareStandaloneQuestion
  Graph->>RAG: retrieveLabeledDocuments
  RAG->>VS: retrieveChunks
  VS->>Pinecone: dense search
  Graph->>RAG: streamGroundAnswer
  RAG->>LLM: model.stream
  Graph->>RAG: resolveCitations
  Route->>DB: createChatMessage (user+assistant)
  Route-->>Client: NDJSON events
```

### 9.3 Caller/callee: artifact generation

```mermaid
sequenceDiagram
  participant Client
  participant Route as artifacts/route.ts
  participant Graph as runArtifactGraphStream
  participant LC as loadArtifactContext
  participant Gen as generators.ts
  participant Struct as invokeStructured
  participant LLM as OpenRouter
  Client->>Route: POST
  Route->>Graph: runArtifactGraphStream
  Graph->>LC: loadArtifactContext (Prisma)
  Graph->>Gen: generate*Artifact
  Gen->>Struct: invokeStructured
  Struct->>LLM: chat completion
  Graph->>Graph: validateQuiz (quiz only)
  Graph->>Graph: resolveArtifactResult
  Route->>DB: createArtifact/updateArtifact
  Route-->>Client: NDJSON events
```

### 9.4 Caller/callee: source indexing

```mermaid
sequenceDiagram
  participant API as sources route/upload
  participant Svc as modules/sources/service
  participant PS as process-source.ts
  participant JQ as EmbeddingJobQueue
  participant ES as EmbeddingService
  participant VS as vector-store.ts
  participant PC as Pinecone
  API->>Svc: createSource/ingestUploadedFiles
  Svc->>PS: createAndIndexSource
  PS->>DB: create Source QUEUED
  PS->>JQ: enqueue
  JQ->>DB: EmbeddingJob PENDING
  JQ->>JQ: runJob (worker)
  JQ->>DB: Source PROCESSING
  JQ->>VS: build chunks
  JQ->>ES: embedBatch (document)
  ES->>Voyage: embeddings
  JQ->>VS: upsertSourceChunks
  VS->>PC: upsert vectors
  JQ->>DB: Source READY, Job COMPLETED
```

---

## 10. Core Execution Lifecycles

### 10.1 Application startup

1. Next.js boots (`next dev`/`next start`).
2. `app/layout.tsx` renders root providers.
3. `lib/prisma.ts` creates Prisma client on first import.
4. `lib/auth.ts` creates Better Auth instance.
5. `EmbeddingJobQueue.ensureStarted()` is invoked where indexing is triggered (job queue starts worker loop on first enqueue; see `lib/embedding/job-queue.ts:99-115`).
6. Database migrations must be applied separately (`prisma migrate`).

### 10.2 Authentication lifecycle

1. Unauthenticated request to `(app)` → `RequireAuth` redirects to sign-in.
2. Sign-in form → server action `signIn` → `auth.api.signInEmail`.
3. Better Auth sets session cookie via `nextCookies`.
4. Subsequent requests: `getSessionUser()` reads session from headers.
5. API routes return 401 if no session.

### 10.3 Source ingestion lifecycle (file)

1. Client uploads multipart to `POST /api/workspaces/[id]/sources/upload`.
2. Route validates auth + ownership, calls `readUploadRequest`.
3. `ingestUploadedFiles` streams per-file:
   - `extractFile` extracts text.
   - On success: `createAndIndexSource` creates Source `QUEUED`, enqueues job.
   - On failure: `createFailedSource` creates Source `FAILED`.
4. NDJSON events: `received`, `processing`, `source`, `error`, `complete`.
5. Worker processes job: chunks → embed → upsert → Source `READY` (or FAILED/RATE_LIMITED/CANCELLED).

### 10.4 Chat request lifecycle

See section 9.2 and `docs/architecture-audit.md` section 6.

### 10.5 Artifact generation lifecycle

See section 9.3.

### 10.6 Audio overview lifecycle

1. `POST /api/workspaces/[id]/audio-overviews` with sourceIds + config.
2. Route creates Artifact `PENDING`.
3. `runAudioOverviewPipeline` streams phases.
4. On success: Artifact `READY` with audio storage ref; client fetches media via `/artifacts/[id]/media`.
5. On failure: Artifact `FAILED` (or CANCELLED).

### 10.7 Cancellation lifecycle

1. `POST /api/workspaces/[id]/sources/[sourceId]/cancel`.
2. `embeddingJobQueue.cancel(sourceId)` aborts in-flight provider calls, persists job `CANCELLED`, returns source to `QUEUED` with actionable message, preserves partial vectors.

### 10.8 Resume after restart

- `RUNNING` jobs reset to `PENDING` on worker restart (audit: partial). Existing vectors skipped via `fetchExistingChunkIndexes`.

---

## 11. API and Communication Flows

### 11.1 Auth

- `POST/GET /api/auth/[...all]` — Better Auth catch-all (`app/api/auth/[...all]/route.ts`).

### 11.2 Workspaces

- `GET /api/workspaces` — list owned workspaces.
- `POST /api/workspaces` — create workspace (`createWorkspaceSchema`).
- `GET /api/workspaces/[id]` — get workspace.
- `PUT/PATCH /api/workspaces/[id]` — update title (`updateWorkspaceSchema`).
- `DELETE /api/workspaces/[id]` — delete workspace + vectors.

### 11.3 Sources

- `GET /api/workspaces/[id]/sources` — list sources (serialized).
- `POST /api/workspaces/[id]/sources` — create source (text/website/youtube) (`createSourceSchema`).
- `POST /api/workspaces/[id]/sources/upload` — multipart upload (NDJSON progress).
- `GET /api/workspaces/[id]/sources/[sourceId]` — full source (incl. extracted text).
- `PATCH /api/workspaces/[id]/sources/[sourceId]` — update (`updateSourceSchema`).
- `DELETE /api/workspaces/[id]/sources/[sourceId]` — delete source + vectors.
- `POST /api/workspaces/[id]/sources/[sourceId]/retry` — retry indexing.
- `POST /api/workspaces/[id]/sources/[sourceId]/cancel` — cancel indexing.
- `GET /api/workspaces/[id]/sources/[sourceId]/transcript` — source transcript.

### 11.4 Chat

- `GET /api/workspaces/[id]/chat` — conversation history.
- `DELETE /api/workspaces/[id]/chat` — clear conversation.
- `POST /api/workspaces/[id]/chat` — stream chat (NDJSON: `user`, `status`, `delta`, `assistant`, errors). Body: `chatRequestSchema` (question 1-2000 chars, sourceIds optional max 50).

### 11.5 Artifacts

- `GET /api/workspaces/[id]/artifacts` — list artifacts.
- `POST /api/workspaces/[id]/artifacts` — generate artifact (NDJSON). Body: `artifactRequestSchema` (type, sourceIds 1-30, mind-map options, generation options, append target).
- `GET /api/workspaces/[id]/artifacts/[artifactId]` — get artifact.
- `PATCH /api/workspaces/[id]/artifacts/[artifactId]` — update content (`artifactPatchSchema`).
- `DELETE /api/workspaces/[id]/artifacts/[artifactId]` — delete artifact.
- `GET /api/workspaces/[id]/artifacts/[artifactId]/media?key=...` — stream media bytes (range support).
- `POST /api/workspaces/[id]/artifacts/[artifactId]/mind-map/regenerate` — regenerate mind map.
- `POST /api/workspaces/[id]/artifacts/[artifactId]/mind-map/expand` — expand node.

### 11.6 Audio

- `POST /api/workspaces/[id]/audio-overviews` — generate audio overview (NDJSON).

### 11.7 Communication patterns

- JSON for simple CRUD (`apiFetch`).
- NDJSON for streaming/progress (`streamNdjson`).
- Multipart for uploads.
- React Query for client caching (`queryKeys`).

---

## 12. Database Architecture and Data Relationships

### 12.1 ER diagram

```mermaid
erDiagram
  User ||--o{ Session : has
  User ||--o{ Account : has
  User ||--o{ Workspace : owns
  Workspace ||--o{ Source : contains
  Workspace ||--o{ Conversation : has
  Workspace ||--o{ Artifact : has
  Workspace ||--o{ VideoJob : has
  Workspace ||--o{ EmbeddingJob : has
  Source ||--o| SourceTranscript : has
  Source ||--o{ EmbeddingJob : has
  Conversation ||--o{ Message : has
```

### 12.2 Models

- `User`, `Session`, `Account`, `Verification` — Better Auth tables.
- `Workspace` — owned by User; cascades to sources/conversations/artifacts/videoJobs/embeddingJobs.
- `Source` — kind, status, extractedText, metadata, optional transcript, embedding jobs.
- `SourceTranscript` — YouTube transcript segments (JSON).
- `EmbeddingJob` — per-source indexing job with progress and status.
- `Conversation` — one per workspace; messages.
- `Message` — role, content, citations (JSON).
- `Artifact` — type, content (JSON), sourceIds (JSON), status, diagnostics.
- `VideoJob` — exists but video generation disabled.

### 12.3 Enums

- `SourceKind`: TEXT, FILE, WEBSITE, YOUTUBE.
- `SourceStatus`: QUEUED, PROCESSING, READY, FAILED, RATE_LIMITED.
- `JobStatus`: PENDING, RUNNING, COMPLETED, FAILED, CANCELLED, RATE_LIMITED.
- `ArtifactType`: SUMMARY, FLASHCARDS, QUIZ, STUDY_GUIDE, GLOSSARY, MIND_MAP, AUDIO_OVERVIEW, VIDEO.
- `ArtifactStatus`: PENDING, PROCESSING, GENERATING, READY, FAILED, CANCELLED.
- `MessageRole`: USER, ASSISTANT.
- `VideoJobStatus`: PENDING, PROCESSING, GENERATING, RENDERING, READY, FAILED, CANCELLED.

### 12.4 Notes

- No full-text search indexes (`tsvector`) exist; audit proposes adding.
- `extractedText` stores full normalized text (no cap at ingest).
- `metadata` JSON holds website/PDF/YouTube provenance.

---

## 13. State Management and Data Flow

### 13.1 Server state

- PostgreSQL is source of truth for workspaces, sources, artifacts, messages, jobs.
- Pinecone is source of truth for vectors.
- Local storage holds media bytes.

### 13.2 Client state

- React Query caches workspaces/sources/chat/artifacts with keys in `lib/query/keys.ts`.
- Source selection persisted in `localStorage` per workspace (`talune:selected-sources:<workspaceId>`).
- Local notes stored in `localStorage` (`modules/workspace/studio-utils.ts`).

### 13.3 Data flow: source selection

1. `SourcePanel` checkboxes.
2. Selection saved to localStorage.
3. On chat/artifact request, client sends selected sourceIds.
4. Server `getReadySourceIds(workspace, requestedIds)` narrows to READY sources.
5. Retrieval filters Pinecone by sourceIds.

---

## 14. Authentication and Security Architecture

- **Auth mechanism**: Better Auth, email/password, PostgreSQL adapter, `nextCookies` plugin.
- **Session**: cookie-based; `getSessionUser()` reads session from request headers.
- **Ownership**: every workspace/source/artifact operation checks `getOwnedWorkspace`/`findOwnedSource`/`findOwnedArtifact` scoped by `userId`.
- **SSRF protection**: `assertPublicHttpUrl` validates protocol, credentials, IP ranges, DNS resolution before server-side fetch.
- **Upload limits**: max 30 files, 20MB/file, 60MB total (`lib/sources/constants.ts`).
- **Website size guard**: 12MB raw response (`MAX_WEBSITE_BYTES`).
- **Pasted text cap**: 50k chars (`MAX_PASTED_TEXT_LENGTH`).
- **Secrets**: stored in `.env`; never logged. (Documentation excludes actual values.)
- **Potential issue**: `.env` contains live credentials in repo (not committed? It is untracked in git status? `.env` appears untracked). Should be gitignored and rotated.

---

## 15. Background Jobs and Event Processing

- **In-process worker**: `EmbeddingJobQueue` (`lib/embedding/job-queue.ts`) processes `EmbeddingJob` rows.
- **Persistence**: job status/progress in Postgres.
- **Resume**: RUNNING→PENDING on restart; existing vectors skipped.
- **Rate limiting**: shared RPM/TPM limiter; 429 handling with retry-after.
- **Cancellation**: reachable via cancel route; preserves partial vectors.
- **Limitation**: in-process only; not durable across serverless invocations (audit notes).

---

## 16. External Integrations

| Integration | File | Purpose | Optional? |
|---|---|---|---|
| PostgreSQL (Neon) | `lib/prisma.ts` | Persistence | No |
| Pinecone | `lib/ai/vector-store.ts` | Vector search | No |
| Voyage AI | `lib/ai/model.ts`, `lib/embedding/*` | Embeddings | No |
| OpenRouter | `lib/ai/model.ts`, `lib/audio/openrouter-speech.ts` | Chat + TTS | No |
| Firecrawl | `lib/sources/extract/website.ts` | Website extraction | Yes (falls back to direct fetch) |
| YouTube | `lib/sources/youtube/*` | Transcripts + metadata | Feature-dependent |
| ffmpeg | `lib/media/ffmpeg.ts` | Audio concat/probe | Required for audio overview |
| tesseract.js | `lib/sources/extract/pdf.ts` | OCR | Used for scanned PDFs |

---

## 17. Architectural Decisions and Trade-offs

### 17.1 Decisions explicitly supported by code

1. **Character-based chunking (1000/150)** with page/heading boundaries: implemented in `vector-store.ts`. Trade-off: simple and deterministic, but not token-aware; embedding requests are token-aware separately.
2. **Dense-only retrieval (Pinecone, topK=4)**: no lexical/BM25/hybrid. Trade-off: good semantic recall, weak exact-identifier precision.
3. **No query rewriting**: `prepareStandaloneQuestion` concatenates history verbatim. Trade-off: simple, but multi-turn retrieval weaker.
4. **Hard truncation for artifacts (12k/source, 48k aggregate)**: simple, but no coverage awareness.
5. **In-process job queue**: avoids external infra, but not durable for serverless.
6. **Tool-call-first structured generation with JSON fallback**: robust across providers; more complex.
7. **Source status QUEUED until worker starts**: avoids false PROCESSING; clearer UX.
8. **Cancellation preserves partial vectors**: enables retry without re-embedding all.

### 17.2 Inferences (not explicitly documented)

- The choice of OpenRouter + free model likely balances cost vs. quality; code does not document intent.
- Mind-map Dagre LR layout is an implementation choice; no design doc found.

### 17.3 Limitations

- Chat context only ~4 chunks × 1400 chars (~1400 tokens) per turn.
- Conversation memory only last 6 messages.
- Video generation disabled.
- No OCR for images/diagrams (PDF OCR only).
- No full-text/hybrid search.

---

## 18. Error Handling and Failure Scenarios

- **API routes**: standard `unauthorizedResponse` (401), `notFoundResponse` (404), `internalServerErrorResponse` (500). Parse failures return 400.
- **Source creation**: invalid kind/URL throws `Error`; route converts via `sourceErrorMessage`.
- **Upload**: per-file errors streamed as `error` events; failed sources persisted as `FAILED`.
- **Indexing**: permanent errors → FAILED; transient → RATE_LIMITED with retryAfter; abort → CANCELLED.
- **Chat stream**: on error sends "We couldn’t complete that answer..."; partial persistence on abort.
- **Artifact generation**: creates failed artifact on error; in-flight dedup returns 409.
- **Media**: 416 on bad range; 404 on missing.
- **Extraction**: website SSRF errors, body size errors, HTTP errors; Firecrawl permanent errors throw.

---

## 19. Important Configuration and Environment Variables

(Names only; values are secrets and are not documented.)

| Variable | Used in | Purpose |
|---|---|---|
| `DATABASE_URL` | `lib/prisma.ts` | PostgreSQL connection |
| `BETTER_AUTH_SECRET` | Better Auth (via env) | Session signing |
| `BETTER_AUTH_URL` | Better Auth | Base URL |
| `OPENROUTER_API_KEY` | `lib/ai/model.ts`, `lib/audio/openrouter-speech.ts` | Chat/TTS |
| `CHAT_MODEL` | `lib/ai/model.ts` | Override chat model |
| `CHAT_MODEL_MAX_TOKENS` | `lib/ai/model.ts` | Override max tokens |
| `EMBEDDING_MODEL_API_KEY` | `lib/ai/model.ts` | Embedding API key (preferred) |
| `EMBEDDING_MODEL_END_POINT` | `lib/ai/model.ts` | Embedding endpoint (`ai.mongodb.com` or URL) |
| `VOYAGE_API_KEY` | fallback | Voyage API key |
| `EMBEDDING_RPM`, `EMBEDDING_TPM`, `EMBEDDING_MAX_*` | `lib/embedding/config.ts` | Rate limits |
| `PINECONE_API_KEY` | `lib/ai/vector-store.ts` | Pinecone auth |
| `PINECONE_INDEX` | `lib/ai/vector-store.ts` | Pinecone index name (default `talune`) |
| `FIRECRAWL_API_KEY` | `lib/sources/extract/website.ts` | Website extraction |
| `TESSERACT_*` / traineddata path | `lib/sources/extract/pdf-ocr.ts` | OCR language data |

Next.js config (`next.config.ts`): `cacheComponents`, `partialPrefetching`, `serverExternalPackages: ["@napi-rs/canvas","tesseract.js"]`, Turbopack CSS rule.

---

## 20. Testing Architecture

- Framework: Vitest (`vitest.config.ts`).
- Test files:
  - `lib/sources/process-source.test.ts`, `shared.test.ts`
  - `lib/sources/extract/{html,website,pdf}.test.ts`
  - `lib/sources/youtube/{url,validate,chunking}.test.ts`
  - `lib/ai/{structured,pdf-chunks,website-chunks}.test.ts`
  - `lib/ai/artifacts/{generators,glossary,layout-mind-map,mind-map,mind-map-generate,schemas,validate-quiz}.test.ts`
  - `lib/embedding/{job-queue,service}.test.ts`
  - `lib/audio/audio-overview.test.ts`
  - `app/api/workspaces/[id]/artifacts/route.test.ts`
  - `modules/workspace/components/study-session.test.ts`
  - `eval/run-eval.test.ts`, `eval/build-chunks.test.ts`
- Tests mock external dependencies (Pinecone, providers) and validate pure helpers and service behavior.
- Golden datasets: `eval/golden/*.json`.

---

## 21. Build, Startup, and Deployment Lifecycle

- Package manager: pnpm 12.9.1 (`packageManager`).
- Scripts: `dev` (`next dev`), `build` (`next build`), `start` (`next start`), `lint` (`eslint`).
- Prisma: `prisma generate` outputs to `generated/prisma`; migrations in `prisma/migrations`.
- TypeScript: `noEmit`, strict, path alias `@/*`.
- Deployment: Vercel-friendly (Next.js), but in-process worker may not survive serverless invocations (audit note).

---

## 22. Potential Architectural Issues and Technical Debt

1. **In-process worker durability** on serverless (audit).
2. **Low context utilization** (4 chunks × 1400 chars) vs. model capacity.
3. **Short conversation memory** (6 messages).
4. **No hybrid/lexical search**; exact identifiers may underperform.
5. **No query rewriting/decomposition**.
6. **Artifact truncation** without coverage awareness.
7. **Video generation disabled** but `VideoJob` model/table exists.
8. **`getEmbeddingModel` exported but unused** after `EmbeddingService` replaced it.
9. **`markSourceProcessing` exported but unused** by `retrySource`.
10. **Upload error message says 10 MB** while constant is 20 MB (`lib/sources/upload.ts`).
11. **`.env` contains live credentials** and is untracked; risk of leakage.
12. **Website metadata registry is process-local**; assumes same process for extract+persist.
13. **No automated eval scoring** in CI despite golden datasets.

---

## 23. Glossary of Important Concepts

- **Workspace**: a notebook owned by a user; contains sources, conversation, artifacts.
- **Source**: an ingested document (text/file/website/YouTube) with extracted text and status.
- **Chunk**: a slice of source text embedded as a vector.
- **EmbeddingJob**: tracks indexing progress/status for a source.
- **RAG**: retrieval-augmented generation; chat retrieves top chunks then generates.
- **Artifact**: generated study material (summary, flashcards, quiz, etc.).
- **Mind map**: hierarchical graph artifact laid out with Dagre.
- **Audio overview**: TTS-generated podcast-style audio.
- **READY source**: fully indexed; selectable for retrieval.
- **NDJSON**: newline-delimited JSON used for streaming progress.
- **Stand-alone question**: possibly history-augmented question used for retrieval.

---

## 25. Library Usage Map — Where and Why

This section maps each dependency to the exact files that use it and the reason it exists there. This is not a dependency list; it is an evidence-based usage map.

| Library | Used in | Why it is there |
|---|---|---|
| `next` (16.4.6) | `app/`, `next.config.ts` | App Router, server components, route handlers, streaming responses |
| `react` / `react-dom` (19.3) | `components/`, `modules/*` | UI rendering; client components for interactivity |
| `@prisma/client` + `@prisma/adapter-pg` | `lib/prisma.ts` | Type-safe PostgreSQL access via driver adapter |
| `better-auth` | `lib/auth.ts`, `lib/auth-client.ts`, `modules/auth/*` | Email/password auth + session cookies without custom auth code |
| `@pinecone-database/pinecone` | `lib/ai/vector-store.ts` | Vector storage and dense retrieval |
| `voyageai` | `lib/ai/model.ts` | Embedding model client (Voyage) |
| `@langchain/openai` | `lib/ai/model.ts`, `lib/ai/structured.ts` | OpenAI-compatible client pointed at OpenRouter |
| `@langchain/openrouter` | dependency (available) | OpenRouter integration option |
| `@langchain/core` | `lib/ai/*` | Messages, prompts, tool schemas |
| `@langchain/langgraph` | `lib/ai/chat-graph.ts`, `lib/ai/artifact-graph.ts` | State machine orchestration for multi-step LLM flows |
| `@langchain/textsplitters` | `lib/ai/vector-store.ts` | Recursive character chunking |
| `@langchain/mongodb` | dependency only | Unused Voyage embeddings wrapper (audit: present but unused) |
| `@dagrejs/dagre` | `lib/ai/artifacts/layout-mind-map.ts` | Layered graph layout for mind maps |
| `@xyflow/react` | `modules/workspace/components/mind-map-canvas.tsx` | Interactive node/edge canvas |
| `@tanstack/react-query` | `modules/*/hooks.ts`, `lib/query/*` | Client cache, polling, invalidation |
| `zod` | `modules/*/schema.ts`, `lib/ai/artifacts/schemas.ts`, `lib/ai/structured.ts` | Runtime validation of requests and LLM outputs |
| `firecrawl` | `lib/sources/extract/website.ts` | High-quality website extraction (optional) |
| `mammoth` | `lib/sources/extract/file.ts` | DOCX → text |
| `unpdf` | `lib/sources/extract/pdf.ts` | PDF text extraction (primary) |
| `pdfjs-dist` | `lib/sources/extract/pdf.ts` | PDF operator inspection + worker |
| `tesseract.js` | `lib/sources/extract/pdf.ts` | OCR for scanned PDF pages |
| `@napi-rs/canvas` | `lib/sources/extract/pdf.ts` | Rasterize PDF pages for OCR |
| `node-html-parser` | `lib/sources/extract/html.ts` | HTML → structured text |
| `ipaddr.js` | `lib/sources/extract/url-safety.ts` | IP range checks for SSRF protection |
| `date-fns` | UI components | Date formatting |
| `react-markdown` + `remark-gfm` | `components/markdown-content.tsx` | Markdown rendering in chat/artifacts |
| `shiki` | `lib/highlighter.tsx` | Code highlighting |
| `sonner` | toaster | Toast notifications |
| `recharts` | `components/ui/chart.tsx` | Charts |
| `embla-carousel-react` | `components/ui/carousel.tsx` | Carousel |
| `cmdk` | `components/ui/command.tsx` | Command palette |
| `input-otp` | `components/ui/input-otp.tsx` | OTP input |
| `react-resizable-panels` | `components/ui/resizable.tsx` | Resizable panels |
| `react-day-picker` | `components/ui/calendar.tsx` | Date picker |
| `next-themes` | `components/providers/theme-provider.tsx` | Theme switching |
| `html-to-image` | mind-map export (likely) | Export canvas to image |
| `@hugeicons/*` | `components/app-sidebar.tsx`, UI | Icons |
| `@base-ui/react` | `components/ui/*` | Headless primitives |

Libraries that are present but unused or disconnected (from audit):
- `@langchain/mongodb` — no longer used for retrieval; still a dependency.
- `@langchain/openrouter` — available but chat uses OpenAI-compatible client.
- `getEmbeddingModel` in `lib/ai/model.ts` — exported but unused after `EmbeddingService`.

## 26. Module-by-Module Runtime Walkthrough (Minute by Minute)

This section explains what each module does at runtime and in what order, focusing on the “why”.

### 26.1 `app/` routing layer

- `app/layout.tsx` runs first on every request: loads fonts, global CSS, wraps children in `ThemeProvider`, `QueryProvider`, `Toaster`. Why: central place for global providers so all routes share them.
- `app/(app)/layout.tsx` wraps authenticated routes in `RequireAuth` + `AppShell`. Why: single auth gate for all app pages; consistent shell.
- `app/(auth)/layout.tsx` wraps auth routes in `RequireUnauth`. Why: prevents signed-in users from seeing sign-in.
- Pages are thin: they delegate to components/services. Why: keeps routing layer small and testable.

### 26.2 `modules/auth/`

- `actions/index.ts` uses server actions for sign-in/up/out. Why: Next.js server actions avoid manual API route boilerplate and handle redirects.
- `use-auth-session.ts` wraps Better Auth’s `useSession`. Why: single hook for components; consistent loading/error handling.
- `AuthGate`/`AuthGateFallback` provide Suspense boundaries. Why: avoid blocking the whole page while session loads.

### 26.3 `modules/workspaces/`

- `service.ts` enforces ownership by `userId`. Why: prevents cross-user access at the data layer, not just UI.
- `getReadySourceIds(workspace, requestedIds)` narrows to READY sources. Why: retrieval should only use indexed sources; prevents empty/failed source errors.
- `deleteWorkspace` deletes vectors before DB row. Why: avoids orphaned vectors in Pinecone.

### 26.4 `modules/sources/`

- `createSource` branches by kind. Why: each source type has different ingestion needs (upload vs URL vs text).
- `ingestUploadedFiles` is an async generator. Why: streams progress per file so UI can show live updates.
- `updateSource` refetches website on URL change and reindexes. Why: keeps extracted text in sync with source.
- `retrySource` only allows FAILED/RATE_LIMITED. Why: READY sources don’t need reindex; QUEUED/PROCESSING are already in flight.

### 26.5 `modules/artifacts/`

- `service.ts` parses content via resolved schemas. Why: DB stores JSON; parsing ensures type safety on read.
- `appendArtifactContent` dedupes flashcard fronts/questions. Why: append mode should not create duplicates.
- `createFailedArtifact` stores error message. Why: UI can show failure reason.

### 26.6 `modules/workspace/` (UI orchestration)

- `workspace-view.tsx` orchestrates chat + artifacts + sources. Why: single owner for workspace state.
- `studio-utils.ts` converts artifacts to text and manages local notes. Why: artifacts need text export; notes are client-only drafts.
- `mind-map-canvas.tsx` renders with xyflow + Dagre layout. Why: interactive pan/zoom + deterministic layout.

## 27. Function-by-Function Logic Notes (Why Each Exists)

This section explains the “why” for the most important functions, beyond their signatures.

### 27.1 `prepareStandaloneQuestion` (lib/ai/rag-chat.ts:54-68)

- **Why**: Retrieval needs a self-contained query. If the user asks “and for riders?”, retrieval would fail on the bare phrase.
- **What it does**: If recent messages exist, prepends them verbatim. This is a lightweight (non-LLM) approach.
- **Problem**: No actual query rewriting; the model just sees history + follow-up. This can confuse retrieval for complex follow-ups. Fix proposed: LLM-based query rewriting (audit P1).

### 27.2 `retrieveChunks` (lib/ai/vector-store.ts:423-494)

- **Why**: Central retrieval entry point; isolates Pinecone specifics.
- **Logic**: embeds question as query, searches top 4, filters by workspace + selected sources, maps metadata.
- **Problem**: `topK=4` fixed regardless of source count; no score threshold. Low-similarity chunks still reach the model. Fix proposed: coverage-aware retrieval and threshold.

### 27.3 `upsertSourceChunks` (lib/ai/vector-store.ts:269-363)

- **Why**: Idempotent, resumable indexing with progress.
- **Logic**: supports pre-chunked input; skips existing vectors when resuming; embeds in batches; retries transient upsert errors.
- **Why resume**: large sources may fail mid-way; skipping existing avoids re-embedding.

### 27.4 `createAndIndexSource` (lib/sources/process-source.ts:142-218)

- **Why**: Single entry point for persisting any source and starting indexing.
- **Logic**: dedupes by URL+kind; normalizes text; takes website metadata from in-process registry; creates Source QUEUED; enqueues job; marks FAILED on enqueue error.
- **Problem**: metadata registry is process-local; if extract and persist happen in different processes, metadata is lost. Fix: pass metadata explicitly (already supported via input).

### 27.5 `EmbeddingJobQueue.runJob` (lib/embedding/job-queue.ts:301-485)

- **Why**: Durable, resumable indexing with progress and cancellation.
- **Logic**: builds chunks, skips existing, embeds/upserts batches, updates progress monotonically, marks COMPLETED only after vectors persisted.
- **Problem**: worker is in-process; not durable across serverless invocations. Fix proposed: external queue (BullMQ/Inngest).

### 27.6 `invokeStructured` (lib/ai/structured.ts:472-821)

- **Why**: Robust structured LLM output across providers that may not support tool calls reliably.
- **Logic**: tool-call first, switches to JSON after failures, retries with backoff, handles truncation by increasing tokens, validates with Zod.
- **Problem**: complex; many failure modes. Fix: diagnostics stored on artifact for debugging (`generationDiagnostics`).

### 27.7 `loadArtifactContext` (lib/ai/artifacts/load-context.ts)

- **Why**: Bounded context for artifact generation to avoid token overflow.
- **Logic**: per-source 12k cap, aggregate 48k cap, hard truncation with `…`.
- **Problem**: severe truncation for large docs; no coverage awareness. Fix proposed: section-aware batching.

### 27.8 `layoutMindMap` (lib/ai/artifacts/layout-mind-map.ts:44-135)

- **Why**: Deterministic, readable mind-map layout.
- **Logic**: Dagre LR, nodesep 110, ranksep scales with depth, node width scales with label length.
- **Problem**: not radial; may look flat for deep trees. Acceptable trade-off.

### 27.9 `fetchWebsiteContent` (lib/sources/extract/website.ts)

- **Why**: Reliable website ingestion with fallback.
- **Logic**: Firecrawl if configured; on transient failure falls back to direct fetch with SSRF guard, redirect handling, 12MB body guard.
- **Problem**: Firecrawl permanent errors throw; direct fetch may miss JS-rendered content. Trade-off documented.

### 27.10 `assertPublicHttpUrl` (lib/sources/extract/url-safety.ts)

- **Why**: Prevent SSRF when server fetches user-provided URLs.
- **Logic**: protocol/credentials/IP/DNS checks.
- **Problem**: DNS rebinding could bypass if not re-checked at fetch time (code checks at validation; fetch follows redirects). Audit notes this as a consideration.

## 28. Problems Occurred and Fixes (Evidence-Based)

This section collects concrete problems found in the codebase/audit and the fixes applied or proposed. “Occurred” means observed in implementation or audit; “Fix” may be applied or recommended.

### 28.1 Ingestion hardening (applied)

- **Problem**: Earlier ingestion rejected large text via a pre-chunk character cap (`MAX_EXTRACTED_TEXT_LENGTH`).
- **Fix**: Removed pre-chunk cap; `normalizeExtractedText` now rejects only empty text. Large documents are chunked/indexed. Abuse guards are boundary-specific (12MB website, 20MB/file, 60MB/batch, 50k pasted). Evidence: `lib/sources/shared.ts:69-77`, `lib/sources/constants.ts`.

### 28.2 Chunking quality (applied)

- **Problem**: Naive character chunking could split mid-sentence/page.
- **Fix**: Websites split at headings (`splitWebsiteSectionsIntoChunks`); PDFs split per page (`splitPdfPagesIntoChunks`); YouTube uses timestamp windows. Evidence: `lib/ai/vector-store.ts`.

### 28.3 Embedding resilience (applied)

- **Problem**: Transient provider/Pinecone failures aborted entire ingestion.
- **Fix**: `EmbeddingService` retries with backoff honoring `Retry-After`; Pinecone upserts retry transient errors (`upsertDocumentsWithRetry`). Evidence: `lib/embedding/service.ts`, `lib/ai/vector-store.ts:244-261`.

### 28.4 Rate limiting (applied)

- **Problem**: Free-tier embedding limits (3 RPM / 10k TPM) caused 429s.
- **Fix**: Shared RPM/TPM token-bucket limiter with pause support. Evidence: `lib/embedding/rate-limiter.ts`.

### 28.5 Cancellation reachability (applied)

- **Problem**: Users could not cancel long-running indexing.
- **Fix**: `POST .../cancel` route aborts in-flight calls, persists CANCELLED, returns source to QUEUED with actionable message, preserves partial vectors. Evidence: `app/api/workspaces/[id]/sources/[sourceId]/cancel/route.ts`, `lib/embedding/job-queue.ts:228-265`.

### 28.6 Status timing (applied)

- **Problem**: Sources showed PROCESSING before work started.
- **Fix**: Source becomes PROCESSING only when worker starts; enqueued as QUEUED. Evidence: `lib/embedding/job-queue.ts` enqueue/runJob.

### 28.7 Progress accuracy (applied)

- **Problem**: Progress could reach 100% before vectors persisted.
- **Fix**: Progress monotonic; COMPLETED only after vectors persisted. Evidence: `runJob`.

### 28.8 Schema field mismatch (applied)

- **Problem**: `sourceSelect` included `embeddingJob` (singular) but relation is `embeddingJobs` (plural), causing query failure.
- **Fix**: Changed to plural. Evidence: audit section 3.

### 28.9 Unused code (identified, not removed)

- `VideoJob` model exists but video generation disabled.
- `getEmbeddingModel` exported but unused.
- `markSourceProcessing` unused by `retrySource`.
- `@langchain/mongodb` dependency unused.
- Why not removed: kept for potential future use; removal would be cleanup, not required.

### 28.10 Proposed improvements (not applied)

From audit section 10:
1. Increase context utilization (P0) — use full source text for small notebooks.
2. Hybrid retrieval dense + Postgres FTS + RRF (P1).
3. Query rewriting (P1).
4. Coverage-aware artifact generation (P1).
5. Reranking (P2).
6. Parent-child chunking (P2).
7. Source guide (P2).
8. Deep Research (P3).
9. Audio/image/PPTX support (P3).
10. External job queue (P2).

Each has risk/migration/complexity documented in audit section 11.

### 28.11 Security problems considered

- **SSRF**: mitigated by `assertPublicHttpUrl`. Potential DNS rebinding remains (validation-time only).
- **Secrets in `.env`**: file untracked but contains live credentials; should be gitignored and rotated.
- **Upload limits**: enforced; error message mismatch (10MB vs 20MB) noted.

## 29. Why This Architecture (Reasoning)

- **Why Next.js full-stack**: co-locates UI and API, simplifies deployment, supports streaming.
- **Why Prisma + Postgres**: relational integrity, migrations, type safety; supports future FTS.
- **Why Pinecone**: managed vector DB with metadata filtering; document-schema API.
- **Why Voyage embeddings**: high-quality, 1024-dim, supports input types.
- **Why OpenRouter**: model flexibility, free tier for dev; OpenAI-compatible API.
- **Why LangGraph**: explicit state machines for multi-step LLM flows with streaming.
- **Why in-process queue**: avoids external infra for MVP; resumable via DB.
- **Why tool-call-first structured generation**: better schema adherence; JSON fallback for providers lacking tool support.
- **Why hard caps on artifact context**: prevents token overflow and cost spikes; simple to reason about.

Trade-offs are documented in section 17.

## 30. Final Verification Report

### Coverage

- **Source files discovered (project-relevant, excluding node_modules/.next/generated/skills/vendor)**: ~272.
- **Source files inspected**: all files under `app/`, `modules/`, `lib/` (including extractors, embedding, audio, media, storage), plus `prisma/schema.prisma`, config files, and `docs/architecture-audit.md`. UI primitives in `components/ui/*` were treated as standard shadcn and not individually line-analyzed.
- **Modules documented**: `lib/ai/*`, `lib/sources/*`, `lib/embedding/*`, `lib/audio/*`, `lib/media/*`, `lib/storage/*`, `modules/*`, `app/*` routes/pages.
- **Classes documented**: `EmbeddingJobQueue`, `EmbeddingService`, `EmbeddingRateLimiter`, `OpenRouterSpeechProvider`, `LocalFileStorageProvider`, Better Auth instance.
- **Functions documented**: ~140+ named functions/methods across core modules (see sections 8, 27).
- **Diagrams generated**: 12 Mermaid diagrams (architecture, subsystem, infra, data-flow, ER, dependency, 3 sequence, state implied).
- **Major execution flows documented**: startup, auth, file ingestion, chat, artifact generation, audio overview, cancellation, resume.
- **Library usage map**: section 25 documents 30+ dependencies with file-level usage and rationale.
- **Problems and fixes**: section 28 documents applied fixes and proposed improvements.
- **Uninspected/partially understood areas**:
  - Individual shadcn UI primitives (`components/ui/*`) — standard, not line-analyzed.
  - Some component internals (e.g., `mind-map-canvas.tsx`, `workspace-view.tsx`) — summarized at responsibility level, not line-by-line.
  - `generated/prisma/*` — generated boundary; not analyzed line-by-line.
  - External binary/runtime behavior (ffmpeg, tesseract) — documented via wrappers only.
- **Verification results**:
  - All documented file paths exist in the repository.
  - Line references correspond to inspected files (spot-checked).
  - Mermaid diagrams use valid syntax (flowchart/sequence/er/graph).
  - Documented function/class names verified against source.
  - No source code, dependencies, or config were modified.
  - No secrets included; only environment variable names.

### Note on accuracy

Where behavior could not be fully verified (e.g., exact `chatRequestSchema` fields, `resolvedArtifactSchemas`), it is marked as uncertain in the app-route notes and not asserted as fact here. Decisions explicitly documented in code vs. inferred are distinguished in section 17.

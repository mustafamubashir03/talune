# Deployment readiness

Last verified: 2026-12-21. No production migrations were run.

## Verified facts

### Prisma and build

- Prisma 7.10.1 generates a custom client into `generated/prisma`, which is gitignored.
- `prisma generate` succeeds without a live database connection.
- `package.json` now runs `prisma generate && next build`, so fresh Vercel builds generate the client exactly once at build time.
- `prisma validate` passes.

### Embedding queue

- `prisma/migrations/20261128000000_embedding_jobs/migration.sql` creates a real persistent `embedding_job` table with a unique `sourceId`, status enum, retry timestamp, progress counters, and indexes.
- The old worker was not durable: `ensureStarted()` launched an in-process loop plus `setInterval`, claimed jobs with a non-atomic read-then-update, and kept worker state in memory.
- No Inngest integration exists in application code. It appears only as a proposal in documentation.
- The queue now uses a bounded, stateless drain:
  - atomic conditional claim on `PENDING` or due `RATE_LIMITED` jobs;
  - `startedAt` doubles as a 15-minute lease, so stale `RUNNING` jobs are reclaimed;
  - cancellation is read from persisted job status, so it works across instances;
  - each invocation claims at most one job by default and exits before a 240-second internal ceiling;
  - Vercel route `maxDuration` is 300 seconds.
- Pinecone vector IDs are still derived from the original chunk index, so resumed jobs do not duplicate vectors.

### Pinecone

Verified from the local environment without printing credentials:

- index: `talune`
- dimension: `1024`, matching the default `voyage-4-large` embedding dimension
- metric: cosine
- status: ready
- host: `talune-lwakf58.svc.aped-4627-b74a.pinecone.io`
- spec: serverless, AWS `us-east-1`, on-demand read capacity
- vector type: dense

### Native OCR dependencies

- `pnpm-lock.yaml` contains prebuilt `@napi-rs/canvas` Linux x64 GNU and musl packages.
- `eng.traineddata` is checked in, so OCR does not need a runtime download.
- Local imports of `@napi-rs/canvas` and `tesseract.js` succeed.
- `next.config.ts` keeps both packages external to the server bundle.
- Runtime behavior on Vercel's Linux image still needs a live PDF/OCR smoke test.

### Database

- The `DATABASE_URL` in the local `.env` parses to a Neon pooled host (`*.neon.tech`) with `sslmode` and `channel_binding` set.
- Read-only `prisma migrate status` against that local `.env` database reports: **11 migrations found; database schema is up to date**.
- This does not prove that the local `.env` database is the intended production target. Confirm before any migration operation.

### Environment variables referenced in source

Required or important:

- `DATABASE_URL`
- `BETTER_AUTH_SECRET` (Better Auth framework requirement; not referenced directly in app source)
- `BETTER_AUTH_URL` (must be the final `.vercel.app` URL, not `localhost:3000`)
- `OPENROUTER_API_KEY`
- `PINECONE_API_KEY`
- `PINECONE_INDEX`
- `VOYAGE_API_KEY`
- `EMBEDDING_MODEL_API_KEY`
- `EMBEDDING_MODEL_END_POINT`
- `FIRECRAWL_API_KEY`
- `YOUTUBE_API_KEY` (optional YouTube metadata path)
- `CRON_SECRET` (new scheduled drain)

Optional tuning names found in source:

- `CHAT_MODEL`
- `EMBEDDING_MODEL`
- `EMBEDDING_DIMENSIONS`
- `EMBEDDING_RPM`
- `EMBEDDING_TPM`
- `EMBEDDING_MAX_INPUTS_PER_REQUEST`
- `EMBEDDING_MAX_TOKENS_PER_REQUEST`
- `EMBEDDING_MAX_CONCURRENCY`
- `EMBEDDING_MAX_RETRIES`
- `EMBEDDING_BASE_BACKOFF_MS`
- `EMBEDDING_MAX_BACKOFF_MS`
- `EMBEDDING_MAX_TEXT_CHARS`
- `EMBEDDING_CHARS_PER_TOKEN`
- `VOYAGE_API_BASE_PATH`
- `TTS_MODEL`
- `FFMPEG_PATH`
- `FFPROBE_PATH`
- `FFMPEG_FONT`
- `STORAGE_DIR`
- `OCR_LANG_PATH`

When `EMBEDDING_MODEL_END_POINT` and `EMBEDDING_MODEL_API_KEY` are set, they take precedence over `VOYAGE_API_KEY`. The local environment currently uses the endpoint `ai.mongodb.com`.

## Changes made

- `package.json`: build script now runs `prisma generate && next build`.
- `lib/embedding/job-queue.ts`: replaced unbounded in-process worker with bounded atomic-claim drain; persisted cancellation; stale lease reclaim; exported `drainEmbeddingJobs`.
- `app/api/embedding/drain/route.ts`: new protected scheduled route with `maxDuration = 300`.
- `vercel.json`: Hobby-compatible `*/15 * * * *` Vercel Schedule targeting `/api/embedding/drain`.
- Long-running API routes: explicit `maxDuration = 300`.
- `lib/embedding/job-queue.test.ts`: added coverage for bounded draining, atomic claim, stale lease reclaim, and lost-claim skipping.
- `eval/build-chunks.test.ts`: removed a hardcoded Neon connection string from the working tree. It remains in git history and should be rotated.

## Verification performed

- `npx tsc --noEmit` — passed.
- `pnpm lint` — passed.
- `npx prisma validate` — passed.
- `npx vitest run --exclude='eval/**'` — 24 files, 130 tests passed.
- `pnpm build` — passed, including Prisma generation and the new drain route.
- Full suite including `eval/**`: 130 passed, 2 failed. Both failures are pre-existing golden-eval data/temp-file dependencies (`eval/build-chunks.test.ts` expects a specific source row; `eval/run-eval.test.ts` expects `sources.json` written by the former). They are unrelated to the deployment changes.

## Known deployment limitations to confirm

- Vercel Functions accept 4.5 MB request bodies by default. The app declares 20 MB per file and 60 MB per batch, so large uploads will return 413 unless a direct-upload/storage design or a Pro 20 MiB opt-in is chosen.
- Audio overviews are written to local filesystem storage, which is not durable on Vercel. Playback can fail after cold starts or redeploys unless media storage is moved to a durable provider.
- OCR runtime compatibility is verified only at build/import level locally; live Vercel smoke test is still required.

## Manual actions still required

1. Run `vercel login` interactively.
2. Confirm that the Neon pooled database in `.env` is the intended production database. No migration has been run against it in this work.
3. Approve rotation of the credential previously hardcoded in `eval/build-chunks.test.ts`.
4. Decide whether to address the upload-size and audio-storage limitations before or after the first production smoke test.

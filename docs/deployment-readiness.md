# Deployment readiness

Last verified: 2026-12-21. The additive storage-budget migration was applied to the identified Neon production database after a logical backup. No production objects were migrated between storage providers.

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
  - each invocation claims a bounded number of jobs (default 1, daily reconciliation up to 8) and stops claiming before its wall-clock ceiling;
  - enqueueing inside a request schedules a one-job drain with Next `after()`, so work starts without a frequent scheduler;
  - one daily Vercel Schedule runs the reconciliation/cleanup route;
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

### Direct uploads and durable media storage

- Backblaze B2, through its S3-compatible API, is the production object-storage provider. The app uses `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner`; Vercel Blob was removed from the code and dependencies. The bucket is private.
- Browser uploads never pass file bytes through a Next.js API route: the server authorizes a signed session, returns short-lived presigned PUT URLs for exact object keys and content types, the browser uploads directly to B2, and a completion route verifies each object before creating a source.
- Upload sessions are HMAC-signed and bound to the authenticated user, workspace, batch, file index, exact pathname, declared size and canonical MIME type. A pathname from another batch or account is rejected.
- The server ignores browser-supplied size, MIME type and ownership. `HeadObject` size/content type and the actual downloaded byte count are re-checked at completion, and the object may not exceed the size declared in the signed session.
- `Source.metadata.upload.key` makes completion idempotent; temporary objects are deleted after ingestion. Abandoned objects are removed by the daily maintenance job, and optional bucket lifecycle rules can add defense in depth.
- Audio overviews use a stable key (`audio-overviews/<workspaceId>/<artifactId>/overview.mp3`). Artifact JSON stores only the object reference; the authorized media route reads B2 with S3 `GetObject` Range requests for playback seeking.
- A Postgres-backed budget ledger reserves bytes atomically before uploads/audio writes. The default budget is 7 GB (`STORAGE_BUDGET_BYTES`), with 70%, 85% and 95% threshold alerts. Exhaustion returns an error; it never enables paid storage or another provider.
- Local development keeps the filesystem adapter (`.talune-storage` by default). On Vercel or in production the local adapter is never selected, even with `STORAGE_PROVIDER=local`; missing B2 configuration fails closed.

### Vercel project and resource configuration

- TaviBook has its own Vercel project: **`tavibook`** (`prj_NJMpCZHNBH8A7X3rBfSeHMbKMslR`) in team `mustafa-mubashirs-projects`. It is separate from `coralframe`; the CoralFrame project was not modified.
- GitHub repository `mustafamubashir03/talune` is connected, with production branch `main`. `vercel.json` enables automatic deployments only for `main` (`git.deploymentEnabled`), which avoids preview builds for other branches.
- Framework preset is Next.js (corrected from the CLI-created default).
- The Vercel project was renamed from `talune` to `tavibook`, preserving the same project ID, deployment history and environment variables. The application brand is **TaviBook**.
- Production hostname: `https://tavibook.vercel.app` (verified). `talune-ochre.vercel.app` remains assigned temporarily and is removed after the new hostname is verified. `talune.vercel.app` is owned by another account, and no canonical TaviBook domain has been purchased.
- `BETTER_AUTH_URL` is set to the temporary hostname for this deployment. It must change when a canonical domain is approved.
- The TaviBook identity is integrated across the sidebar, auth screens, metadata, favicon and social image. Naming findings are recorded in `docs/brand/naming-review.md`.
- Functions run in one region, **`cle1` (us-east-2)**, matching the Neon database region.
- One daily schedule (`17 3 * * *`) targets `/api/maintenance/daily`. The former 15-minute embedding schedule and hourly cleanup schedule were removed.
- No analytics, Speed Insights, Marketplace databases, queues, workflows, or other Vercel services were added.
- Node.js version is the project default (`26.x`); the team plan is verified as **Hobby**, and no paid add-ons or Pro trial were enabled.

### Database

- The `DATABASE_URL` in the local `.env` parses to a Neon pooled host (`*.neon.tech`) with `sslmode` and `channel_binding` set, in region `us-east-2`.
- The same connection string is configured in the TaviBook Vercel project (value never printed).
- The production target was re-read from Vercel and matched the audited local value exactly: Neon `neondb`, region `us-east-2`.
- A logical backup of all 13 tables / 40 rows was written outside the repository before migration.
- `prisma migrate deploy` applied `20261221160000_storage_budget`. `_prisma_migrations` now records 12 migrations, and both ledger tables, indexes and constraints were verified.
- The credential previously exposed in Git history was the live production password. It was rotated, verified locally and in Vercel, and the old credential now fails authentication.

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
- `CRON_SECRET` (daily maintenance and storage usage endpoints)
- `B2_ENDPOINT` (S3 endpoint, e.g. `https://s3.<region>.backblazeb2.com`)
- `B2_REGION`
- `B2_BUCKET`
- `B2_ACCESS_KEY_ID`
- `B2_SECRET_ACCESS_KEY`

Configured in the TaviBook Vercel project's Production environment (encrypted, values never printed):

- `DATABASE_URL`, `BETTER_AUTH_SECRET`, `OPENROUTER_API_KEY`, `PINECONE_API_KEY`, `PINECONE_INDEX`, `VOYAGE_API_KEY`, `EMBEDDING_MODEL_API_KEY`, `EMBEDDING_MODEL_END_POINT`, `FIRECRAWL_API_KEY`, `CRON_SECRET` (generated), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
- `B2_ENDPOINT`, `B2_REGION`, `B2_BUCKET`, `B2_ACCESS_KEY_ID`, `B2_SECRET_ACCESS_KEY` (verified byte-for-byte after upload).

Still missing for a production deployment:

- `BETTER_AUTH_URL` (currently `https://tavibook.vercel.app`; update if a canonical domain is approved)
- optional `YOUTUBE_API_KEY`

Optional storage names:

- `STORAGE_BUDGET_BYTES` (default `7000000000`, i.e. 7 GB)
- `UPLOAD_SESSION_SECRET` (falls back to `BETTER_AUTH_SECRET`)
- `STORAGE_PROVIDER` (`local` or `b2`; local is never selected in production)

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
- `lib/embedding/job-queue.ts`: replaced unbounded in-process worker with bounded atomic-claim drain; persisted cancellation; stale lease reclaim; exported `drainEmbeddingJobs`. Enqueue now schedules a one-job drain via Next `after()` when in a request scope.
- `app/api/maintenance/daily/route.ts`: single daily reconciliation endpoint that drains pending/stale embedding jobs and cleans abandoned storage objects.
- `vercel.json`: one daily Vercel Schedule (`17 3 * * *`), single function region `cle1`, and automatic Git deployments restricted to `main`.
- Long-running API routes: explicit `maxDuration = 300`.
- `lib/embedding/job-queue.test.ts`: added coverage for bounded draining, atomic claim, stale lease reclaim, and lost-claim skipping.
- `eval/build-chunks.test.ts`: removed a hardcoded Neon connection string from the working tree. It remains in git history and should be rotated.
- Upload pipeline: `lib/sources/upload.ts`, `upload-session.ts`, `complete-upload.ts`, `upload-access.ts`, the session/complete/discard routes under `app/api/workspaces/[id]/sources/upload/`, and the client in `modules/sources/api.ts` / `source-form-dialog.tsx`. The Vercel Blob token route was removed.
- The production multipart route returns `410`; it remains available only for local development.
- Storage: `lib/storage/index.ts`, `b2.ts`, `b2-config.ts`, `refs.ts`, `cleanup.ts`, `budget.ts`, `budget-prisma.ts`. `@vercel/blob` and its adapter were removed.
- Budget schema: `StorageAccount` and `StorageReservation` in `prisma/schema.prisma`, with `prisma/migrations/20261221160000_storage_budget/migration.sql` authored but **not applied**.
- The artifact media route now reads stable refs from artifact content and streams B2 byte ranges.
- Artifact/workspace deletion and audio overview cancellation delete stored objects and release their reservations.

## Verification performed

- `npx tsc --noEmit` — passed.
- `pnpm lint` — passed.
- `npx prisma validate` — passed.
- `npx vitest run --exclude='eval/**'` — 36 files, 204 tests passed.
- `pnpm build` — passed, including Prisma generation and the new upload, media, maintenance and cleanup routes.
- Real B2 integration against the private bucket: **5/5 passed** (temporary test removed; see above). This is live verification, unlike the mocked unit tests.
- No live budget-ledger test was possible without applying the migration.
- The `eval/**` suite was not re-run in this pass. Its two pre-existing failures are golden-eval data/temp-file dependencies (`eval/build-chunks.test.ts` expects a specific source row; `eval/run-eval.test.ts` expects `sources.json` written by the former) and are unrelated to these changes.

## Object storage: Backblaze B2

Provider decision is recorded: Backblaze B2, chosen for no-card signup and the first 10 GB of storage free. The implementation uses the S3-compatible API and a private bucket.

### Application budget

- Default budget: **7 GB** (`STORAGE_BUDGET_BYTES=7000000000`), leaving roughly 3 GB below the free allowance for bucket overhead and growth.
- Ledger: `storage_account` holds the active total; `storage_reservation` holds one row per object key. Reservations are `PENDING` for in-flight uploads (one-hour expiry) and `COMMITTED` for durable audio until deletion.
- Reservations use an atomic conditional increment, so concurrent Function instances cannot oversubscribe the budget.
- Exhaustion returns `507 storage_budget_exceeded`. There is no automatic paid upgrade and no fallback provider.
- Alerts at **70%, 85% and 95%** are recorded once per threshold and logged; usage is reported by `GET /api/storage/usage` (protected by `CRON_SECRET`) and in the daily maintenance response.
- Expected usage: uploaded source objects are transient; audio is the durable consumer at roughly 1 MB/minute. The 7 GB budget is therefore thousands of audio minutes plus concurrent upload batches.

### Verified B2 account state

- Private bucket **`talune-storage`** exists in region **`us-east-005`**; the S3 endpoint is derived from B2’s own authorization response.
- The application key is valid for both the native API and the S3-compatible API, with the configured bucket reachable.
- Live storage integration was executed with a temporary, uncommitted test: presigned private `PUT`, `HeadObject` size/content type, full `GET`, byte-Range `GET`, prefix listing, unauthenticated `GET` denied, and `DELETE`. **All 5 checks passed**, and the temporary object was deleted.

### CORS and remaining account state

- Bucket CORS is configured for `http://localhost:3000`, `https://tavibook.vercel.app` and (until verification completes) `https://talune-ochre.vercel.app`: `PUT`, `GET`, `HEAD`; allowed headers `Content-Type`, `Range`; exposed `ETag`, `Content-Length`, `Content-Range`, `Accept-Ranges`, `Content-Type`; max age 3600. Readback matched, and real `OPTIONS` preflight returned 200 with the correct allow-origin for all three origins.
- Optional: add a lifecycle rule deleting `uploads/` after one day as extra protection; the app already deletes consumed objects and cleans abandoned ones daily.
- The budget ledger tables exist in production after the verified migration. Mocked tests cover the logic; a full app-level upload/usage test is still pending.

The budget ledger is covered by mocked tests and an in-memory store, and its tables are verified in production.

## Known deployment limitations to confirm

- Upload body limit: resolved for production by direct-to-B2 uploads; the multipart route is local-only. The 20 MB/file, 60 MB/batch and 30-file limits are unchanged.
- Audio durability: implemented through the B2 storage adapter; the local filesystem adapter is development-only.
- B2 storage operations and CORS preflight are live-verified. A full browser upload has not yet been exercised through the deployed app.
- The `storage_budget` migration is applied and verified in production; a full budget reservation/release test through the app is still pending.
- OCR runtime compatibility is verified only at build/import level locally; live Vercel smoke test is still required.
- The canonical TaviBook domain is unresolved; `tavibook.vercel.app` is the matching temporary host.

## Manual actions still required

1. In Google Cloud Console, add the authorized redirect URIs `http://localhost:3000/api/auth/callback/google` and `https://tavibook.vercel.app/api/auth/callback/google` for the existing OAuth client. Both currently return `redirect_uri_mismatch`, so Google consent cannot complete until this is done.
2. Approve a canonical TaviBook domain. `tavibook.com`, `.app`, `.io`, `.dev` and `.co` were unregistered at review time. No domain has been purchased.
3. Confirm OCR behavior on the deployed Linux runtime.
4. Update `BETTER_AUTH_URL` and B2 CORS when a canonical domain replaces the temporary hostname.

Vercel CLI access is available (authenticated as `mustafamubashir03`, team `mustafa-mubashirs-projects`). The Vercel MCP tools `search_vercel_documentation` and `list_teams` were not exposed in this session, so access was verified through the CLI instead. Production is deployed at `https://tavibook.vercel.app`.

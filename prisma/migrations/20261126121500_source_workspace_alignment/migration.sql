-- Align the database with the current schema: sources belong directly to a
-- workspace, and there is no notebook layer.
CREATE TYPE "SourceKind" AS ENUM ('TEXT', 'FILE', 'WEBSITE');
CREATE TYPE "SourceStatus" AS ENUM ('PROCESSING', 'READY', 'FAILED');

ALTER TABLE "source" ADD COLUMN "workspaceId" TEXT;

UPDATE "source" s
SET "workspaceId" = n."workspaceId"
FROM "notebook" n
WHERE s."notebookId" = n."id";

DELETE FROM "source" WHERE "workspaceId" IS NULL;

ALTER TABLE "source" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "source" DROP CONSTRAINT IF EXISTS "source_notebookId_fkey";
ALTER TABLE "source" DROP COLUMN IF EXISTS "notebookId";
ALTER TABLE "source" DROP COLUMN IF EXISTS "url";
ALTER TABLE "source" DROP COLUMN IF EXISTS "note";
ALTER TABLE "source" ADD COLUMN "kind" "SourceKind" NOT NULL DEFAULT 'TEXT';
ALTER TABLE "source" ADD COLUMN "extractedText" TEXT NOT NULL DEFAULT '';
ALTER TABLE "source" ADD COLUMN "status" "SourceStatus" NOT NULL DEFAULT 'READY';
ALTER TABLE "source" ADD COLUMN "errorMessage" TEXT;

DROP INDEX IF EXISTS "source_notebookId_idx";
CREATE INDEX "source_workspaceId_idx" ON "source"("workspaceId");

ALTER TABLE "source"
ADD CONSTRAINT "source_workspaceId_fkey"
FOREIGN KEY ("workspaceId") REFERENCES "workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DROP TABLE IF EXISTS "notebook";

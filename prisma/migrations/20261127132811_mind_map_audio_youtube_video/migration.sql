-- CreateEnum
CREATE TYPE "VideoJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'GENERATING', 'RENDERING', 'READY', 'FAILED', 'CANCELLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ArtifactStatus" ADD VALUE 'PENDING';
ALTER TYPE "ArtifactStatus" ADD VALUE 'PROCESSING';
ALTER TYPE "ArtifactStatus" ADD VALUE 'GENERATING';
ALTER TYPE "ArtifactStatus" ADD VALUE 'CANCELLED';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ArtifactType" ADD VALUE 'MIND_MAP';
ALTER TYPE "ArtifactType" ADD VALUE 'AUDIO_OVERVIEW';
ALTER TYPE "ArtifactType" ADD VALUE 'VIDEO';

-- AlterEnum
ALTER TYPE "SourceKind" ADD VALUE 'YOUTUBE';

-- AlterTable
ALTER TABLE "source" ADD COLUMN     "metadata" JSONB;

-- CreateTable
CREATE TABLE "source_transcript" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "language" TEXT,
    "status" TEXT NOT NULL DEFAULT 'READY',
    "kind" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "segments" JSONB NOT NULL,
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "source_transcript_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "video_job" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "artifactId" TEXT,
    "provider" TEXT NOT NULL,
    "model" TEXT,
    "status" "VideoJobStatus" NOT NULL DEFAULT 'PENDING',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "providerJobId" TEXT,
    "input" JSONB NOT NULL,
    "output" JSONB,
    "errorMessage" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "video_job_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "source_transcript_sourceId_key" ON "source_transcript"("sourceId");

-- CreateIndex
CREATE INDEX "video_job_workspaceId_idx" ON "video_job"("workspaceId");

-- CreateIndex
CREATE INDEX "video_job_status_idx" ON "video_job"("status");

-- AddForeignKey
ALTER TABLE "source_transcript" ADD CONSTRAINT "source_transcript_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "source"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "video_job" ADD CONSTRAINT "video_job_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

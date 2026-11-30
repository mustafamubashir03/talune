-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED', 'RATE_LIMITED');

-- AlterEnum
ALTER TYPE "SourceStatus" ADD VALUE 'QUEUED';
ALTER TYPE "SourceStatus" ADD VALUE 'RATE_LIMITED';

-- CreateTable
CREATE TABLE "embedding_job" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "totalChunks" INTEGER NOT NULL DEFAULT 0,
    "completedChunks" INTEGER NOT NULL DEFAULT 0,
    "failedChunks" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "retryAfter" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "embedding_job_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "embedding_job_sourceId_key" UNIQUE ("sourceId"),
    CONSTRAINT "embedding_job_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspace"("id") ON DELETE CASCADE,
    CONSTRAINT "embedding_job_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "source"("id") ON DELETE CASCADE
);

-- CreateIndex
CREATE INDEX "embedding_job_workspaceId_idx" ON "embedding_job"("workspaceId");
CREATE INDEX "embedding_job_sourceId_idx" ON "embedding_job"("sourceId");
CREATE INDEX "embedding_job_status_idx" ON "embedding_job"("status");

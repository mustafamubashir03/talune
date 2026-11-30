-- The source table needs the original link field used by the current schema.
ALTER TABLE "source" ADD COLUMN IF NOT EXISTS "originalUrl" TEXT;

-- Sources use createdAt as their only timestamp. Remove the leftover column so
-- inserts match the current schema.
ALTER TABLE "source" DROP COLUMN IF EXISTS "updatedAt";

-- Application-level object-storage budget ledger.
-- Not applied to any database in this change set.

CREATE TABLE "storage_account" (
    "id" TEXT NOT NULL,
    "totalBytes" BIGINT NOT NULL DEFAULT 0,
    "alertedThreshold" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "storage_account_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "storage_reservation" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "bytes" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "storage_reservation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "storage_reservation_key_key" ON "storage_reservation"("key");
CREATE INDEX "storage_reservation_status_expiresAt_idx" ON "storage_reservation"("status", "expiresAt");

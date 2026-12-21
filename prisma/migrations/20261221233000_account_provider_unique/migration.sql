-- Prevent duplicate provider identities at the database level.
-- Verified before applying: zero duplicate (providerId, accountId) pairs.

CREATE UNIQUE INDEX "account_providerId_accountId_key" ON "account"("providerId", "accountId");

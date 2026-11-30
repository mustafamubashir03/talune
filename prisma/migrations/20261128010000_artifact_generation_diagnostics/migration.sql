-- Store bounded, sanitized generation diagnostics for failed artifacts.
ALTER TABLE "artifact" ADD COLUMN "generationDiagnostics" JSONB;

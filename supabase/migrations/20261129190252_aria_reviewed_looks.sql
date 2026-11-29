BEGIN;
CREATE TABLE IF NOT EXISTS public."AriaRun" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES public."User"("id") ON DELETE CASCADE,
  "requestKey" TEXT NOT NULL,
  "inputHash" TEXT NOT NULL,
  "input" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "proposal" TEXT,
  "events" TEXT NOT NULL DEFAULT '[]',
  "lease" TEXT,
  "leaseUntil" TIMESTAMP(3),
  "outfitId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AriaRun_status_check" CHECK ("status" IN ('queued','running','deferred','awaiting_approval','needs_investigation','saved','cancelled'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "AriaRun_userId_requestKey_key" ON public."AriaRun"("userId","requestKey");
CREATE INDEX IF NOT EXISTS "AriaRun_userId_createdAt_idx" ON public."AriaRun"("userId","createdAt");
ALTER TABLE public."AriaRun" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."AriaRun" FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public."AriaRun" IS 'Backend-only ARIA runs. Firebase ownership is enforced by the API; no direct Data API access.';
COMMIT;

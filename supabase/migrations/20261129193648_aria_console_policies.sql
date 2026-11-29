BEGIN;
CREATE TABLE IF NOT EXISTS public."AriaPolicy" (
  "userId" TEXT PRIMARY KEY REFERENCES public."User"("id") ON DELETE CASCADE,
  "paused" BOOLEAN NOT NULL DEFAULT false,
  "cloudAllowed" BOOLEAN NOT NULL DEFAULT true,
  "minConfidence" DOUBLE PRECISION NOT NULL DEFAULT 0.8 CHECK ("minConfidence" >= 0.8 AND "minConfidence" <= 1),
  "events" TEXT NOT NULL DEFAULT '[]',
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE public."AriaPolicy" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."AriaPolicy" FROM PUBLIC,anon,authenticated;
COMMIT;

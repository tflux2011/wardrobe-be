-- Backend-only passive observations retain the existing ownership/RLS boundary.
-- A shadow record cannot acquire an actionable state, proposal or outfit receipt.
ALTER TABLE public."AriaRun"
 DROP CONSTRAINT "AriaRun_status_check",
 ADD CONSTRAINT "AriaRun_status_check" CHECK ("status" IN ('queued','running','deferred','awaiting_approval','needs_investigation','saved','cancelled','shadow_observed')),
 ADD CONSTRAINT "AriaRun_shadow_no_action" CHECK ("requestKey" NOT LIKE 'shadow:%' OR ("status"='shadow_observed' AND "proposal" IS NULL AND "outfitId" IS NULL));

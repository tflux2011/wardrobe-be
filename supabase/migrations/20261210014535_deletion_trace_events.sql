BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE SCHEMA IF NOT EXISTS clad_private;
REVOKE ALL ON SCHEMA clad_private FROM PUBLIC, anon, authenticated;
CREATE TABLE clad_private.deletion_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 request_id text,
 phase text NOT NULL,
 entity text NOT NULL,
 entity_id text,
 owner_id text,
 actor_id text,
 db_role text NOT NULL DEFAULT current_user,
 application_name text DEFAULT current_setting('application_name', true),
 transaction_id bigint NOT NULL DEFAULT txid_current(),
 details jsonb NOT NULL DEFAULT '{}'::jsonb
);
ALTER TABLE clad_private.deletion_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE clad_private.deletion_events FROM PUBLIC, anon, authenticated;
CREATE INDEX deletion_events_request_idx ON clad_private.deletion_events(request_id, occurred_at);
CREATE INDEX deletion_events_owner_idx ON clad_private.deletion_events(owner_id, occurred_at);
CREATE INDEX deletion_events_time_idx ON clad_private.deletion_events(occurred_at);
CREATE FUNCTION clad_private.trace_row_deletion() RETURNS trigger
 LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE owner text;
BEGIN
 IF TG_TABLE_NAME = 'User' THEN owner := OLD.id; ELSE owner := OLD."userId"; END IF;
 INSERT INTO clad_private.deletion_events(request_id,phase,entity,entity_id,owner_id,actor_id,details)
 VALUES(nullif(current_setting('clad.request_id',true),''),lower(TG_WHEN),TG_TABLE_NAME,OLD.id,owner,
 nullif(current_setting('clad.actor_uid',true),''),jsonb_build_object('source','database_row_trigger','triggerDepth',pg_trigger_depth()));
 RETURN OLD;
END $$;
CREATE FUNCTION clad_private.trace_truncate() RETURNS trigger
 LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
 INSERT INTO clad_private.deletion_events(request_id,phase,entity,actor_id,details)
 VALUES(nullif(current_setting('clad.request_id',true),''),'truncate_' || lower(TG_WHEN),TG_TABLE_NAME,
 nullif(current_setting('clad.actor_uid',true),''),jsonb_build_object('source','database_truncate_trigger'));
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION clad_private.trace_row_deletion() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION clad_private.trace_truncate() FROM PUBLIC, anon, authenticated;
DO $$ DECLARE entity text; BEGIN
 FOREACH entity IN ARRAY ARRAY['Trip','ClothingItem','User'] LOOP
 EXECUTE format('CREATE TRIGGER clad_trace_delete_before BEFORE DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION clad_private.trace_row_deletion()',entity);
 EXECUTE format('CREATE TRIGGER clad_trace_delete_after AFTER DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION clad_private.trace_row_deletion()',entity);
 EXECUTE format('CREATE TRIGGER clad_trace_truncate_before BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION clad_private.trace_truncate()',entity);
 EXECUTE format('CREATE TRIGGER clad_trace_truncate_after AFTER TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION clad_private.trace_truncate()',entity);
 END LOOP;
END $$;
COMMIT;

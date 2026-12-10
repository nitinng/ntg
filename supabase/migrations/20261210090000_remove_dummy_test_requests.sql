-- =============================================================================
-- Data fix: remove dummy travel requests created during testing
-- =============================================================================
-- Source: "Travel report 10th Dec - Dummy entries" sheet shared by the PnC
-- team. 36 tickets, matched on submission_id (the TRV-... number shown in the
-- app and in the travel report export).
--
-- What gets removed:
--   travel_requests rows for the 36 tickets, and through ON DELETE CASCADE
--   their ticket_status_history, ticket_violations, email_queue,
--   email_reminder_log, ticket_comments, cancellation_records and
--   refund_entries rows. Queued or reminder mail for these tickets stops.
--   No trigger fires on DELETE of travel_requests.
--
-- Not removed: invoice / screenshot files in Storage, and advances linked
-- through travel_requests.advance_id (the advance rows themselves stay).
--
-- Safety:
--   1. Every ticket and its child rows are copied, as JSONB, into
--      public.travel_requests_dummy_backup_20261210 before the delete.
--      RLS is on with no policies, so the API cannot read the backup;
--      the SQL editor (postgres role) can.
--   2. Only exact submission_id matches are deleted.
--   3. The whole file runs in one transaction: any error rolls it all back.
--   4. Safe to run twice: the second run finds nothing to back up or delete.
-- =============================================================================

BEGIN;

-- 1. The list from the sheet ---------------------------------------------------
CREATE TEMP TABLE dummy_ticket_ids (submission_id TEXT PRIMARY KEY) ON COMMIT DROP;

INSERT INTO dummy_ticket_ids (submission_id) VALUES
    ('TRV-R-261121-002'),
    ('TRV-O-261121-002'),
    ('TRV-R-261121-001'),
    ('TRV-O-261121-001'),
    ('TRV-R-261120-001'),
    ('TRV-R-261119-001'),
    ('TRV-R-261104-001'),
    ('TRV-O-261103-001'),
    ('TRV-O-261030-001'),
    ('TRV-O-261028-001'),
    ('TRV-O-261027-002'),
    ('TRV-O-261026-001'),
    ('TRV-O-261023-001'),
    ('TRV-O-261022-002'),
    ('TRV-O-261022-001'),
    ('TRV-O-261021-001'),
    ('TRV-O-261020-005'),
    ('TRV-O-261020-004'),
    ('TRV-O-261020-003'),
    ('TRV-O-261020-002'),
    ('TRV-R-261020-001'),
    ('TRV-R-261017-002'),
    ('TRV-R-261017-001'),
    ('TRV-O-261017-011'),
    ('TRV-O-261017-010'),
    ('TRV-O-261017-009'),
    ('TRV-O-261017-008'),
    ('TRV-O-261017-007'),
    ('TRV-O-261017-006'),
    ('TRV-O-261017-005'),
    ('TRV-O-261017-004'),
    ('TRV-O-261017-003'),
    ('TRV-O-261017-002'),
    ('TRV-O-261017-001'),
    ('TRV-O-261016-001'),
    ('TRV-O-261015-001');

-- 2. Backup table ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.travel_requests_dummy_backup_20261210 (
  backup_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  backed_up_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  request_id           UUID NOT NULL,
  submission_id        TEXT,
  requester_name       TEXT,
  pnc_status           TEXT,
  request_data         JSONB NOT NULL,
  status_history       JSONB NOT NULL DEFAULT '[]'::jsonb,
  violations           JSONB NOT NULL DEFAULT '[]'::jsonb,
  email_queue          JSONB NOT NULL DEFAULT '[]'::jsonb,
  reminder_log         JSONB NOT NULL DEFAULT '[]'::jsonb,
  comments             JSONB NOT NULL DEFAULT '[]'::jsonb,
  cancellation_records JSONB NOT NULL DEFAULT '[]'::jsonb,
  refund_entries       JSONB NOT NULL DEFAULT '[]'::jsonb
);

ALTER TABLE public.travel_requests_dummy_backup_20261210 ENABLE ROW LEVEL SECURITY;

-- 3. Back up the tickets and everything that cascades from them -----------------
INSERT INTO public.travel_requests_dummy_backup_20261210 (
  request_id, submission_id, requester_name, pnc_status, request_data,
  status_history, violations, email_queue, reminder_log, comments,
  cancellation_records, refund_entries
)
SELECT
  tr.id,
  tr.submission_id,
  tr.requester_name,
  tr.pnc_status,
  to_jsonb(tr),
  COALESCE((SELECT jsonb_agg(to_jsonb(h)) FROM public.ticket_status_history h WHERE h.ticket_id = tr.id), '[]'::jsonb),
  COALESCE((SELECT jsonb_agg(to_jsonb(v)) FROM public.ticket_violations    v WHERE v.ticket_id = tr.id), '[]'::jsonb),
  COALESCE((SELECT jsonb_agg(to_jsonb(q)) FROM public.email_queue          q WHERE q.ticket_id = tr.id), '[]'::jsonb),
  COALESCE((SELECT jsonb_agg(to_jsonb(r)) FROM public.email_reminder_log   r WHERE r.ticket_id = tr.id), '[]'::jsonb),
  COALESCE((SELECT jsonb_agg(to_jsonb(c)) FROM public.ticket_comments      c WHERE c.ticket_id = tr.id), '[]'::jsonb),
  COALESCE((SELECT jsonb_agg(to_jsonb(cr)) FROM public.cancellation_records cr WHERE cr.travel_request_id = tr.id), '[]'::jsonb),
  COALESCE((SELECT jsonb_agg(to_jsonb(re))
              FROM public.refund_entries re
              JOIN public.cancellation_records cr ON cr.id = re.cancellation_record_id
             WHERE cr.travel_request_id = tr.id), '[]'::jsonb)
FROM public.travel_requests tr
JOIN dummy_ticket_ids d ON d.submission_id = tr.submission_id;

-- 4. Delete ----------------------------------------------------------------------
DO $$
DECLARE
  v_listed  INTEGER;
  v_deleted INTEGER;
  v_missing TEXT;
BEGIN
  SELECT count(*) INTO v_listed FROM dummy_ticket_ids;

  SELECT string_agg(d.submission_id, ', ' ORDER BY d.submission_id) INTO v_missing
    FROM dummy_ticket_ids d
   WHERE NOT EXISTS (SELECT 1 FROM public.travel_requests tr WHERE tr.submission_id = d.submission_id);

  DELETE FROM public.travel_requests tr
   USING dummy_ticket_ids d
   WHERE tr.submission_id = d.submission_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RAISE NOTICE 'Dummy cleanup: % listed, % deleted.', v_listed, v_deleted;
  IF v_missing IS NOT NULL THEN
    RAISE NOTICE 'Not found (already gone or never existed): %', v_missing;
  END IF;
END $$;

COMMIT;

-- -----------------------------------------------------------------------------
-- To restore one ticket later (example), run in the SQL editor. User triggers
-- are paused so the insert keeps its original TRV number and does not send a
-- "new request" notification:
--   ALTER TABLE public.travel_requests DISABLE TRIGGER USER;
--   INSERT INTO public.travel_requests
--   SELECT (jsonb_populate_record(NULL::public.travel_requests, request_data)).*
--     FROM public.travel_requests_dummy_backup_20261210
--    WHERE submission_id = 'TRV-O-261017-001';
--   ALTER TABLE public.travel_requests ENABLE TRIGGER USER;
-- then the child tables the same way, e.g. for comments:
--   INSERT INTO public.ticket_comments
--   SELECT (jsonb_populate_record(NULL::public.ticket_comments, c)).*
--     FROM public.travel_requests_dummy_backup_20261210 b,
--          jsonb_array_elements(b.comments) c
--    WHERE b.submission_id = 'TRV-O-261017-001';
--
-- Once nobody needs the backup:
--   DROP TABLE public.travel_requests_dummy_backup_20261210;
-- -----------------------------------------------------------------------------

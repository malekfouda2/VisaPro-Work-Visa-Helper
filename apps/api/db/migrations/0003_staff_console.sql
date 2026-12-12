-- Phase 6: staff identity (OIDC SSO), RBAC, attorney inbox, rules studio, source monitor, analytics, resume links.

-- =====================================================================================================
-- 0. Owner access under FORCE ROW LEVEL SECURITY.
--    FORCE RLS applies policies to the table owner too. SECURITY DEFINER functions run as the owner, so
--    without an owner policy they see no rows unless the owner is a superuser (it is not on managed
--    Postgres). This policy is scoped TO the migrating role only; the runtime role never matches it.
-- =====================================================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['anonymous_sessions', 'consents', 'applicant_profiles', 'evaluations', 'documents',
                           'attorney_handoffs', 'orgs', 'audit_log', 'ai_calls'] LOOP
    EXECUTE format('CREATE POLICY owner_all ON %I TO %I USING (true) WITH CHECK (true)', t, current_user);
  END LOOP;
END
$$;

-- =====================================================================================================
-- 1. Request context: staff id and role set (comma-separated, set per transaction by the API).
-- =====================================================================================================
CREATE FUNCTION app_staff_id() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.staff_id', true), '')::uuid $$;

CREATE FUNCTION app_has_role(r text) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT r = ANY (string_to_array(coalesce(current_setting('app.roles', true), ''), ',')) $$;

ALTER TABLE audit_log DROP CONSTRAINT audit_log_actor_type_check;
ALTER TABLE audit_log ADD CONSTRAINT audit_log_actor_type_check
  CHECK (actor_type IN ('applicant', 'attorney', 'admin', 'system', 'staff'));

-- =====================================================================================================
-- 2. Staff identity. Staff are provisioned by an admin (or the bootstrap script); SSO only links to an
--    existing, enabled account. Attorneys and case managers always belong to one firm (org).
-- =====================================================================================================
CREATE TABLE staff_users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          text NOT NULL UNIQUE CHECK (email = lower(email) AND email ~ '^[^@\s]+@[^@\s]+$' AND length(email) <= 254),
  display_name   text NOT NULL DEFAULT '' CHECK (length(display_name) <= 120),
  roles          text[] NOT NULL CHECK (
                   cardinality(roles) >= 1
                   AND roles <@ ARRAY['attorney', 'case_manager', 'rule_editor', 'rule_approver', 'admin']::text[]),
  org_id         uuid REFERENCES orgs(id),
  oidc_issuer    text,
  oidc_subject   text,
  disabled_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_login_at  timestamptz,
  UNIQUE (oidc_issuer, oidc_subject),
  CHECK (org_id IS NOT NULL OR NOT (roles && ARRAY['attorney', 'case_manager']::text[]))
);

CREATE TABLE staff_sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash    bytea NOT NULL UNIQUE CHECK (length(token_hash) = 32),
  staff_id      uuid NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  amr           text[] NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL
);
CREATE INDEX staff_sessions_expires_idx ON staff_sessions (expires_at);

-- Pending OIDC logins (state → nonce + PKCE verifier). Single use, 10 minutes.
CREATE TABLE oidc_login_states (
  state_hash     bytea PRIMARY KEY CHECK (length(state_hash) = 32),
  nonce          text NOT NULL,
  code_verifier  text NOT NULL,
  return_to      text NOT NULL DEFAULT '/admin' CHECK (return_to ~ '^/admin(/[A-Za-z0-9/_?=&-]*)?$'),
  expires_at     timestamptz NOT NULL DEFAULT now() + interval '10 minutes'
);

ALTER TABLE staff_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_users FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON staff_users TO CURRENT_USER USING (true) WITH CHECK (true);
CREATE POLICY staff_self_read ON staff_users FOR SELECT USING (id = app_staff_id());
CREATE POLICY admin_read ON staff_users FOR SELECT USING (app_has_role('admin'));
CREATE POLICY admin_insert ON staff_users FOR INSERT WITH CHECK (app_has_role('admin'));
CREATE POLICY admin_update ON staff_users FOR UPDATE USING (app_has_role('admin')) WITH CHECK (app_has_role('admin'));

ALTER TABLE staff_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON staff_sessions TO CURRENT_USER USING (true) WITH CHECK (true);
-- The runtime role reaches staff sessions only through the functions below.

ALTER TABLE oidc_login_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE oidc_login_states FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON oidc_login_states TO CURRENT_USER USING (true) WITH CHECK (true);

CREATE POLICY admin_insert ON orgs FOR INSERT WITH CHECK (app_has_role('admin'));
CREATE POLICY admin_update ON orgs FOR UPDATE USING (app_has_role('admin')) WITH CHECK (app_has_role('admin'));

CREATE FUNCTION oidc_state_create(p_state_hash bytea, p_nonce text, p_verifier text, p_return_to text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS
$$ INSERT INTO oidc_login_states (state_hash, nonce, code_verifier, return_to)
   VALUES (p_state_hash, p_nonce, p_verifier, p_return_to) $$;

CREATE FUNCTION oidc_state_consume(p_state_hash bytea)
RETURNS TABLE (nonce text, code_verifier text, return_to text)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS
$$ DELETE FROM oidc_login_states s WHERE s.state_hash = p_state_hash AND s.expires_at > now()
   RETURNING s.nonce, s.code_verifier, s.return_to $$;

-- Links the SSO identity to a provisioned, enabled account and opens a session.
-- Matching by email happens only on first login (account not yet linked) and only for a verified email.
CREATE FUNCTION staff_login(p_issuer text, p_subject text, p_email text, p_email_verified boolean,
                            p_token_hash bytea, p_ttl interval, p_amr text[])
RETURNS TABLE (staff_id uuid, roles text[], org_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS
$$
#variable_conflict use_column
DECLARE u staff_users;
BEGIN
  SELECT * INTO u FROM staff_users s WHERE s.oidc_issuer = p_issuer AND s.oidc_subject = p_subject;
  IF NOT FOUND AND p_email_verified THEN
    SELECT * INTO u FROM staff_users s
     WHERE s.email = lower(p_email) AND s.oidc_subject IS NULL
     FOR UPDATE;
    IF FOUND THEN
      UPDATE staff_users SET oidc_issuer = p_issuer, oidc_subject = p_subject WHERE id = u.id;
    END IF;
  END IF;
  IF u.id IS NULL OR u.disabled_at IS NOT NULL THEN
    INSERT INTO audit_log (actor_type, action, metadata)
    VALUES ('system', 'staff.login_denied', jsonb_build_object('linked', u.id IS NOT NULL));
    RETURN;
  END IF;
  UPDATE staff_users SET last_login_at = now() WHERE id = u.id;
  INSERT INTO staff_sessions (token_hash, staff_id, amr, expires_at) VALUES (p_token_hash, u.id, p_amr, now() + p_ttl);
  INSERT INTO audit_log (actor_type, actor_id, action, entity, entity_id)
  VALUES ('staff', u.id::text, 'staff.login', 'staff', u.id::text);
  RETURN QUERY SELECT u.id, u.roles, u.org_id;
END
$$;

-- Absolute expiry plus idle timeout; disabled accounts lose their sessions immediately.
CREATE FUNCTION resolve_staff_session(p_token_hash bytea, p_idle interval)
RETURNS TABLE (session_id uuid, staff_id uuid, email text, display_name text, roles text[], org_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS
$$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH touched AS (
    UPDATE staff_sessions ss SET last_seen_at = now()
      FROM staff_users u
     WHERE ss.token_hash = p_token_hash AND u.id = ss.staff_id AND u.disabled_at IS NULL
       AND ss.expires_at > now() AND ss.last_seen_at > now() - p_idle
    RETURNING ss.id AS sid, u.id AS uid, u.email AS em, u.display_name AS dn, u.roles AS rl, u.org_id AS org
  )
  SELECT sid, uid, em, dn, rl, org FROM touched;
END
$$;

CREATE FUNCTION end_staff_session(p_token_hash bytea)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS
$$ DELETE FROM staff_sessions WHERE token_hash = p_token_hash $$;

-- Disabling a user (or changing roles) ends their sessions so the change applies at once.
CREATE FUNCTION staff_users_revoke_sessions() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS
$$
BEGIN
  IF NEW.disabled_at IS DISTINCT FROM OLD.disabled_at OR NEW.roles IS DISTINCT FROM OLD.roles
     OR NEW.org_id IS DISTINCT FROM OLD.org_id THEN
    DELETE FROM staff_sessions WHERE staff_id = NEW.id;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER staff_users_revoke AFTER UPDATE ON staff_users FOR EACH ROW EXECUTE FUNCTION staff_users_revoke_sessions();

-- =====================================================================================================
-- 3. Attorney inbox. Attorneys and case managers see and update only their own firm's handoffs; admins see
--    routing metadata and assign handoffs to firms (the API never decrypts a snapshot for an admin).
-- =====================================================================================================
DROP POLICY attorney_org_read ON attorney_handoffs;
ALTER TABLE attorney_handoffs
  ADD COLUMN updated_at    timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN brief_enc     bytea,
  ADD COLUMN brief_source  text CHECK (brief_source IN ('ai', 'template'));

CREATE POLICY firm_read ON attorney_handoffs FOR SELECT
  USING ((app_has_role('attorney') OR app_has_role('case_manager')) AND org_id IS NOT NULL AND org_id = app_org_id());
CREATE POLICY firm_update ON attorney_handoffs FOR UPDATE
  USING ((app_has_role('attorney') OR app_has_role('case_manager')) AND org_id = app_org_id())
  WITH CHECK ((app_has_role('attorney') OR app_has_role('case_manager')) AND org_id = app_org_id());
CREATE POLICY admin_read ON attorney_handoffs FOR SELECT USING (app_has_role('admin'));
CREATE POLICY admin_assign ON attorney_handoffs FOR UPDATE USING (app_has_role('admin')) WITH CHECK (app_has_role('admin'));

-- Snapshots are immutable once shared; only routing, status and the cached brief change.
CREATE FUNCTION attorney_handoffs_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.snapshot_enc IS DISTINCT FROM OLD.snapshot_enc OR NEW.dek_wrapped IS DISTINCT FROM OLD.dek_wrapped
     OR NEW.session_id IS DISTINCT FROM OLD.session_id OR NEW.consent_id IS DISTINCT FROM OLD.consent_id THEN
    RAISE EXCEPTION 'handoff snapshot is immutable';
  END IF;
  IF NEW.org_id IS DISTINCT FROM OLD.org_id AND NOT app_has_role('admin') THEN
    RAISE EXCEPTION 'only an admin can route a handoff';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER attorney_handoffs_guard BEFORE UPDATE ON attorney_handoffs FOR EACH ROW EXECUTE FUNCTION attorney_handoffs_guard();

CREATE TABLE handoff_notes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  handoff_id  uuid NOT NULL REFERENCES attorney_handoffs(id) ON DELETE CASCADE,
  author_id   uuid NOT NULL REFERENCES staff_users(id),
  body_enc    bytea NOT NULL,          -- encrypted with the handoff's data key
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX handoff_notes_handoff_idx ON handoff_notes (handoff_id, created_at);
ALTER TABLE handoff_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE handoff_notes FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON handoff_notes TO CURRENT_USER USING (true) WITH CHECK (true);
-- The EXISTS runs under attorney_handoffs' own policies, so notes follow handoff visibility.
CREATE POLICY firm_read ON handoff_notes FOR SELECT
  USING ((app_has_role('attorney') OR app_has_role('case_manager'))
         AND EXISTS (SELECT 1 FROM attorney_handoffs h WHERE h.id = handoff_id AND h.org_id = app_org_id()));
CREATE POLICY firm_insert ON handoff_notes FOR INSERT
  WITH CHECK ((app_has_role('attorney') OR app_has_role('case_manager')) AND author_id = app_staff_id()
              AND EXISTS (SELECT 1 FROM attorney_handoffs h WHERE h.id = handoff_id AND h.org_id = app_org_id()));

-- =====================================================================================================
-- 4. Rules studio: versioned rulesets with a two-person publish rule enforced here, not only in the API.
--    draft → in_review → approved → published → superseded;  in_review → draft (withdrawn) | rejected
-- =====================================================================================================
CREATE TABLE ruleset_versions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version        text NOT NULL UNIQUE CHECK (version ~ '^\d+\.\d+\.\d+$'),
  based_on       uuid REFERENCES ruleset_versions(id),
  status         text NOT NULL DEFAULT 'draft'
                 CHECK (status IN ('draft', 'in_review', 'approved', 'published', 'superseded', 'rejected')),
  content        jsonb NOT NULL,
  content_hash   text NOT NULL,
  validation     jsonb NOT NULL DEFAULT '[]'::jsonb,
  suite          jsonb,
  suite_passed   boolean NOT NULL DEFAULT false,
  change_note    text NOT NULL DEFAULT '' CHECK (length(change_note) <= 2000),
  created_by     uuid REFERENCES staff_users(id),   -- NULL only for the system seed of the shipped ruleset
  submitted_at   timestamptz,
  reviewed_by    uuid REFERENCES staff_users(id),
  reviewed_at    timestamptz,
  review_note    text CHECK (length(review_note) <= 2000),
  published_by   uuid REFERENCES staff_users(id),
  published_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (reviewed_by IS NULL OR reviewed_by IS DISTINCT FROM created_by),
  CHECK (status NOT IN ('approved', 'published', 'superseded') OR created_by IS NULL OR (reviewed_by IS NOT NULL AND suite_passed))
);
CREATE UNIQUE INDEX ruleset_one_published ON ruleset_versions ((true)) WHERE status = 'published';

CREATE FUNCTION ruleset_versions_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE me uuid := app_staff_id();
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.created_by IS NOT NULL AND (NEW.status <> 'draft' OR NEW.created_by IS DISTINCT FROM me) THEN
      RAISE EXCEPTION 'new versions start as a draft owned by their author';
    END IF;
    RETURN NEW;
  END IF;

  -- Outside a draft, the only allowed change is a status transition (plus the fields it sets).
  IF OLD.status <> 'draft' AND (NEW.status = OLD.status
       OR NEW.content IS DISTINCT FROM OLD.content OR NEW.version IS DISTINCT FROM OLD.version
       OR NEW.content_hash IS DISTINCT FROM OLD.content_hash OR NEW.suite_passed IS DISTINCT FROM OLD.suite_passed
       OR NEW.validation IS DISTINCT FROM OLD.validation OR NEW.suite IS DISTINCT FROM OLD.suite) THEN
    RAISE EXCEPTION 'only drafts can be edited';
  END IF;
  IF OLD.status = 'draft' AND NEW.status = 'draft' AND OLD.created_by IS DISTINCT FROM me THEN
    RAISE EXCEPTION 'only the author can edit a draft';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    CASE OLD.status || '>' || NEW.status
      WHEN 'draft>in_review' THEN
        IF OLD.created_by IS DISTINCT FROM me THEN RAISE EXCEPTION 'only the author can submit'; END IF;
        IF NOT NEW.suite_passed THEN RAISE EXCEPTION 'the test suite must pass before review'; END IF;
        NEW.submitted_at := now();
      WHEN 'in_review>draft' THEN
        IF OLD.created_by IS DISTINCT FROM me THEN RAISE EXCEPTION 'only the author can withdraw'; END IF;
        NEW.submitted_at := NULL;
      WHEN 'in_review>approved', 'in_review>rejected' THEN
        IF NOT app_has_role('rule_approver') THEN RAISE EXCEPTION 'rule_approver role required'; END IF;
        IF me IS NULL OR me = OLD.created_by THEN RAISE EXCEPTION 'a second person must review'; END IF;
        NEW.reviewed_by := me;
        NEW.reviewed_at := now();
      WHEN 'approved>published' THEN
        IF NOT (app_has_role('rule_approver') OR app_has_role('admin')) THEN RAISE EXCEPTION 'approver or admin required'; END IF;
        NEW.published_by := me;
        NEW.published_at := now();
      WHEN 'published>superseded' THEN
        IF NOT (app_has_role('rule_approver') OR app_has_role('admin')) THEN RAISE EXCEPTION 'approver or admin required'; END IF;
      ELSE
        RAISE EXCEPTION 'invalid status change % → %', OLD.status, NEW.status;
    END CASE;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER ruleset_versions_guard BEFORE INSERT OR UPDATE ON ruleset_versions
  FOR EACH ROW EXECUTE FUNCTION ruleset_versions_guard();
CREATE FUNCTION ruleset_versions_no_delete() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN IF OLD.status <> 'draft' THEN RAISE EXCEPTION 'only drafts can be deleted'; END IF; RETURN OLD; END $$;
CREATE TRIGGER ruleset_versions_no_delete BEFORE DELETE ON ruleset_versions
  FOR EACH ROW EXECUTE FUNCTION ruleset_versions_no_delete();

ALTER TABLE ruleset_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ruleset_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON ruleset_versions TO CURRENT_USER USING (true) WITH CHECK (true);
-- The rules are public law; the published (and past) versions are readable by every request context.
CREATE POLICY public_read ON ruleset_versions FOR SELECT USING (status IN ('published', 'superseded'));
CREATE POLICY studio_read ON ruleset_versions FOR SELECT
  USING (app_has_role('rule_editor') OR app_has_role('rule_approver') OR app_has_role('admin'));
CREATE POLICY editor_insert ON ruleset_versions FOR INSERT WITH CHECK (app_has_role('rule_editor'));
CREATE POLICY studio_update ON ruleset_versions FOR UPDATE
  USING (app_has_role('rule_editor') OR app_has_role('rule_approver') OR app_has_role('admin'))
  WITH CHECK (app_has_role('rule_editor') OR app_has_role('rule_approver') OR app_has_role('admin'));
CREATE POLICY editor_delete_draft ON ruleset_versions FOR DELETE USING (app_has_role('rule_editor') AND created_by = app_staff_id());

-- Publishing atomically supersedes the previous version.
CREATE FUNCTION publish_ruleset(p_id uuid) RETURNS void LANGUAGE plpgsql AS
$$
BEGIN
  UPDATE ruleset_versions SET status = 'superseded' WHERE status = 'published' AND id <> p_id;
  UPDATE ruleset_versions SET status = 'published' WHERE id = p_id AND status = 'approved';
  IF NOT FOUND THEN RAISE EXCEPTION 'version is not approved'; END IF;
END
$$;

-- =====================================================================================================
-- 5. Source monitor: snapshots of official pages (public content) and review tasks for humans.
-- =====================================================================================================
CREATE TABLE source_snapshots (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  url           text NOT NULL,
  fetched_at    timestamptz NOT NULL DEFAULT now(),
  http_status   integer,
  outcome       text NOT NULL CHECK (outcome IN ('ok', 'http_error', 'network_error', 'robots_disallowed', 'too_large', 'unsupported_type')),
  content_hash  text,
  content_text  text CHECK (length(content_text) <= 400000)
);
CREATE INDEX source_snapshots_url_idx ON source_snapshots (url, fetched_at DESC);

CREATE TABLE review_tasks (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind             text NOT NULL CHECK (kind IN ('source_changed', 'source_unreachable', 'dataset_stale')),
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  subject          text NOT NULL,                      -- URL or dataset id
  affected         jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{classificationId, criterionId}] that cite the source
  summary          text NOT NULL DEFAULT '',
  summary_source   text NOT NULL DEFAULT 'template' CHECK (summary_source IN ('ai', 'template')),
  details          jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  resolved_by      uuid REFERENCES staff_users(id),
  resolved_at      timestamptz,
  resolution_note  text CHECK (length(resolution_note) <= 2000)
);
CREATE UNIQUE INDEX review_tasks_one_open ON review_tasks (kind, subject) WHERE status = 'open';

ALTER TABLE source_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_snapshots FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON source_snapshots TO CURRENT_USER USING (true) WITH CHECK (true);
CREATE POLICY studio_read ON source_snapshots FOR SELECT
  USING (app_has_role('rule_editor') OR app_has_role('rule_approver') OR app_has_role('admin') OR app_has_role('system'));
CREATE POLICY system_insert ON source_snapshots FOR INSERT WITH CHECK (app_has_role('system'));

ALTER TABLE review_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_tasks FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON review_tasks TO CURRENT_USER USING (true) WITH CHECK (true);
CREATE POLICY studio_read ON review_tasks FOR SELECT
  USING (app_has_role('rule_editor') OR app_has_role('rule_approver') OR app_has_role('admin') OR app_has_role('system'));
CREATE POLICY system_insert ON review_tasks FOR INSERT WITH CHECK (app_has_role('system'));
CREATE POLICY studio_resolve ON review_tasks FOR UPDATE
  USING (app_has_role('rule_editor') OR app_has_role('rule_approver') OR app_has_role('admin'))
  WITH CHECK (resolved_by = app_staff_id());

-- =====================================================================================================
-- 6. Save & resume by email link. The email address is never stored: only a hash of the one-time token.
-- =====================================================================================================
CREATE TABLE resume_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id  uuid NOT NULL REFERENCES anonymous_sessions(id) ON DELETE CASCADE,
  token_hash  bytea NOT NULL UNIQUE CHECK (length(token_hash) = 32),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
CREATE INDEX resume_tokens_session_idx ON resume_tokens (session_id, created_at DESC);
ALTER TABLE resume_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE resume_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON resume_tokens TO CURRENT_USER USING (true) WITH CHECK (true);
CREATE POLICY own_rows ON resume_tokens USING (session_id = app_session_id()) WITH CHECK (session_id = app_session_id());

-- Consumes a link once and moves the session to the new browser (new cookie token; the old one stops working).
CREATE FUNCTION consume_resume_token(p_token_hash bytea, p_new_session_token_hash bytea, p_ttl interval)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS
$$
DECLARE sid uuid;
BEGIN
  UPDATE resume_tokens SET used_at = now()
   WHERE token_hash = p_token_hash AND used_at IS NULL AND expires_at > now()
  RETURNING session_id INTO sid;
  IF sid IS NULL THEN RETURN NULL; END IF;
  UPDATE anonymous_sessions SET token_hash = p_new_session_token_hash, last_seen_at = now(), expires_at = now() + p_ttl
   WHERE id = sid AND expires_at > now();
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Any other outstanding links for this session die with the old browser.
  UPDATE resume_tokens SET used_at = now() WHERE session_id = sid AND used_at IS NULL;
  INSERT INTO audit_log (actor_type, actor_id, action, entity, entity_id)
  VALUES ('applicant', sid::text, 'session.resume', 'session', sid::text);
  RETURN sid;
END
$$;

-- =====================================================================================================
-- 7. Housekeeping, analytics and audit reading (definer functions with their own role checks).
-- =====================================================================================================
CREATE FUNCTION purge_expired_auth() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS
$$
DECLARE a integer; b integer; c integer;
BEGIN
  DELETE FROM staff_sessions WHERE expires_at <= now(); GET DIAGNOSTICS a = ROW_COUNT;
  DELETE FROM oidc_login_states WHERE expires_at <= now(); GET DIAGNOSTICS b = ROW_COUNT;
  DELETE FROM resume_tokens WHERE expires_at <= now() - interval '1 day'; GET DIAGNOSTICS c = ROW_COUNT;
  RETURN a + b + c;
END
$$;

-- Aggregates only. Any count below 5 is suppressed (returned as null) so small groups can't be singled out.
CREATE FUNCTION analytics_summary(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
$$
DECLARE
  k constant integer := 5;
  result jsonb;
BEGIN
  IF NOT app_has_role('admin') THEN RAISE EXCEPTION 'admin role required'; END IF;
  WITH s AS (
    SELECT id FROM anonymous_sessions WHERE created_at >= p_from AND created_at < p_to + 1
  ), funnel AS (
    SELECT
      (SELECT count(*) FROM s) AS sessions,
      (SELECT count(DISTINCT c.session_id) FROM consents c JOIN s ON s.id = c.session_id WHERE c.kind = 'data_processing' AND c.granted) AS consented,
      (SELECT count(DISTINCT p.session_id) FROM applicant_profiles p JOIN s ON s.id = p.session_id) AS answered,
      (SELECT count(DISTINCT e.session_id) FROM evaluations e JOIN s ON s.id = e.session_id) AS evaluated,
      (SELECT count(DISTINCT h.session_id) FROM attorney_handoffs h JOIN s ON s.id = h.session_id) AS handed_off
  ), latest AS (
    SELECT DISTINCT ON (e.session_id) e.status_summary
      FROM evaluations e WHERE e.created_at >= p_from AND e.created_at < p_to + 1
     ORDER BY e.session_id, e.created_at DESC
  ), statuses AS (
    SELECT kv.key AS classification, kv.value #>> '{}' AS status, count(*) AS n
      FROM latest, jsonb_each(latest.status_summary) kv GROUP BY 1, 2
  ), ai AS (
    SELECT task, count(*) AS calls,
           round(avg(latency_ms))::int AS avg_latency_ms,
           sum(coalesce(input_tokens, 0))::bigint AS input_tokens,
           sum(coalesce(output_tokens, 0))::bigint AS output_tokens,
           count(*) FILTER (WHERE outcome <> 'ok') AS failures
      FROM ai_calls WHERE created_at >= p_from AND created_at < p_to + 1 GROUP BY task
  )
  SELECT jsonb_build_object(
    'from', p_from, 'to', p_to, 'minimumCount', k,
    'funnel', (SELECT jsonb_build_object(
        'sessions', CASE WHEN sessions >= k THEN sessions END,
        'consented', CASE WHEN consented >= k THEN consented END,
        'answered', CASE WHEN answered >= k THEN answered END,
        'evaluated', CASE WHEN evaluated >= k THEN evaluated END,
        'handedOff', CASE WHEN handed_off >= k THEN handed_off END) FROM funnel),
    'statuses', coalesce((SELECT jsonb_agg(jsonb_build_object('classification', classification, 'status', status,
                          'count', CASE WHEN n >= k THEN n END) ORDER BY classification, status) FROM statuses), '[]'::jsonb),
    'ai', coalesce((SELECT jsonb_agg(jsonb_build_object('task', task, 'calls', CASE WHEN calls >= k THEN calls END,
                    'avgLatencyMs', CASE WHEN calls >= k THEN avg_latency_ms END,
                    'inputTokens', input_tokens, 'outputTokens', output_tokens,
                    'failures', CASE WHEN failures >= k THEN failures WHEN failures > 0 THEN NULL ELSE 0 END)
                    ORDER BY task) FROM ai), '[]'::jsonb),
    'openReviewTasks', (SELECT count(*) FROM review_tasks WHERE status = 'open'),
    'openHandoffs', (SELECT count(*) FROM attorney_handoffs WHERE status IN ('submitted', 'accepted'))
  ) INTO result;
  RETURN result;
END
$$;

CREATE FUNCTION audit_recent(p_limit integer, p_before bigint)
RETURNS TABLE (id bigint, at timestamptz, actor_type text, actor_id text, action text, entity text, entity_id text, metadata jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
$$
BEGIN
  IF NOT app_has_role('admin') THEN RAISE EXCEPTION 'admin role required'; END IF;
  RETURN QUERY SELECT a.id, a.at, a.actor_type, a.actor_id, a.action, a.entity, a.entity_id, a.metadata
    FROM audit_log a WHERE p_before IS NULL OR a.id < p_before
   ORDER BY a.id DESC LIMIT least(greatest(p_limit, 1), 200);
END
$$;

-- AI metering for staff/worker tasks (no applicant session).
ALTER TABLE ai_calls DROP CONSTRAINT ai_calls_task_check;
ALTER TABLE ai_calls ADD CONSTRAINT ai_calls_task_check CHECK (task IN (
  'intake_extraction', 'document_extraction', 'question_phrasing', 'result_explanation', 'evidence_mapping',
  'case_brief', 'source_change_summary'));
CREATE POLICY staff_insert ON ai_calls FOR INSERT
  WITH CHECK (session_id IS NULL AND (app_has_role('attorney') OR app_has_role('case_manager') OR app_has_role('system')));

-- =====================================================================================================
-- 8. Grants for the runtime role.
-- =====================================================================================================
REVOKE ALL ON FUNCTION oidc_state_create(bytea, text, text, text), oidc_state_consume(bytea),
  staff_login(text, text, text, boolean, bytea, interval, text[]), resolve_staff_session(bytea, interval),
  end_staff_session(bytea), consume_resume_token(bytea, bytea, interval), purge_expired_auth(),
  analytics_summary(date, date), audit_recent(integer, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_staff_id(), app_has_role(text), oidc_state_create(bytea, text, text, text),
  oidc_state_consume(bytea), staff_login(text, text, text, boolean, bytea, interval, text[]),
  resolve_staff_session(bytea, interval), end_staff_session(bytea), consume_resume_token(bytea, bytea, interval),
  purge_expired_auth(), analytics_summary(date, date), audit_recent(integer, bigint), publish_ruleset(uuid) TO visapath_app;
GRANT SELECT, INSERT, UPDATE ON staff_users TO visapath_app;
GRANT INSERT, UPDATE ON orgs TO visapath_app;
GRANT SELECT, INSERT ON handoff_notes TO visapath_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ruleset_versions TO visapath_app;
GRANT SELECT, INSERT ON source_snapshots TO visapath_app;
GRANT SELECT, INSERT, UPDATE ON review_tasks TO visapath_app;
GRANT SELECT, INSERT ON resume_tokens TO visapath_app;
GRANT USAGE ON SEQUENCE source_snapshots_id_seq TO visapath_app;

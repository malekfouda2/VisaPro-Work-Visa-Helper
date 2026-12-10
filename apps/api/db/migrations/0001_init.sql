-- VisaPath initial schema.
-- Run by the OWNER role (migrations only). The runtime role `visapath_app` is NOT the owner,
-- has no BYPASSRLS, and therefore sees only rows allowed by the policies below.
--
-- Sensitive applicant data is stored only as AES-256-GCM ciphertext (bytea, *_enc columns),
-- encrypted by the application with a per-session data key (envelope encryption).

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'visapath_app') THEN
    CREATE ROLE visapath_app NOLOGIN;  -- login + password provisioned by infra, never in migrations
  END IF;
END
$$;

-- ---------- request context helpers (set per transaction via set_config(..., true)) ----------
CREATE FUNCTION app_session_id() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.session_id', true), '')::uuid $$;

CREATE FUNCTION app_role() RETURNS text LANGUAGE sql STABLE AS
$$ SELECT coalesce(nullif(current_setting('app.role', true), ''), 'anonymous') $$;

CREATE FUNCTION app_org_id() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.org_id', true), '')::uuid $$;

-- ---------- tables ----------
CREATE TABLE orgs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE anonymous_sessions (
  id            uuid PRIMARY KEY,
  token_hash    bytea NOT NULL UNIQUE CHECK (length(token_hash) = 32),  -- SHA-256 of the cookie token; raw token never stored
  dek_wrapped   bytea NOT NULL,                                         -- per-session data key, wrapped by KMS/master key
  key_id        text NOT NULL,
  locale        text NOT NULL DEFAULT 'en' CHECK (locale ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL
);
CREATE INDEX anonymous_sessions_expires_idx ON anonymous_sessions (expires_at);

CREATE TABLE consents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id    uuid NOT NULL REFERENCES anonymous_sessions(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('data_processing', 'ai_processing', 'document_processing', 'attorney_share')),
  granted       boolean NOT NULL,
  text_version  text NOT NULL CHECK (length(text_version) BETWEEN 1 AND 40),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX consents_session_kind_idx ON consents (session_id, kind, created_at DESC);

CREATE TABLE applicant_profiles (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id   uuid NOT NULL REFERENCES anonymous_sessions(id) ON DELETE CASCADE,
  version      integer NOT NULL CHECK (version > 0),
  payload_enc  bytea NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, version)
);

CREATE TABLE evaluations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id       uuid NOT NULL REFERENCES anonymous_sessions(id) ON DELETE CASCADE,
  profile_version  integer NOT NULL,
  ruleset_version  text NOT NULL,
  ruleset_hash     text,
  evaluated_at     date NOT NULL,
  as_of_date       date NOT NULL,
  report_enc       bytea NOT NULL,
  status_summary   jsonb NOT NULL,   -- { classificationId: status } only — no personal data (analytics)
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX evaluations_session_idx ON evaluations (session_id, created_at DESC);

CREATE TABLE documents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id    uuid NOT NULL REFERENCES anonymous_sessions(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('cv', 'degree', 'offer_letter', 'pay_record', 'other')),
  storage_key   text NOT NULL UNIQUE,
  sha256        bytea CHECK (sha256 IS NULL OR length(sha256) = 32),
  size_bytes    integer CHECK (size_bytes BETWEEN 1 AND 20971520),
  mime_type     text NOT NULL CHECK (mime_type IN ('application/pdf', 'image/png', 'image/jpeg')),
  status        text NOT NULL DEFAULT 'pending_upload'
                CHECK (status IN ('pending_upload', 'pending_scan', 'clean', 'rejected', 'extracted', 'purged')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  purge_after   timestamptz NOT NULL
);

CREATE TABLE attorney_handoffs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id    uuid NOT NULL REFERENCES anonymous_sessions(id) ON DELETE CASCADE,
  org_id        uuid REFERENCES orgs(id),
  consent_id    uuid NOT NULL REFERENCES consents(id),
  status        text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'accepted', 'closed', 'withdrawn')),
  snapshot_enc  bytea NOT NULL,
  dek_wrapped   bytea NOT NULL,   -- handoff-specific data key: attorney access never needs the applicant session key
  key_id        text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  actor_type  text NOT NULL CHECK (actor_type IN ('applicant', 'attorney', 'admin', 'system')),
  actor_id    text,               -- pseudonymous id only (session/user uuid); never email or name
  action      text NOT NULL,
  entity      text,
  entity_id   text,
  metadata    jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- Append-only audit log: no UPDATE/DELETE for anyone, including the owner.
CREATE FUNCTION audit_log_immutable() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN RAISE EXCEPTION 'audit_log is append-only'; END $$;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();

-- ---------- row-level security ----------
ALTER TABLE anonymous_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE anonymous_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY own_session ON anonymous_sessions
  USING (id = app_session_id()) WITH CHECK (id = app_session_id());

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['consents', 'applicant_profiles', 'evaluations', 'documents'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY own_rows ON %I USING (session_id = app_session_id()) WITH CHECK (session_id = app_session_id())', t);
  END LOOP;
END
$$;

ALTER TABLE attorney_handoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE attorney_handoffs FORCE ROW LEVEL SECURITY;
CREATE POLICY applicant_own ON attorney_handoffs
  USING (session_id = app_session_id()) WITH CHECK (session_id = app_session_id());
-- Attorneys see only handoffs routed to their own firm (tenant isolation).
CREATE POLICY attorney_org_read ON attorney_handoffs FOR SELECT
  USING (app_role() = 'attorney' AND org_id IS NOT NULL AND org_id = app_org_id());

ALTER TABLE orgs ENABLE ROW LEVEL SECURITY;
ALTER TABLE orgs FORCE ROW LEVEL SECURITY;
CREATE POLICY orgs_readable ON orgs FOR SELECT USING (true);

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_insert_only ON audit_log FOR INSERT WITH CHECK (true);

-- ---------- privileged functions (SECURITY DEFINER, narrow, owner-run) ----------
-- Resolve a session from the hash of its cookie token (needed before the session id is known).
CREATE FUNCTION resolve_session(p_token_hash bytea)
RETURNS TABLE (id uuid, dek_wrapped bytea, key_id text, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
$$ SELECT s.id, s.dek_wrapped, s.key_id, s.expires_at
     FROM anonymous_sessions s
    WHERE s.token_hash = p_token_hash AND s.expires_at > now() $$;

-- Retention purge (KB §7.4): expired sessions cascade-delete all their data; returns rows removed.
CREATE FUNCTION purge_expired_sessions()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS
$$
DECLARE n integer;
BEGIN
  DELETE FROM anonymous_sessions WHERE expires_at <= now();
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO audit_log (actor_type, action, metadata) VALUES ('system', 'retention.purge', jsonb_build_object('sessions', n));
  RETURN n;
END
$$;

REVOKE ALL ON FUNCTION resolve_session(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION purge_expired_sessions() FROM PUBLIC;

-- ---------- grants for the runtime role ----------
GRANT USAGE ON SCHEMA public TO visapath_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON anonymous_sessions, consents, applicant_profiles, evaluations, documents TO visapath_app;
GRANT SELECT, INSERT, UPDATE ON attorney_handoffs TO visapath_app;
GRANT SELECT ON orgs TO visapath_app;
GRANT INSERT ON audit_log TO visapath_app;
GRANT EXECUTE ON FUNCTION resolve_session(bytea), purge_expired_sessions(), app_session_id(), app_role(), app_org_id() TO visapath_app;

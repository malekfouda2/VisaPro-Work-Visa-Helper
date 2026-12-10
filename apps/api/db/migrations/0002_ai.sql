-- Phase 4: AI layer.

-- Raw document bytes are never stored: they are scanned, sent for extraction and discarded in-request.
ALTER TABLE documents ALTER COLUMN storage_key DROP NOT NULL;
ALTER TABLE documents ADD COLUMN facts_proposed integer CHECK (facts_proposed IS NULL OR facts_proposed >= 0);
ALTER TABLE documents ADD COLUMN reject_reason text
  CHECK (reject_reason IS NULL OR reject_reason IN ('type_mismatch', 'malware', 'scan_failed', 'extraction_failed'));

-- AI call metrics: no prompt or response content, ever (cost, latency and guardrail monitoring only).
CREATE TABLE ai_calls (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id         uuid REFERENCES anonymous_sessions(id) ON DELETE CASCADE,
  task               text NOT NULL CHECK (task IN ('intake_extraction', 'document_extraction', 'question_phrasing', 'result_explanation', 'evidence_mapping')),
  model              text NOT NULL,
  prompt_version     text NOT NULL,
  outcome            text NOT NULL CHECK (outcome IN ('ok', 'refused', 'invalid_output', 'truncated', 'unavailable')),
  fell_back          boolean NOT NULL DEFAULT false,
  input_tokens       integer NOT NULL DEFAULT 0,
  output_tokens      integer NOT NULL DEFAULT 0,
  cache_read_tokens  integer NOT NULL DEFAULT 0,
  latency_ms         integer NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_calls_created_idx ON ai_calls (created_at);

ALTER TABLE ai_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_calls FORCE ROW LEVEL SECURITY;
CREATE POLICY own_rows ON ai_calls
  USING (session_id = app_session_id()) WITH CHECK (session_id = app_session_id());

GRANT SELECT, INSERT ON ai_calls TO visapath_app;

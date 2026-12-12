# VisaPath — U.S. Work-Visa Eligibility Screener

A screening tool for U.S. work-visa pathways. It is AI-assisted, but every eligibility result comes from deterministic rules.
The source of truth is `us-work-visa-eligibility-knowledge-base.md` (KB v1.0.0).

> Preliminary informational screening only. This is not legal advice.

## Layout

| Path | What |
|---|---|
| `packages/schema` | Zod schemas: `ApplicantProfile` (KB §1.3 + extensions), rule AST / `Criterion` / `Classification` / `Dataset` (KB §7.1), results (KB §7.2) |
| `packages/rules-engine` | Pure, I/O-free evaluator: Kleene 3-valued logic, calendar date math, derived facts, status derivation, question planner |
| `packages/rulesets` | Versioned rulesets (28 classifications), datasets with provenance, question catalog, advisories, out-of-scope registry, treaty importer, **T01–T24 acceptance + boundary tests** |
| `packages/ai` | Claude gateway + AI tasks (intake extraction, document extraction, result explanation, question translation, evidence mapping), guardrails, fake client, live eval harness |
| `apps/api` | NestJS + Fastify API: anonymous sessions, consent, encrypted profiles/evaluations, AI endpoints, document intake, attorney handoff, export/erasure, audit |
| `packages/i18n` | Message catalogs (en, es, ar, hi, zh, pt, fr) with key/placeholder parity tests, locale negotiation, RTL |
| `apps/web` | Next.js 15 applicant app: goal-first landing, consent, intake (form / chat / CV upload), results, attorney handoff, your data. Playwright e2e |
| `apps/worker` | Later phase |
| `infra/` | `docker-compose.yml` for local Postgres (pgvector), Redis and ClamAV |

## Commands

```bash
pnpm install
pnpm test               # unit + acceptance (T01–T24)
pnpm typecheck
cp .env.example .env && docker compose -f infra/docker-compose.yml --env-file .env up -d
```

API (after the DB is up):

```bash
set -a; . ./.env; set +a
pnpm --filter @visapath/api db:migrate        # OWNER role (DATABASE_URL_MIGRATOR)
pnpm --filter @visapath/api dev               # runtime role (DATABASE_URL), RLS-enforced
pnpm --filter @visapath/api test:integration:db   # spins up a throwaway Postgres, runs 36 tests, tears down
pnpm --filter @visapath/api purge             # retention job; schedule hourly
```

Web (with the API running on :4000):

```bash
pnpm --filter @visapath/web dev               # http://localhost:3000, proxies /api/* to API_ORIGIN
pnpm --filter @visapath/web test              # unit tests for formatting/parsing helpers
pnpm --filter @visapath/web e2e:stack         # throwaway Postgres + API (AI off) + production build + Playwright
```

The e2e suite runs on desktop and mobile (Pixel 7) and covers the full journey in English and Arabic (RTL), axe WCAG 2.2 AA checks, keyboard skip link, CSP/framing headers, locale redirect and the session guard. Screenshots land in `apps/web/test-results/shots/`.

## API (v1)

| Method | Path | Notes |
|---|---|---|
| GET | `/healthz`, `/readyz` | liveness / readiness (503 when DB down) |
| GET | `/v1/ruleset`, `/v1/questions` | public metadata + question catalog |
| POST | `/v1/screenings/preview` | stateless screening, nothing stored |
| POST | `/v1/sessions` | anonymous session; sets `__Host-vp_session` cookie |
| GET / DELETE | `/v1/sessions/current` | session info / **erase all data** |
| GET | `/v1/sessions/current/export` | full data export (portability) |
| POST / GET | `/v1/consents` | consent ledger (latest per kind wins) |
| PUT / GET | `/v1/profile` | versioned, encrypted; requires `data_processing` consent |
| POST | `/v1/evaluations`, GET `/v1/evaluations/:id` | runs the engine on the latest profile; stored encrypted |
| POST / GET | `/v1/handoffs` | attorney handoff snapshot; requires `attorney_share` consent |
| POST | `/v1/intake/messages` | free text → **proposed** facts with quotes; nothing saved until the applicant confirms via `PUT /v1/profile`. Needs `ai_processing` |
| POST / GET | `/v1/documents?kind=cv` | raw PDF/PNG/JPEG body → scanned, extracted, discarded (never stored). Needs `document_processing` + `ai_processing` |
| POST | `/v1/evaluations/:id/explanation` | plain-language explanation; AI (checked) with consent, deterministic template otherwise |
| GET | `/v1/questions/:fact?locale=ar` | catalog question translated (cached); English is always the reviewed catalog text |
| POST | `/v1/evidence-map` | O-1A / EB-1A / EB-2 evidence organizer for attorney review; never a determination |

## Security model (phase 3)

- **Two DB roles.** The owner runs migrations only. The API connects as `visapath_app` (no superuser, no BYPASSRLS, not the table owner).
- **Row-level security** on every applicant table, keyed on transaction-local `app.session_id` / `app.role` / `app.org_id`. Attorneys see only handoffs routed to their own firm and can never read applicant tables.
- **Envelope encryption.** Each session gets its own AES-256-GCM data key, wrapped by KMS (dev: `LocalKeyProvider`, refused in production). Each record is bound to its row via AAD. Handoffs get their own data key. Erasure deletes the wrapped key (crypto-shredding).
- **Sessions.** Random 256-bit token in an HttpOnly, Secure, SameSite=Strict `__Host-` cookie; only its SHA-256 is stored. Sliding 30-day retention; `purge_expired_sessions()` deletes expired data.
- **Request hardening.** Origin allowlist on state-changing requests; strict Zod validation (unknown fields rejected; errors never echo submitted values); 256 KB body limit; per-IP rate limits (Redis-backed when `REDIS_URL` is set); helmet CSP/HSTS; client request ids ignored; logs redact cookies/auth and never include bodies.
- **Append-only audit log** (trigger-enforced, even for the owner). It holds pseudonymous ids and non-personal metadata only. The app role can insert but not read it.
- **Config fails fast** and names the bad fields only, never their values.

> Decision: plain SQL migrations + postgres.js instead of Drizzle. RLS policies, SECURITY DEFINER functions and triggers are clearer and reviewable in SQL; all queries are parameterized tagged templates.

## Applicant app (phase 5)

- **Goal first, no jargon.** The landing asks what the person wants to do; goals map to engine goals. Questions are asked one at a time, highest value first (deterministic planner), only for the pathways matching the chosen goals while any is open. "I don't know" is always offered and leaves the fact unknown.
- **Three ways to answer, one profile.** Step-by-step form (works with AI off), free text, or CV upload. AI proposals are shown with the source quote and must be confirmed; nothing from AI is saved directly. A side panel shows everything understood so far, each with "Change".
- **Results.** Goal-matched pathways first, grouped by status, with a stamp (shape + colour + text) as the one expressive element. Pathways to act on get full cards; "need info" / "not a fit" start compact; other pathways and the not-yet-screened list are collapsed. Every card has the requirements checklist and labelled official sources. No scores or odds.
- **Attorney handoff.** A preview of exactly what is shared, then a separate `attorney_share` consent.
- **Your data.** JSON export; deletion behind a typed confirmation.
- **Security.** Same-origin `/api` rewrite (first-party cookie, Origin allowlist still applies); per-request nonce CSP with `strict-dynamic`, no third-party origins; `X-Frame-Options: DENY`, `nosniff`, no `X-Powered-By`, HSTS in production. Behind the rewrite, set the API's `TRUST_PROXY` to the number of proxies in front of it (e.g. `2` for web + load balancer); a blanket `true` is refused because it would let clients spoof `X-Forwarded-For` to dodge rate limits.
- **i18n.** Seven locales; Arabic is RTL throughout (logical CSS properties, mirrored stamp). Engine text (criteria, sources) stays in English and is marked `lang="en"`; AI explanations are translated when AI is on. **Translations are machine-quality and need native review before launch.**

## AI layer (phase 4)

The rules engine decides; the model never does. Every AI feature is optional: with `AI_PROVIDER=disabled` (or no consent, or a model outage) the app falls back to the step-by-step form and deterministic explanations.

- **One call shape.** Every task is a single schema-constrained call (`client.beta.messages.parse` + Zod structured output), no tools, Claude Opus 5.5 with per-task effort, prompt caching on a static system prompt, and server-side refusal fallback (`fallbacks: "default"`). Models and effort are config per task (`DEFAULT_TASK_SETTINGS`), changed only after running the evals.
- **AI → profile boundary.** The model can only *propose* values for paths in the question catalog. Each proposal is re-validated against `ApplicantProfile`; anything else is discarded. Proposals carry a source quote and `self_reported` / `document_provided` provenance and are shown to the applicant to confirm. Nothing is saved by an AI call.
- **Prompt-injection defense.** Applicant text and documents are wrapped as untrusted data (wrapper-escape neutralised), the system prompt says they are never instructions, no tools exist to abuse, and the output schema can't express a decision.
- **Data minimization.** Emails, phone/account/passport/SSN-like numbers are redacted before free text is sent. The explainer sees engine output only, never the profile. Documents go to the model as document/image blocks and are never written to disk, object storage or the DB.
- **Output checking.** Explanations are checked against the engine report (no unknown/missing pathways, sources only from that pathway, no "you qualify"/odds/percentages/guarantees); one retry with feedback, then the deterministic template. Translations must keep option values unchanged.
- **Documents.** Type decided by magic bytes and must match `Content-Type`; size limit; ClamAV scan that **fails closed**; production refuses to start without a scanner.
- **Metrics, not content.** `ai_calls` stores task, model, prompt version, outcome, tokens and latency — never prompts or responses.

### Evals (record once, replay free)

Four suites: extraction precision/recall, prompt-injection resistance, explanation faithfulness, multilingual output (es/ar/zh). Scoring and guardrails always run locally; only model responses are recorded.

```bash
pnpm eval:ai                       # replay from packages/ai/evals/recordings.json — free, no credentials, CI-safe
pnpm eval:ai --record --batch      # record anything missing via the Message Batches API (~50% price, takes minutes)
pnpm eval:ai --record              # same, live calls (faster, full price, refusal fallback on)
pnpm eval:ai --rerecord --batch    # start over after changing a prompt, model or effort
pnpm eval:ai injection             # one suite
```

Recording needs credentials: `ant auth login` (or set `ANTHROPIC_API_KEY`). Each recording is keyed by task + model settings + prompt + input + output schema, so any change makes replay fail as **stale** instead of passing on old answers. Commit `recordings.json` with the change that produced it.

## Free review copy (Render + Neon)

`render.yaml` deploys a review copy: scripted demo AI, uploads refused, a banner on every page, staff console
off. Step-by-step guide: [docs/DEPLOY-RENDER.md](docs/DEPLOY-RENDER.md). Not a production setup.

## Staff console (phase 6, in progress)

Done in the API (68 integration tests): staff single sign-on (OIDC + PKCE, MFA required via `amr`), roles,
attorney inbox with encrypted notes and case brief, rules studio with two-person publishing enforced in the
database, review tasks, admin (staff, firms, analytics with small counts suppressed, audit log), and
save-and-resume links by email. Not yet built: the background worker (source monitor, purge schedule), the
admin web pages, the applicant resume page and their browser tests.

## Engine guarantees

- **Unknown is never false.** Missing facts give `insufficient_information` plus targeted questions.
- **The LLM never decides.** Criterion results come only from the declarative rules; AI proposes facts and explains results.
- **Qualitative criteria never return `met`.** They return `requires_review` (acclaim, national importance, marginality…).
- **Missing sponsor ≠ unqualified.** If only "obtainable" prerequisites fail (job offer, sponsor), the result is `conditional_match`.
- **Time-aware.** Datasets carry effective periods and a TTL. A stale dataset or a filing date beyond a known period gives `verification_required` (e.g. EB-5 from 2027-01-01).
- **Separate layers.** Restrictions, admissibility, visa-number availability and work authorization never change the classification status.

## Updating the E-1/E-2 treaty table (required before production)

The DOS page blocks automated fetching. A person must save the official table and convert it to CSV with this header:
`country_code,country_name,e1,e1_effective,e2,e2_effective,footnotes`
(flags: `yes` | `no` | `conditional`; dates: `YYYY-MM-DD`). Then:

```bash
pnpm --filter @visapath/rulesets import:treaty -- table.csv --retrieved 2026-12-10          # dry run + diff
pnpm --filter @visapath/rulesets import:treaty -- table.csv --retrieved 2026-12-10 --write  # after review
```

Any malformed row aborts the whole import. A country not in the table gives "verify", never a rejection.

## Exporting a ruleset

`pnpm --filter @visapath/rulesets export` writes `dist/ruleset-<version>.json` with its SHA-256 hash, for DB seeding and audit. Every screening report carries `rulesetVersion` and `rulesetHash`.

## Adding or changing a rule

1. Edit the classification in `packages/rulesets/src/classifications/*`. Each criterion needs a source URL and a `lastVerifiedAt` date.
2. `defineClassification` validates the rule at load: schema, duplicate ids, logic references.
3. Run `pnpm test`. All KB acceptance tests must stay green. Add a boundary test for the change.
4. Bump `RULESET_VERSION`. Evaluations store the version they used.

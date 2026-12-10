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
| `apps/api` | NestJS + Fastify API: anonymous sessions, consent, encrypted profiles/evaluations, attorney handoff, export/erasure, audit |
| `apps/web`, `apps/worker` | Later phases |
| `infra/` | `docker-compose.yml` for local Postgres (pgvector) + Redis |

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
pnpm --filter @visapath/api test:integration:db   # spins up a throwaway Postgres, runs 21 tests, tears down
pnpm --filter @visapath/api purge             # retention job; schedule hourly
```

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

## Security model (phase 3)

- **Two DB roles.** The owner runs migrations only. The API connects as `visapath_app` (no superuser, no BYPASSRLS, not the table owner).
- **Row-level security** on every applicant table, keyed on transaction-local `app.session_id` / `app.role` / `app.org_id`. Attorneys see only handoffs routed to their own firm and can never read applicant tables.
- **Envelope encryption.** Each session gets its own AES-256-GCM data key, wrapped by KMS (dev: `LocalKeyProvider`, refused in production). Each record is bound to its row via AAD. Handoffs get their own data key. Erasure deletes the wrapped key (crypto-shredding).
- **Sessions.** Random 256-bit token in an HttpOnly, Secure, SameSite=Strict `__Host-` cookie; only its SHA-256 is stored. Sliding 30-day retention; `purge_expired_sessions()` deletes expired data.
- **Request hardening.** Origin allowlist on state-changing requests; strict Zod validation (unknown fields rejected; errors never echo submitted values); 256 KB body limit; per-IP rate limits (Redis-backed when `REDIS_URL` is set); helmet CSP/HSTS; client request ids ignored; logs redact cookies/auth and never include bodies.
- **Append-only audit log** (trigger-enforced, even for the owner). It holds pseudonymous ids and non-personal metadata only. The app role can insert but not read it.
- **Config fails fast** and names the bad fields only, never their values.

> Decision: plain SQL migrations + postgres.js instead of Drizzle. RLS policies, SECURITY DEFINER functions and triggers are clearer and reviewable in SQL; all queries are parameterized tagged templates.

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

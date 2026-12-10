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
| `apps/` | Phase 3+: `api` (NestJS), `web` (Next.js), `worker` (BullMQ) |
| `infra/` | `docker-compose.yml` for local Postgres (pgvector) + Redis |

## Commands

```bash
pnpm install
pnpm test               # unit + acceptance (T01–T24)
pnpm typecheck
cp .env.example .env && docker compose -f infra/docker-compose.yml --env-file .env up -d
```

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

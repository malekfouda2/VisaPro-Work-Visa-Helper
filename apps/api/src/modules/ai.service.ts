import { createHash, randomUUID } from 'node:crypto';
import { ConflictException, HttpException, Inject, Injectable, NotFoundException, ServiceUnavailableException, UnsupportedMediaTypeException } from '@nestjs/common';
import {
  AiError,
  explainReport,
  extractFromDocument,
  extractFromMessage,
  mapEvidence,
  phraseQuestion,
  PROMPT_VERSIONS,
  RecordingLlmClient,
  type AcceptedFact,
  type EvidenceTarget,
  type ExtractionResult,
  type LlmClient,
  type SupportedLocale,
} from '@visapath/ai';
import { questionsByFact } from '@visapath/rulesets';
import type { ApplicantProfileInput, ScreeningReport } from '@visapath/schema';
import { decryptJson } from '../crypto/envelope';
import type { Tx } from '../db/db';
import { MALWARE_SCANNER, sniffMime, type AllowedMime, type MalwareScanner } from '../documents/scanner';
import { audit } from '../security/audit';
import type { ApplicantContext } from '../security/session.service';
import { aad, ApplicantService } from './applicant.service';

export const LLM = Symbol('LLM');

export type DocumentKind = 'cv' | 'degree' | 'offer_letter' | 'pay_record' | 'other';

/** What the applicant sees for review: proposals only. Nothing is saved until they confirm via PUT /v1/profile. */
function toProposals(r: ExtractionResult) {
  return {
    proposals: r.accepted.map((f: AcceptedFact) => ({ path: f.path, value: f.value, quote: f.quote, provenance: f.provenance })),
    discarded: r.rejected.length,
    clarifyingQuestion: r.clarifyingQuestion,
    draft: r.merged,
  };
}

function aiUnavailable(): never {
  // The client falls back to the step-by-step form; nothing about the screening depends on AI.
  throw new ServiceUnavailableException({ error: 'ai_unavailable', fallback: 'form' });
}

@Injectable()
export class AiService {
  /** Translated catalog questions are identical for everyone: cache per (fact, locale). Bounded by catalog × locales. */
  private readonly phrasingCache = new Map<string, Awaited<ReturnType<typeof phraseQuestion>>>();

  constructor(
    @Inject(LLM) private readonly llm: LlmClient | null,
    @Inject(MALWARE_SCANNER) private readonly scanner: MalwareScanner,
    @Inject(ApplicantService) private readonly applicant: ApplicantService,
  ) {}

  private async record(tx: Tx, a: ApplicantContext | null, rec: RecordingLlmClient) {
    for (const r of rec.records) {
      await tx`
        INSERT INTO ai_calls (session_id, task, model, prompt_version, outcome, fell_back, input_tokens, output_tokens, cache_read_tokens, latency_ms)
        VALUES (${a?.sessionId ?? null}, ${r.task}, ${r.model}, ${PROMPT_VERSIONS[r.task]}, ${r.outcome}, ${r.fellBack},
                ${r.inputTokens}, ${r.outputTokens}, ${r.cacheReadTokens}, ${r.latencyMs})`;
    }
  }

  private async draftFor(a: ApplicantContext, ...consents: ('ai_processing' | 'document_processing')[]): Promise<ApplicantProfileInput> {
    return this.applicant.scope(a, async (tx) => {
      await this.applicant.requireConsent(tx, 'data_processing');
      for (const c of consents) await this.applicant.requireConsent(tx, c);
      const latest = await this.applicant.loadLatestProfile(tx, a);
      return (latest?.profile ?? {}) as ApplicantProfileInput;
    });
  }

  // ---------- conversational intake ----------
  async intakeMessage(a: ApplicantContext, message: string, locale: SupportedLocale) {
    const draft = await this.draftFor(a, 'ai_processing');
    if (!this.llm) aiUnavailable();
    const rec = new RecordingLlmClient(this.llm);
    let result: ExtractionResult | null = null;
    try {
      result = await extractFromMessage(rec, { message, draft, locale });
    } catch (err) {
      if (!(err instanceof AiError)) throw err;
    }
    await this.applicant.scope(a, async (tx) => {
      await this.record(tx, a, rec);
      await audit(tx, {
        actorType: 'applicant', actorId: a.sessionId, action: 'ai.intake', entity: 'session', entityId: a.sessionId,
        metadata: { proposed: result?.accepted.length ?? 0, discarded: result?.rejected.length ?? 0, ok: result !== null },
      });
    });
    if (!result) aiUnavailable();
    return toProposals(result);
  }

  // ---------- document intake ----------
  async uploadDocument(a: ApplicantContext, kind: DocumentKind, declaredMime: string, data: Buffer) {
    const draft = await this.draftFor(a, 'ai_processing', 'document_processing');
    if (!this.llm) aiUnavailable();

    const id = randomUUID();
    const sha256 = createHash('sha256').update(data).digest();
    const sniffed = sniffMime(data);
    const writeRow = (status: 'rejected' | 'purged', mime: AllowedMime, reason: string | null, facts: number | null, rec?: RecordingLlmClient) =>
      this.applicant.scope(a, async (tx) => {
        await tx`
          INSERT INTO documents (id, session_id, kind, sha256, size_bytes, mime_type, status, purge_after, reject_reason, facts_proposed)
          VALUES (${id}, ${a.sessionId}, ${kind}, ${sha256}, ${data.length}, ${mime}, ${status}, now(), ${reason}, ${facts})`;
        if (rec) await this.record(tx, a, rec);
        await audit(tx, {
          actorType: 'applicant', actorId: a.sessionId, action: status === 'rejected' ? 'document.reject' : 'document.extract',
          entity: 'document', entityId: id, metadata: { kind, reason, facts },
        });
      });

    if (!sniffed || sniffed !== declaredMime) {
      // Type is decided by content; a mismatch is rejected before any processing. Nothing is stored.
      throw new UnsupportedMediaTypeException({ error: 'unsupported_document_type', allowed: ['application/pdf', 'image/png', 'image/jpeg'] });
    }

    let verdict: 'clean' | 'infected' | 'error';
    try {
      verdict = await this.scanner.scan(data);
    } catch {
      verdict = 'error'; // fail closed
    }
    if (verdict !== 'clean') {
      await writeRow('rejected', sniffed, verdict === 'infected' ? 'malware' : 'scan_failed', null);
      throw new HttpException({ error: verdict === 'infected' ? 'document_rejected' : 'document_scan_unavailable' }, verdict === 'infected' ? 422 : 503);
    }

    const rec = new RecordingLlmClient(this.llm);
    let result: ExtractionResult | null = null;
    try {
      result = await extractFromDocument(rec, { data, mime: sniffed, kind, draft });
    } catch (err) {
      if (!(err instanceof AiError)) throw err;
    }
    // The raw bytes go out of scope here: they were never written to disk, object storage or the database.
    if (!result) {
      await writeRow('rejected', sniffed, 'extraction_failed', null, rec);
      aiUnavailable();
    }
    await writeRow('purged', sniffed, null, result.accepted.length, rec);
    return { documentId: id, ...toProposals(result) };
  }

  async listDocuments(a: ApplicantContext) {
    return this.applicant.scope(a, (tx) => tx`
      SELECT id, kind, mime_type AS "mimeType", size_bytes AS "sizeBytes", status, reject_reason AS "rejectReason",
             facts_proposed AS "factsProposed", created_at AS "createdAt"
      FROM documents ORDER BY created_at DESC`);
  }

  // ---------- result explanation ----------
  async explain(a: ApplicantContext, evaluationId: string, locale: SupportedLocale) {
    const { report, aiAllowed } = await this.applicant.scope(a, async (tx) => {
      const rows = await tx<{ id: string; report_enc: Buffer }[]>`SELECT id, report_enc FROM evaluations WHERE id = ${evaluationId}`;
      const row = rows[0];
      if (!row) throw new NotFoundException({ error: 'evaluation_not_found' });
      const consents = await tx<{ granted: boolean }[]>`
        SELECT granted FROM consents WHERE kind = 'ai_processing' ORDER BY created_at DESC, id DESC LIMIT 1`;
      return {
        report: decryptJson<ScreeningReport>(a.dek, row.report_enc, aad.evaluation(a.sessionId, row.id)),
        aiAllowed: consents[0]?.granted === true,
      };
    });
    // Without AI consent (or with AI disabled) the applicant still gets the deterministic explanation.
    const rec = this.llm && aiAllowed ? new RecordingLlmClient(this.llm) : null;
    const out = await explainReport(rec, report, locale);
    if (rec) {
      await this.applicant.scope(a, async (tx) => {
        await this.record(tx, a, rec);
        await audit(tx, {
          actorType: 'applicant', actorId: a.sessionId, action: 'ai.explain', entity: 'evaluation', entityId: evaluationId,
          metadata: { source: out.source, violations: out.violations.length },
        });
      });
    }
    return { evaluationId, source: out.source, locale: out.source === 'ai' ? locale : 'en', explanation: out.explanation, disclaimer: report.disclaimer };
  }

  // ---------- question phrasing ----------
  async phrase(fact: string, locale: SupportedLocale) {
    const question = Object.hasOwn(questionsByFact, fact) ? questionsByFact[fact] : undefined;
    if (!question) throw new NotFoundException({ error: 'question_not_found' });
    const key = `${fact}|${locale}`;
    const cached = this.phrasingCache.get(key);
    if (cached) return cached;
    const out = await phraseQuestion(this.llm, question, locale);
    // Only cache successful translations; catalog fallbacks are retried later.
    if (out.phrasedBy === 'ai' || locale === 'en') this.phrasingCache.set(key, out);
    return out;
  }

  // ---------- evidence mapping ----------
  async evidenceMap(a: ApplicantContext, target: EvidenceTarget) {
    const draft = await this.draftFor(a, 'ai_processing');
    const achievements = draft.achievements ?? [];
    if (achievements.length === 0) throw new ConflictException({ error: 'achievements_required' });
    if (!this.llm) aiUnavailable();
    const rec = new RecordingLlmClient(this.llm);
    let map = null;
    try {
      map = await mapEvidence(rec, achievements, target);
    } catch (err) {
      if (!(err instanceof AiError)) throw err;
    }
    await this.applicant.scope(a, async (tx) => {
      await this.record(tx, a, rec);
      await audit(tx, {
        actorType: 'applicant', actorId: a.sessionId, action: 'ai.evidence_map', entity: 'session', entityId: a.sessionId,
        metadata: { target, ok: map !== null },
      });
    });
    if (!map) aiUnavailable();
    return map;
  }
}

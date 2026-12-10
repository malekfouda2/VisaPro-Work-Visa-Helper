import type { Locale } from '@visapath/i18n';
import type { ApplicantProfile, ApplicantProfileInput, Question, ScreeningReport } from '@visapath/schema';

/** Browser client for the VisaPath API, reached same-origin through /api (see next.config.ts). */

export type ConsentKind = 'data_processing' | 'ai_processing' | 'document_processing' | 'attorney_share';
export const CONSENT_TEXT_VERSION = '2026-12-v1';

export type ApiErrorCode =
  | 'network'
  | 'session'
  | 'consent_required'
  | 'rate_limited'
  | 'ai_unavailable'
  | 'not_found'
  | 'invalid'
  | 'document_rejected'
  | 'document_type'
  | 'document_too_large'
  | 'scan_unavailable'
  | 'server';

export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    readonly status: number,
    readonly body: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

function codeFor(status: number, body: Record<string, unknown>): ApiErrorCode {
  const e = typeof body.error === 'string' ? body.error : '';
  if (status === 401) return 'session';
  if (status === 403 && e === 'consent_required') return 'consent_required';
  if (status === 429) return 'rate_limited';
  if (status === 503 && e === 'ai_unavailable') return 'ai_unavailable';
  if (status === 503 && e === 'document_scan_unavailable') return 'scan_unavailable';
  if (status === 422 && e === 'document_rejected') return 'document_rejected';
  if (status === 415) return 'document_type';
  if (status === 413) return 'document_too_large';
  if (status === 404) return 'not_found';
  if (status === 400) return 'invalid';
  return 'server';
}

async function request<T>(method: string, path: string, body?: unknown, raw?: { data: Blob; type: string }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: raw ? { 'content-type': raw.type } : body !== undefined ? { 'content-type': 'application/json' } : {},
      body: raw ? raw.data : body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('network', 0);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const b = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
    throw new ApiError(codeFor(res.status, b), res.status, b);
  }
  return json as T;
}

export interface Proposal {
  path: string;
  value: unknown;
  quote: string;
  provenance: 'self_reported' | 'document_provided';
}

export interface ProposalResponse {
  proposals: Proposal[];
  discarded: number;
  clarifyingQuestion: string | null;
}

export interface Explanation {
  evaluationId: string;
  source: 'ai' | 'template';
  locale: string;
  disclaimer: string;
  explanation: {
    overview: string;
    pathways: { classificationId: string; headline: string; explanation: string; whatYouNeed: string[]; citedSources: string[] }[];
  };
}

export interface Consent {
  kind: ConsentKind;
  granted: boolean;
}

export const api = {
  currentSession: () => request<{ sessionId: string; expiresAt: string }>('GET', '/v1/sessions/current'),
  createSession: (locale: Locale) => request<{ sessionId: string }>('POST', '/v1/sessions', { locale }),
  deleteSession: () => request<void>('DELETE', '/v1/sessions/current'),
  exportData: () => request<unknown>('GET', '/v1/sessions/current/export'),

  consents: () => request<Consent[]>('GET', '/v1/consents'),
  consent: (kind: ConsentKind, granted: boolean) =>
    request<Consent>('POST', '/v1/consents', { kind, granted, textVersion: CONSENT_TEXT_VERSION }),

  questions: () => request<{ questions: Question[] }>('GET', '/v1/questions'),
  question: (fact: string, locale: Locale) =>
    request<Question & { phrasedBy: 'catalog' | 'ai' }>('GET', `/v1/questions/${encodeURIComponent(fact)}?locale=${locale}`),

  getProfile: async (): Promise<ApplicantProfile | null> => {
    try {
      return (await request<{ version: number; profile: ApplicantProfile }>('GET', '/v1/profile')).profile;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'not_found') return null;
      throw e;
    }
  },
  saveProfile: (p: ApplicantProfileInput) => request<{ version: number }>('PUT', '/v1/profile', p),
  /** Stateless: runs the rules on the draft without storing anything. Used to pick the next question. */
  preview: (p: ApplicantProfileInput) => request<ScreeningReport>('POST', '/v1/screenings/preview', p),

  evaluate: () => request<{ id: string; report: ScreeningReport }>('POST', '/v1/evaluations'),
  evaluation: (id: string) => request<{ id: string; report: ScreeningReport }>('GET', `/v1/evaluations/${encodeURIComponent(id)}`),
  explain: (id: string, locale: Locale) => request<Explanation>('POST', `/v1/evaluations/${encodeURIComponent(id)}/explanation`, { locale }),

  intake: (message: string, locale: Locale) => request<ProposalResponse>('POST', '/v1/intake/messages', { message, locale }),
  upload: (file: File, kind: string) =>
    request<ProposalResponse & { documentId: string }>('POST', `/v1/documents?kind=${encodeURIComponent(kind)}`, undefined, {
      data: file,
      type: file.type,
    }),

  handoff: () => request<{ id: string; status: string }>('POST', '/v1/handoffs', { orgId: null }),
};

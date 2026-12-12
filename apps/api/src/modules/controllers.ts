import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, NotFoundException, Param, Post, Put, Query, Res, ServiceUnavailableException, UnsupportedMediaTypeException, UseGuards } from '@nestjs/common';
import { SUPPORTED_LOCALES } from '@visapath/ai';
import { RouteConfig } from '@nestjs/platform-fastify';
import { evaluateAll } from '@visapath/rules-engine';
import { questions } from '@visapath/rulesets';
import { RulesetService } from '../rules/ruleset.service';
import { ApplicantProfile } from '@visapath/schema';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { CONFIG, type AppConfig } from '../config';
import { DB, type Db } from '../db/db';
import { Applicant, clearSessionCookie, SessionGuard, setSessionCookie } from '../security/guards';
import { SessionService, type ApplicantContext } from '../security/session.service';
import { ZodPipe } from '../security/validation';
import { AiService } from './ai.service';
import { ApplicantService } from './applicant.service';
import { DOCUMENT_MIME_TYPES } from '../documents/scanner';
import { ResumeService } from './resume.service';

const Uuid = z.string().uuid();
const CreateSessionBody = z.object({ locale: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).default('en') }).strict().default({});
const ConsentBody = z
  .object({
    kind: z.enum(['data_processing', 'ai_processing', 'document_processing', 'attorney_share']),
    granted: z.boolean(),
    textVersion: z.string().min(1).max(40),
  })
  .strict();
const ResumeLinkBody = z.object({ email: z.string().trim().email().max(254), locale: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).default('en') }).strict();
const ResumeBody = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict();
const HandoffBody = z.object({ orgId: Uuid.nullable().default(null) }).strict();
/** Unknown keys are rejected so typos never silently become "unknown" answers. */
const ProfileBody = ApplicantProfile.strict();

const today = () => new Date().toISOString().slice(0, 10);

@Controller()
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(RulesetService) private readonly rules: RulesetService,
  ) {}

  @Get('healthz')
  health() {
    return { status: 'ok' };
  }

  @Get('readyz')
  async ready() {
    try {
      await this.db.sql`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException({ status: 'not_ready' });
    }
    return { status: 'ready', rulesetVersion: (await this.rules.current()).version };
  }
}

@Controller('v1')
export class MetaController {
  constructor(@Inject(RulesetService) private readonly rules: RulesetService) {}

  @Get('ruleset')
  async ruleset() {
    const registry = await this.rules.current();
    return {
      version: registry.version,
      hash: registry.hash,
      classifications: registry.classifications.map(({ id, name, shortName, family, goals, summary, sponsor, duration, sourceUrls }) => ({
        id, name, shortName, family, goals, summary, sponsor, duration, sourceUrls,
      })),
      outOfScope: registry.outOfScope,
      datasets: registry.datasets.map(({ id, version, lastVerifiedAt, ttlDays, sourceUrls }) => ({ id, version, lastVerifiedAt, ttlDays, sourceUrls })),
    };
  }

  @Get('questions')
  questions() {
    return { questions };
  }

  /** Stateless screening: nothing is stored. Lets people try the tool without creating a session. */
  @Post('screenings/preview')
  @HttpCode(200)
  @RouteConfig({ rateLimit: { max: 30, timeWindow: '1 minute' } })
  async preview(@Body(new ZodPipe(ProfileBody)) profile: z.infer<typeof ProfileBody>) {
    return evaluateAll(profile, await this.rules.current(), { evaluatedAt: today() });
  }
}

@Controller('v1/sessions')
export class SessionController {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(ApplicantService) private readonly applicant: ApplicantService,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(ResumeService) private readonly resume: ResumeService,
  ) {}

  /** Emails a single-use link to continue elsewhere. The address is not stored. */
  @Post('current/resume-link')
  @HttpCode(202)
  @UseGuards(SessionGuard)
  @RouteConfig({ rateLimit: { max: 3, timeWindow: '1 minute' } })
  async resumeLink(@Applicant() a: ApplicantContext, @Body(new ZodPipe(ResumeLinkBody)) b: z.infer<typeof ResumeLinkBody>) {
    await this.resume.sendLink(a, b.email, b.locale);
    return { sent: true };
  }

  @Get('resume-available')
  resumeAvailable() {
    return { available: this.resume.enabled };
  }

  /** Opens a resume link: this browser takes over the session; the old cookie stops working. */
  @Post('resume')
  @RouteConfig({ rateLimit: { max: 10, timeWindow: '1 minute' } })
  async resumeSession(@Body(new ZodPipe(ResumeBody)) b: z.infer<typeof ResumeBody>, @Res({ passthrough: true }) reply: FastifyReply) {
    const r = await this.resume.consume(b.token);
    if (!r) throw new NotFoundException({ error: 'link_invalid_or_expired' });
    setSessionCookie(reply, this.config, r.token, r.expiresAt);
    return { resumed: true, expiresAt: r.expiresAt };
  }

  @Post()
  @HttpCode(201)
  @RouteConfig({ rateLimit: { max: 10, timeWindow: '1 minute' } })
  async create(@Body(new ZodPipe(CreateSessionBody)) body: z.infer<typeof CreateSessionBody>, @Res({ passthrough: true }) reply: FastifyReply) {
    const s = await this.sessions.create(body.locale);
    setSessionCookie(reply, this.config, s.token, s.expiresAt);
    return { sessionId: s.sessionId, expiresAt: s.expiresAt };
  }

  @Get('current')
  @UseGuards(SessionGuard)
  current(@Applicant() a: ApplicantContext) {
    return { sessionId: a.sessionId, expiresAt: a.expiresAt };
  }

  @Get('current/export')
  @UseGuards(SessionGuard)
  @RouteConfig({ rateLimit: { max: 5, timeWindow: '1 minute' } })
  export(@Applicant() a: ApplicantContext) {
    return this.applicant.exportAll(a);
  }

  @Delete('current')
  @HttpCode(204)
  @UseGuards(SessionGuard)
  async destroy(@Applicant() a: ApplicantContext, @Res({ passthrough: true }) reply: FastifyReply) {
    await this.sessions.destroy(a.sessionId);
    clearSessionCookie(reply, this.config);
  }
}

@Controller('v1')
@UseGuards(SessionGuard)
export class ApplicantController {
  constructor(@Inject(ApplicantService) private readonly applicant: ApplicantService) {}

  @Post('consents')
  @HttpCode(201)
  consent(@Applicant() a: ApplicantContext, @Body(new ZodPipe(ConsentBody)) body: z.infer<typeof ConsentBody>) {
    return this.applicant.recordConsent(a, body.kind, body.granted, body.textVersion);
  }

  @Get('consents')
  consents(@Applicant() a: ApplicantContext) {
    return this.applicant.listConsents(a);
  }

  @Put('profile')
  saveProfile(@Applicant() a: ApplicantContext, @Body(new ZodPipe(ProfileBody)) profile: z.infer<typeof ProfileBody>) {
    return this.applicant.saveProfile(a, profile);
  }

  @Get('profile')
  getProfile(@Applicant() a: ApplicantContext) {
    return this.applicant.getProfile(a);
  }

  @Post('evaluations')
  @HttpCode(201)
  @RouteConfig({ rateLimit: { max: 30, timeWindow: '1 minute' } })
  evaluate(@Applicant() a: ApplicantContext) {
    return this.applicant.evaluate(a);
  }

  @Get('evaluations/:id')
  getEvaluation(@Applicant() a: ApplicantContext, @Param('id', new ZodPipe(Uuid)) id: string) {
    return this.applicant.getEvaluation(a, id);
  }

  @Post('handoffs')
  @HttpCode(201)
  @RouteConfig({ rateLimit: { max: 5, timeWindow: '1 minute' } })
  handoff(@Applicant() a: ApplicantContext, @Body(new ZodPipe(HandoffBody)) body: z.infer<typeof HandoffBody>) {
    return this.applicant.createHandoff(a, body.orgId);
  }

  @Get('handoffs')
  handoffs(@Applicant() a: ApplicantContext) {
    return this.applicant.listHandoffs(a);
  }
}

const Locale = z.enum(SUPPORTED_LOCALES);
const IntakeBody = z.object({ message: z.string().trim().min(1).max(4000), locale: Locale.default('en') }).strict();
const ExplainBody = z.object({ locale: Locale.default('en') }).strict();
const EvidenceBody = z.object({ target: z.enum(['O1A', 'EB1A', 'EB2_EXCEPTIONAL']) }).strict();
const DocumentKindQuery = z.object({ kind: z.enum(['cv', 'degree', 'offer_letter', 'pay_record', 'other']) }).strict();
const PhraseQuery = z.object({ locale: Locale.default('en') }).strict();
const FactParam = z.string().regex(/^[A-Za-z][A-Za-z0-9.]{0,80}$/);

/** Public: catalog questions translated for the UI. No personal data involved; results cached per (fact, locale). */
@Controller('v1/questions')
export class QuestionController {
  constructor(@Inject(AiService) private readonly ai: AiService) {}

  @Get(':fact')
  @RouteConfig({ rateLimit: { max: 60, timeWindow: '1 minute' } })
  phrase(@Param('fact', new ZodPipe(FactParam)) fact: string, @Query(new ZodPipe(PhraseQuery)) q: z.infer<typeof PhraseQuery>) {
    return this.ai.phrase(fact, q.locale);
  }
}

@Controller('v1')
@UseGuards(SessionGuard)
export class AiController {
  constructor(@Inject(AiService) private readonly ai: AiService) {}

  /** Free-text intake → proposed facts for the applicant to confirm. Nothing is saved by this call. */
  @Post('intake/messages')
  @HttpCode(200)
  @RouteConfig({ rateLimit: { max: 10, timeWindow: '1 minute' } })
  intake(@Applicant() a: ApplicantContext, @Body(new ZodPipe(IntakeBody)) body: z.infer<typeof IntakeBody>) {
    return this.ai.intakeMessage(a, body.message, body.locale);
  }

  /** Raw file body (application/pdf, image/png, image/jpeg). Scanned, extracted, then discarded — never stored. */
  @Post('documents')
  @HttpCode(201)
  @RouteConfig({ rateLimit: { max: 5, timeWindow: '1 minute' } })
  upload(
    @Applicant() a: ApplicantContext,
    @Query(new ZodPipe(DocumentKindQuery)) q: z.infer<typeof DocumentKindQuery>,
    @Headers('content-type') contentType: string | undefined,
    @Body() body: unknown,
  ) {
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new UnsupportedMediaTypeException({ error: 'unsupported_document_type', allowed: [...DOCUMENT_MIME_TYPES] });
    }
    return this.ai.uploadDocument(a, q.kind, (contentType ?? '').split(';')[0]!.trim().toLowerCase(), body);
  }

  @Get('documents')
  documents(@Applicant() a: ApplicantContext) {
    return this.ai.listDocuments(a);
  }

  /** Plain-language explanation of a stored evaluation. Falls back to the deterministic template without AI consent. */
  @Post('evaluations/:id/explanation')
  @HttpCode(200)
  @RouteConfig({ rateLimit: { max: 10, timeWindow: '1 minute' } })
  explain(
    @Applicant() a: ApplicantContext,
    @Param('id', new ZodPipe(Uuid)) id: string,
    @Body(new ZodPipe(ExplainBody)) body: z.infer<typeof ExplainBody>,
  ) {
    return this.ai.explain(a, id, body.locale);
  }

  /** Organizes achievements against O-1A / EB-1A / EB-2 categories for attorney review. Never a determination. */
  @Post('evidence-map')
  @HttpCode(200)
  @RouteConfig({ rateLimit: { max: 5, timeWindow: '1 minute' } })
  evidence(@Applicant() a: ApplicantContext, @Body(new ZodPipe(EvidenceBody)) body: z.infer<typeof EvidenceBody>) {
    return this.ai.evidenceMap(a, body.target);
  }
}

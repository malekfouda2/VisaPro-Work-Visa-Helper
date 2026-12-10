import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Res, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { evaluateAll } from '@visapath/rules-engine';
import { questions, registry } from '@visapath/rulesets';
import { ApplicantProfile } from '@visapath/schema';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { CONFIG, type AppConfig } from '../config';
import { DB, type Db } from '../db/db';
import { Applicant, clearSessionCookie, SessionGuard, setSessionCookie } from '../security/guards';
import { SessionService, type ApplicantContext } from '../security/session.service';
import { ZodPipe } from '../security/validation';
import { ApplicantService } from './applicant.service';

const Uuid = z.string().uuid();
const CreateSessionBody = z.object({ locale: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).default('en') }).strict().default({});
const ConsentBody = z
  .object({
    kind: z.enum(['data_processing', 'ai_processing', 'document_processing', 'attorney_share']),
    granted: z.boolean(),
    textVersion: z.string().min(1).max(40),
  })
  .strict();
const HandoffBody = z.object({ orgId: Uuid.nullable().default(null) }).strict();
/** Unknown keys are rejected so typos never silently become "unknown" answers. */
const ProfileBody = ApplicantProfile.strict();

const today = () => new Date().toISOString().slice(0, 10);

@Controller()
export class HealthController {
  constructor(@Inject(DB) private readonly db: Db) {}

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
    return { status: 'ready', rulesetVersion: registry.version };
  }
}

@Controller('v1')
export class MetaController {
  @Get('ruleset')
  ruleset() {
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
  preview(@Body(new ZodPipe(ProfileBody)) profile: z.infer<typeof ProfileBody>) {
    return evaluateAll(profile, registry, { evaluatedAt: today() });
  }
}

@Controller('v1/sessions')
export class SessionController {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(ApplicantService) private readonly applicant: ApplicantService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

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

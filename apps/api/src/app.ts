import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import { Inject, Module, type DynamicModule, type OnApplicationShutdown } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Redis } from 'ioredis';
import { CONFIG, type AppConfig } from './config';
import { KEY_PROVIDER, LocalKeyProvider, type KeyProvider } from './crypto/envelope';
import { createDb, DB, type Db } from './db/db';
import { ClaudeClient, DemoLlmClient, type LlmClient } from '@visapath/ai';
import { ClamdScanner, DOCUMENT_MIME_TYPES, MALWARE_SCANNER, NoopScanner, RefusingScanner, type MalwareScanner } from './documents/scanner';
import { AiService, LLM } from './modules/ai.service';
import { ApplicantService } from './modules/applicant.service';
import { AiController, ApplicantController, HealthController, MetaController, QuestionController, SessionController } from './modules/controllers';
import { OriginGuard, SessionGuard } from './security/guards';
import { SessionService } from './security/session.service';
import { ErrorFilter } from './security/validation';
import { RulesetService } from './rules/ruleset.service';
import { StudioService } from './rules/studio.service';
import { MAILER, ResumeService, SmtpMailer, type Mailer } from './modules/resume.service';
import { AdminService } from './staff/admin.service';
import { InboxService } from './staff/inbox.service';
import { StaffAuthService } from './staff/staff-auth.service';
import { StaffGuard } from './staff/staff.guards';
import { AdminController, InboxController, ReviewTaskController, StaffAuthController, StudioController } from './staff/staff.controllers';

class DbLifecycle implements OnApplicationShutdown {
  constructor(@Inject(DB) private readonly db: Db) {}
  async onApplicationShutdown() {
    await this.db.close();
  }
}

export interface AppDeps {
  db?: Db;
  keys?: KeyProvider;
  /** null = AI disabled. Omit to build from config. */
  llm?: LlmClient | null;
  scanner?: MalwareScanner;
  /** null = email disabled. Omit to build from config. */
  mailer?: Mailer | null;
}

function buildLlm(config: AppConfig): LlmClient | null {
  if (config.AI_PROVIDER === 'demo') return new DemoLlmClient();
  if (config.AI_PROVIDER !== 'anthropic') return null;
  return new ClaudeClient(config.ANTHROPIC_API_KEY ? { apiKey: config.ANTHROPIC_API_KEY } : {});
}

function buildScanner(config: AppConfig): MalwareScanner {
  if (config.MALWARE_SCANNER === 'clamd') return new ClamdScanner(config.CLAMD_HOST, config.CLAMD_PORT);
  // Production without a scanner is only allowed in review mode, and there uploads are refused (fail closed).
  return config.NODE_ENV === 'production' ? new RefusingScanner() : new NoopScanner();
}

@Module({})
class AppModule {
  static register(config: AppConfig, deps: AppDeps): DynamicModule {
    const db = deps.db ?? createDb(config.DATABASE_URL, config.DATABASE_POOL_MAX);
    const keys = deps.keys ?? new LocalKeyProvider(config.LOCAL_MASTER_KEYS ?? '');
    const llm = deps.llm !== undefined ? deps.llm : buildLlm(config);
    const scanner = deps.scanner ?? buildScanner(config);
    const mailer = deps.mailer !== undefined ? deps.mailer : config.SMTP_URL ? new SmtpMailer(config.SMTP_URL, config.MAIL_FROM) : null;
    return {
      module: AppModule,
      controllers: [
        HealthController, MetaController, QuestionController, SessionController, ApplicantController, AiController,
        StaffAuthController, InboxController, StudioController, ReviewTaskController, AdminController,
      ],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: DB, useValue: db },
        { provide: KEY_PROVIDER, useValue: keys },
        { provide: LLM, useValue: llm },
        { provide: MALWARE_SCANNER, useValue: scanner },
        { provide: MAILER, useValue: mailer },
        SessionService,
        RulesetService,
        ApplicantService,
        AiService,
        ResumeService,
        StaffAuthService,
        InboxService,
        StudioService,
        AdminService,
        SessionGuard,
        StaffGuard,
        DbLifecycle,
        { provide: APP_GUARD, useClass: OriginGuard },
      ],
    };
  }
}

export async function createApp(config: AppConfig, deps: AppDeps = {}): Promise<NestFastifyApplication> {
  const adapter = new FastifyAdapter({
    bodyLimit: 256 * 1024,
    // Hop count, never `true`: only the nearest N hops (our own proxies) are trusted, so a client-supplied
    // X-Forwarded-For entry can never become the rate-limit key. Same semantics as Fastify's numeric option.
    trustProxy: config.TRUST_PROXY > 0 ? (_addr: string, hop: number) => hop < config.TRUST_PROXY : false,
    requestIdHeader: false, // never trust client-supplied request ids
    genReqId: () => randomUUID(),
    logger:
      config.NODE_ENV === 'test'
        ? false
        : {
            level: 'info',
            // Personal data must never reach logs: no cookies, auth headers or bodies.
            redact: { paths: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'], remove: true },
          },
  });

  const app = await NestFactory.create<NestFastifyApplication>(AppModule.register(config, deps), adapter, {
    logger: config.NODE_ENV === 'test' ? false : ['error', 'warn', 'log'],
  });

  await app.register(fastifyHelmet, {
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'same-site' },
    hsts: { maxAge: 31_536_000, includeSubDomains: true, preload: true },
  });
  await app.register(fastifyCookie);
  await app.register(fastifyCors, {
    origin: config.ALLOWED_ORIGINS,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    maxAge: 600,
  });
  await app.register(fastifyRateLimit, {
    global: true,
    max: 120,
    timeWindow: '1 minute',
    ...(config.REDIS_URL ? { redis: new Redis(config.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false }) } : {}),
  });

  // Document uploads are raw bodies with a larger, route-specific size limit (all other routes keep 256 KB JSON).
  app
    .getHttpAdapter()
    .getInstance()
    .addContentTypeParser([...DOCUMENT_MIME_TYPES], { parseAs: 'buffer', bodyLimit: config.DOCUMENT_MAX_BYTES }, (_req, body, done) => done(null, body));

  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

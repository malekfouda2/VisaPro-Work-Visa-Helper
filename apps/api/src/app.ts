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
import { ApplicantService } from './modules/applicant.service';
import { ApplicantController, HealthController, MetaController, SessionController } from './modules/controllers';
import { OriginGuard, SessionGuard } from './security/guards';
import { SessionService } from './security/session.service';
import { ErrorFilter } from './security/validation';

class DbLifecycle implements OnApplicationShutdown {
  constructor(@Inject(DB) private readonly db: Db) {}
  async onApplicationShutdown() {
    await this.db.close();
  }
}

export interface AppDeps {
  db?: Db;
  keys?: KeyProvider;
}

@Module({})
class AppModule {
  static register(config: AppConfig, deps: AppDeps): DynamicModule {
    const db = deps.db ?? createDb(config.DATABASE_URL, config.DATABASE_POOL_MAX);
    const keys = deps.keys ?? new LocalKeyProvider(config.LOCAL_MASTER_KEYS ?? '');
    return {
      module: AppModule,
      controllers: [HealthController, MetaController, SessionController, ApplicantController],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: DB, useValue: db },
        { provide: KEY_PROVIDER, useValue: keys },
        SessionService,
        ApplicantService,
        SessionGuard,
        DbLifecycle,
        { provide: APP_GUARD, useClass: OriginGuard },
      ],
    };
  }
}

export async function createApp(config: AppConfig, deps: AppDeps = {}): Promise<NestFastifyApplication> {
  const adapter = new FastifyAdapter({
    bodyLimit: 256 * 1024,
    trustProxy: config.TRUST_PROXY,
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
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    maxAge: 600,
  });
  await app.register(fastifyRateLimit, {
    global: true,
    max: 120,
    timeWindow: '1 minute',
    ...(config.REDIS_URL ? { redis: new Redis(config.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false }) } : {}),
  });

  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

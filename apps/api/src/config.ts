import { z } from 'zod';

const bool = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true');

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    HOST: z.string().default('127.0.0.1'),
    DATABASE_URL: z.string().url(),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    REDIS_URL: z.string().url().optional(),
    KEY_PROVIDER: z.enum(['local']).default('local'),
    LOCAL_MASTER_KEYS: z.string().optional(),
    ALLOWED_ORIGINS: z
      .string()
      .default('')
      .transform((s) => s.split(',').map((o) => o.trim()).filter(Boolean)),
    COOKIE_SECURE: bool.default('true'),
    SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    /**
     * Number of reverse proxies in front of the API whose X-Forwarded-For entries are trusted (0 = none).
     * Behind the web app's /api rewrite plus one load balancer this is 2. A blanket "true" is refused:
     * it would trust a client-supplied X-Forwarded-For and let anyone dodge per-IP rate limits.
     */
    TRUST_PROXY: z
      .string()
      .default('0')
      .transform((v, ctx) => {
        if (v === 'false') return 0;
        if (!/^[0-5]$/.test(v)) {
          ctx.addIssue({ code: 'custom', message: 'expected a hop count 0-5 (number of trusted proxies), not true' });
          return z.NEVER;
        }
        return Number(v);
      }),
    /** 'disabled' keeps the app fully usable: forms + deterministic templates, no third-party AI calls. */
    AI_PROVIDER: z.enum(['anthropic', 'disabled']).default('disabled'),
    /** Optional: without it the Anthropic SDK resolves credentials itself (e.g. an `ant auth login` profile). */
    ANTHROPIC_API_KEY: z.string().optional(),
    MALWARE_SCANNER: z.enum(['clamd', 'none']).default('none'),
    CLAMD_HOST: z.string().default('127.0.0.1'),
    CLAMD_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
    DOCUMENT_MAX_BYTES: z.coerce.number().int().min(1024).max(20 * 1024 * 1024).default(10 * 1024 * 1024),
  })
  .superRefine((env, ctx) => {
    if (env.KEY_PROVIDER === 'local') {
      if (env.NODE_ENV === 'production') {
        ctx.addIssue({ code: 'custom', path: ['KEY_PROVIDER'], message: 'local key provider is not allowed in production; configure a KMS provider' });
      }
      if (!env.LOCAL_MASTER_KEYS) {
        ctx.addIssue({ code: 'custom', path: ['LOCAL_MASTER_KEYS'], message: 'required when KEY_PROVIDER=local' });
      }
    }
    if (env.NODE_ENV === 'production' && env.MALWARE_SCANNER === 'none') {
      ctx.addIssue({ code: 'custom', path: ['MALWARE_SCANNER'], message: 'document scanning is required in production' });
    }
    if (env.NODE_ENV === 'production' && !env.COOKIE_SECURE) {
      ctx.addIssue({ code: 'custom', path: ['COOKIE_SECURE'], message: 'must be true in production' });
    }
  });

export type AppConfig = z.infer<typeof EnvSchema>;

/** Fails fast with field names only — never echoes secret values. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration — ${fields}`);
  }
  return parsed.data;
}

export const CONFIG = Symbol('CONFIG');

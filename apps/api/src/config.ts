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
    TRUST_PROXY: bool.default('false'),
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

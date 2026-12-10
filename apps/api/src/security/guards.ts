import {
  createParamDecorator,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CONFIG, type AppConfig } from '../config';
import { SessionService, type ApplicantContext } from './session.service';

declare module 'fastify' {
  interface FastifyRequest {
    applicant?: ApplicantContext;
  }
}

/** `__Host-` prefix forces Secure, Path=/ and no Domain — prevents subdomain cookie injection. */
export function sessionCookieName(config: AppConfig): string {
  return config.COOKIE_SECURE ? '__Host-vp_session' : 'vp_session';
}

export function setSessionCookie(reply: FastifyReply, config: AppConfig, token: string, expiresAt: Date): void {
  reply.setCookie(sessionCookieName(config), token, {
    httpOnly: true,
    secure: config.COOKIE_SECURE,
    sameSite: 'strict',
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(reply: FastifyReply, config: AppConfig): void {
  reply.clearCookie(sessionCookieName(config), { path: '/', secure: config.COOKIE_SECURE, sameSite: 'strict', httpOnly: true });
}

/** Requires a valid applicant session cookie. */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<FastifyRequest>();
    const applicant = await this.sessions.resolve(req.cookies?.[sessionCookieName(this.config)]);
    if (!applicant) throw new UnauthorizedException({ error: 'session_required' });
    req.applicant = applicant;
    return true;
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence in depth (the session cookie is already SameSite=Strict):
 * state-changing requests that carry an Origin header must come from an allow-listed origin.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  constructor(@Inject(CONFIG) private readonly config: AppConfig) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<FastifyRequest>();
    if (SAFE_METHODS.has(req.method)) return true;
    const origin = req.headers.origin;
    if (origin === undefined) return true; // non-browser clients
    if (this.config.ALLOWED_ORIGINS.includes(origin)) return true;
    throw new ForbiddenException({ error: 'origin_not_allowed' });
  }
}

export const Applicant = createParamDecorator((_: unknown, ctx: ExecutionContext): ApplicantContext => {
  const applicant = ctx.switchToHttp().getRequest<FastifyRequest>().applicant;
  if (!applicant) throw new UnauthorizedException({ error: 'session_required' });
  return applicant;
});

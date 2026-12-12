import {
  createParamDecorator,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CONFIG, type AppConfig } from '../config';
import type { StaffRole } from '../db/db';
import { StaffAuthService, type StaffContext } from './staff-auth.service';

declare module 'fastify' {
  interface FastifyRequest {
    staff?: StaffContext;
  }
}

export function staffCookieName(config: AppConfig): string {
  return config.COOKIE_SECURE ? '__Host-vp_staff' : 'vp_staff';
}

export function setStaffCookie(reply: FastifyReply, config: AppConfig, token: string, expiresAt: Date) {
  // Strict: the console is only ever used first-party. The IdP redirect sets it; later same-site requests send it.
  reply.setCookie(staffCookieName(config), token, { httpOnly: true, secure: config.COOKIE_SECURE, sameSite: 'strict', path: '/', expires: expiresAt });
}

export function clearStaffCookie(reply: FastifyReply, config: AppConfig) {
  reply.clearCookie(staffCookieName(config), { path: '/', secure: config.COOKIE_SECURE, sameSite: 'strict', httpOnly: true });
}

const ROLES_KEY = 'staff_roles';
/** Any of these roles grants access. */
export const Roles = (...roles: StaffRole[]) => SetMetadata(ROLES_KEY, roles);

/** Requires a valid staff session, then (if @Roles is set) at least one listed role. */
@Injectable()
export class StaffGuard implements CanActivate {
  constructor(
    @Inject(StaffAuthService) private readonly auth: StaffAuthService,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<FastifyRequest>();
    const staff = await this.auth.resolve(req.cookies?.[staffCookieName(this.config)]);
    if (!staff) throw new UnauthorizedException({ error: 'staff_session_required' });
    req.staff = staff;
    const needed = this.reflector.getAllAndOverride<StaffRole[] | undefined>(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (needed?.length && !needed.some((r) => staff.roles.includes(r))) throw new ForbiddenException({ error: 'role_required', roles: needed });
    return true;
  }
}

export const Staff = createParamDecorator((_: unknown, ctx: ExecutionContext): StaffContext => {
  const staff = ctx.switchToHttp().getRequest<FastifyRequest>().staff;
  if (!staff) throw new UnauthorizedException({ error: 'staff_session_required' });
  return staff;
});

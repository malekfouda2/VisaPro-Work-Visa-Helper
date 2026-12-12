import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CONFIG, type AppConfig } from '../config';
import { STAFF_ROLES, type StaffRole } from '../db/db';
import { StudioService } from '../rules/studio.service';
import { ZodPipe } from '../security/validation';
import { AdminService } from './admin.service';
import { InboxService } from './inbox.service';
import { StaffAuthService, type StaffContext } from './staff-auth.service';
import { clearStaffCookie, Roles, setStaffCookie, Staff, staffCookieName, StaffGuard } from './staff.guards';

const Uuid = z.string().uuid();
const Role = z.enum(STAFF_ROLES as [StaffRole, ...StaffRole[]]);
const Note = z.string().trim().min(1).max(4000);
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const idPipe = new ZodPipe(Uuid);

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Staff sign-in. The callback answers with a same-site page so the Strict cookie is sent on the next request. */
@Controller('v1/staff/auth')
export class StaffAuthController {
  constructor(
    @Inject(StaffAuthService) private readonly auth: StaffAuthService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  @Get('login')
  @RouteConfig({ rateLimit: { max: 20, timeWindow: '1 minute' } })
  async login(@Query('returnTo') returnTo: string | undefined, @Res() reply: FastifyReply) {
    const url = await this.auth.beginLogin(typeof returnTo === 'string' ? returnTo : undefined);
    return reply.redirect(url.href, 302);
  }

  @Get('callback')
  @RouteConfig({ rateLimit: { max: 20, timeWindow: '1 minute' } })
  async callback(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?') + 1) : '';
    const out = await this.auth.completeLogin(query);
    const target = out.ok ? out.returnTo : `/admin/login?error=${out.reason}`;
    if (out.ok) setStaffCookie(reply, this.config, out.token, out.expiresAt);
    const safe = escapeHtml(target);
    return reply
      .header('cache-control', 'no-store')
      .header('referrer-policy', 'no-referrer') // the callback URL carries the one-time code
      .type('text/html; charset=utf-8')
      .send(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${safe}"><title>Signing in</title><a href="${safe}">Continue</a>`);
  }

  @Get('me')
  @UseGuards(StaffGuard)
  me(@Staff() s: StaffContext) {
    return { staffId: s.staffId, email: s.email, displayName: s.displayName, roles: s.roles, orgId: s.orgId, ssoEnabled: this.auth.enabled };
  }

  @Get('status')
  status() {
    return { ssoEnabled: this.auth.enabled };
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    const token = req.cookies?.[staffCookieName(this.config)];
    const staff = await this.auth.resolve(token).catch(() => null);
    await this.auth.logout(token, staff);
    clearStaffCookie(reply, this.config);
  }
}

const HandoffStatusBody = z.object({ status: z.enum(['accepted', 'closed']) }).strict();
const NoteBody = z.object({ body: Note }).strict();
const AssignBody = z.object({ orgId: Uuid }).strict();

@Controller('v1/staff/handoffs')
@UseGuards(StaffGuard)
export class InboxController {
  constructor(@Inject(InboxService) private readonly inbox: InboxService) {}

  @Get()
  @Roles('attorney', 'case_manager')
  list(@Staff() s: StaffContext, @Query('status') status?: string) {
    const st = z.enum(['submitted', 'accepted', 'closed', 'withdrawn']).optional().safeParse(status || undefined);
    return this.inbox.list(s, st.success ? st.data : undefined);
  }

  @Get('routing')
  @Roles('admin')
  routing(@Staff() s: StaffContext) {
    return this.inbox.adminList(s);
  }

  @Get(':id')
  @Roles('attorney', 'case_manager')
  get(@Staff() s: StaffContext, @Param('id', idPipe) id: string) {
    return this.inbox.get(s, id);
  }

  @Put(':id/status')
  @Roles('attorney', 'case_manager')
  status(@Staff() s: StaffContext, @Param('id', idPipe) id: string, @Body(new ZodPipe(HandoffStatusBody)) b: z.infer<typeof HandoffStatusBody>) {
    return this.inbox.setStatus(s, id, b.status);
  }

  @Post(':id/notes')
  @Roles('attorney', 'case_manager')
  note(@Staff() s: StaffContext, @Param('id', idPipe) id: string, @Body(new ZodPipe(NoteBody)) b: z.infer<typeof NoteBody>) {
    return this.inbox.addNote(s, id, b.body);
  }

  @Post(':id/brief')
  @Roles('attorney', 'case_manager')
  @RouteConfig({ rateLimit: { max: 10, timeWindow: '1 minute' } })
  brief(@Staff() s: StaffContext, @Param('id', idPipe) id: string) {
    return this.inbox.brief(s, id);
  }

  @Put(':id/org')
  @Roles('admin')
  assign(@Staff() s: StaffContext, @Param('id', idPipe) id: string, @Body(new ZodPipe(AssignBody)) b: z.infer<typeof AssignBody>) {
    return this.inbox.assign(s, id, b.orgId);
  }
}

const DraftBody = z.object({ basedOn: Uuid.nullable().default(null), changeNote: z.string().trim().max(2000).default('') }).strict();
const SaveBody = z.object({ content: z.unknown(), changeNote: z.string().trim().max(2000).optional() }).strict();
const ReviewBody = z.object({ note: z.string().trim().max(2000).default('') }).strict();
const ResolveBody = z.object({ status: z.enum(['resolved', 'dismissed']), note: z.string().trim().min(1).max(2000) }).strict();

@Controller('v1/staff/rulesets')
@UseGuards(StaffGuard)
@Roles('rule_editor', 'rule_approver', 'admin')
export class StudioController {
  constructor(@Inject(StudioService) private readonly studio: StudioService) {}

  @Get()
  list(@Staff() s: StaffContext) {
    return this.studio.list(s);
  }

  @Post()
  @Roles('rule_editor')
  create(@Staff() s: StaffContext, @Body(new ZodPipe(DraftBody)) b: z.infer<typeof DraftBody>) {
    return this.studio.createDraft(s, b.basedOn, b.changeNote);
  }

  @Get(':id')
  get(@Staff() s: StaffContext, @Param('id', idPipe) id: string) {
    return this.studio.get(s, id);
  }

  @Get(':id/diff')
  diff(@Staff() s: StaffContext, @Param('id', idPipe) id: string, @Query('against') against?: string) {
    const a = Uuid.optional().safeParse(against || undefined);
    return this.studio.diff(s, id, a.success ? a.data : undefined);
  }

  @Put(':id')
  @Roles('rule_editor')
  @RouteConfig({ rateLimit: { max: 30, timeWindow: '1 minute' } })
  save(@Staff() s: StaffContext, @Param('id', idPipe) id: string, @Body(new ZodPipe(SaveBody)) b: z.infer<typeof SaveBody>) {
    return this.studio.saveDraft(s, id, b.content, b.changeNote);
  }

  @Delete(':id')
  @Roles('rule_editor')
  remove(@Staff() s: StaffContext, @Param('id', idPipe) id: string) {
    return this.studio.deleteDraft(s, id);
  }

  @Post(':id/submit')
  @Roles('rule_editor')
  submit(@Staff() s: StaffContext, @Param('id', idPipe) id: string) {
    return this.studio.submit(s, id);
  }

  @Post(':id/withdraw')
  @Roles('rule_editor')
  withdraw(@Staff() s: StaffContext, @Param('id', idPipe) id: string) {
    return this.studio.withdraw(s, id);
  }

  @Post(':id/approve')
  @Roles('rule_approver')
  approve(@Staff() s: StaffContext, @Param('id', idPipe) id: string, @Body(new ZodPipe(ReviewBody)) b: z.infer<typeof ReviewBody>) {
    return this.studio.approve(s, id, b.note);
  }

  @Post(':id/reject')
  @Roles('rule_approver')
  reject(@Staff() s: StaffContext, @Param('id', idPipe) id: string, @Body(new ZodPipe(ReviewBody)) b: z.infer<typeof ReviewBody>) {
    return this.studio.reject(s, id, b.note);
  }

  @Post(':id/publish')
  @Roles('rule_approver', 'admin')
  publish(@Staff() s: StaffContext, @Param('id', idPipe) id: string) {
    return this.studio.publish(s, id);
  }
}

@Controller('v1/staff/review-tasks')
@UseGuards(StaffGuard)
@Roles('rule_editor', 'rule_approver', 'admin')
export class ReviewTaskController {
  constructor(@Inject(StudioService) private readonly studio: StudioService) {}

  @Get()
  list(@Staff() s: StaffContext, @Query('status') status?: string) {
    const st = z.enum(['open', 'resolved', 'dismissed']).default('open').safeParse(status || undefined);
    return this.studio.tasks(s, st.success ? st.data : 'open');
  }

  @Put(':id')
  resolve(@Staff() s: StaffContext, @Param('id', idPipe) id: string, @Body(new ZodPipe(ResolveBody)) b: z.infer<typeof ResolveBody>) {
    return this.studio.resolveTask(s, id, b.status, b.note);
  }
}

const StaffBody = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    displayName: z.string().trim().max(120).default(''),
    roles: z.array(Role).min(1).max(5),
    orgId: Uuid.nullable().default(null),
  })
  .strict();
const StaffPatch = z
  .object({ roles: z.array(Role).min(1).max(5).optional(), orgId: Uuid.nullable().optional(), disabled: z.boolean().optional(), displayName: z.string().trim().max(120).optional() })
  .strict();
const OrgBody = z.object({ name: z.string().trim().min(1).max(200) }).strict();

@Controller('v1/staff/admin')
@UseGuards(StaffGuard)
@Roles('admin')
export class AdminController {
  constructor(@Inject(AdminService) private readonly admin: AdminService) {}

  @Get('staff')
  staff(@Staff() s: StaffContext) {
    return this.admin.listStaff(s);
  }

  @Post('staff')
  createStaff(@Staff() s: StaffContext, @Body(new ZodPipe(StaffBody)) b: z.infer<typeof StaffBody>) {
    return this.admin.createStaff(s, b);
  }

  @Patch('staff/:id')
  updateStaff(@Staff() s: StaffContext, @Param('id', idPipe) id: string, @Body(new ZodPipe(StaffPatch)) b: z.infer<typeof StaffPatch>) {
    return this.admin.updateStaff(s, id, b);
  }

  @Get('orgs')
  orgs(@Staff() s: StaffContext) {
    return this.admin.listOrgs(s);
  }

  @Post('orgs')
  createOrg(@Staff() s: StaffContext, @Body(new ZodPipe(OrgBody)) b: z.infer<typeof OrgBody>) {
    return this.admin.createOrg(s, b.name);
  }

  @Get('analytics')
  analytics(@Staff() s: StaffContext, @Query('from') from?: string, @Query('to') to?: string) {
    const today = new Date().toISOString().slice(0, 10);
    const monthAgo = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    const f = IsoDate.safeParse(from);
    const t = IsoDate.safeParse(to);
    return this.admin.analytics(s, f.success ? f.data : monthAgo, t.success ? t.data : today);
  }

  @Get('audit')
  audit(@Staff() s: StaffContext, @Query('limit') limit?: string, @Query('before') before?: string) {
    const l = z.coerce.number().int().min(1).max(200).default(50).safeParse(limit || undefined);
    const b = z.coerce.number().int().positive().optional().safeParse(before || undefined);
    return this.admin.audit(s, l.success ? l.data : 50, b.success ? (b.data ?? null) : null);
  }
}

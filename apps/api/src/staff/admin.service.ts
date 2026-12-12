import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { StaffRole } from '../db/db';
import { audit } from '../security/audit';
import { StaffAuthService, type StaffContext } from './staff-auth.service';

export interface StaffInput {
  email: string;
  displayName: string;
  roles: StaffRole[];
  orgId: string | null;
}

function dbError(e: unknown): never {
  const msg = e instanceof Error ? e.message : '';
  if (msg.includes('staff_users_email_key')) throw new ConflictException({ error: 'email_exists' });
  if (msg.includes('staff_users_check') || msg.includes('violates check constraint')) throw new ConflictException({ error: 'firm_required_for_role' });
  if (msg.includes('foreign key')) throw new NotFoundException({ error: 'org_not_found' });
  throw e;
}

/** Admin-only: staff accounts, firms, analytics (aggregates only) and the audit trail. */
@Injectable()
export class AdminService {
  constructor(@Inject(StaffAuthService) private readonly auth: StaffAuthService) {}

  listStaff(s: StaffContext) {
    return this.auth.scope(s, (tx) => tx`
      SELECT u.id, u.email, u.display_name AS "displayName", u.roles, u.org_id AS "orgId", o.name AS "orgName",
             (u.oidc_subject IS NOT NULL) AS "linked", u.disabled_at AS "disabledAt", u.last_login_at AS "lastLoginAt"
        FROM staff_users u LEFT JOIN orgs o ON o.id = u.org_id ORDER BY u.email`);
  }

  async createStaff(s: StaffContext, input: StaffInput) {
    return this.auth.scope(s, async (tx) => {
      try {
        const [row] = await tx<{ id: string }[]>`
          INSERT INTO staff_users (email, display_name, roles, org_id)
          VALUES (${input.email.toLowerCase()}, ${input.displayName}, ${input.roles}, ${input.orgId}) RETURNING id`;
        await audit(tx, { actorType: 'staff', actorId: s.staffId, action: 'staff.create', entity: 'staff', entityId: row!.id, metadata: { roles: input.roles.join(','), orgId: input.orgId } });
        return { id: row!.id };
      } catch (e) {
        dbError(e);
      }
    });
  }

  async updateStaff(s: StaffContext, id: string, patch: { roles?: StaffRole[]; orgId?: string | null; disabled?: boolean; displayName?: string }) {
    return this.auth.scope(s, async (tx) => {
      if (id === s.staffId && (patch.disabled || (patch.roles && !patch.roles.includes('admin')))) {
        throw new ConflictException({ error: 'cannot_remove_own_admin' }); // avoid locking the last admin out by accident
      }
      try {
        const rows = await tx`
          UPDATE staff_users SET
            roles = coalesce(${patch.roles ?? null}::text[], roles),
            org_id = ${patch.orgId === undefined ? tx`org_id` : tx`${patch.orgId}`},
            display_name = coalesce(${patch.displayName ?? null}, display_name),
            disabled_at = ${patch.disabled === undefined ? tx`disabled_at` : patch.disabled ? tx`coalesce(disabled_at, now())` : tx`NULL`}
          WHERE id = ${id} RETURNING id`;
        if (rows.length === 0) throw new NotFoundException({ error: 'staff_not_found' });
      } catch (e) {
        if (e instanceof NotFoundException) throw e;
        dbError(e);
      }
      await audit(tx, { actorType: 'staff', actorId: s.staffId, action: 'staff.update', entity: 'staff', entityId: id, metadata: { roles: patch.roles?.join(',') ?? null, orgId: patch.orgId ?? null, disabled: patch.disabled ?? null } });
      return { id };
    });
  }

  listOrgs(s: StaffContext) {
    return this.auth.scope(s, (tx) => tx`SELECT id, name, created_at AS "createdAt" FROM orgs ORDER BY name`);
  }

  async createOrg(s: StaffContext, name: string) {
    return this.auth.scope(s, async (tx) => {
      const [row] = await tx<{ id: string }[]>`INSERT INTO orgs (name) VALUES (${name}) RETURNING id`;
      await audit(tx, { actorType: 'staff', actorId: s.staffId, action: 'org.create', entity: 'org', entityId: row!.id });
      return { id: row!.id, name };
    });
  }

  async analytics(s: StaffContext, from: string, to: string) {
    return this.auth.scope(s, async (tx) => {
      const [row] = await tx<{ r: unknown }[]>`SELECT analytics_summary(${from}::date, ${to}::date) AS r`;
      return row!.r;
    });
  }

  audit(s: StaffContext, limit: number, before: number | null) {
    return this.auth.scope(s, (tx) => tx`
      SELECT id::text, at, actor_type AS "actorType", actor_id AS "actorId", action, entity, entity_id AS "entityId", metadata
        FROM audit_recent(${limit}, ${before}::bigint)`);
  }
}

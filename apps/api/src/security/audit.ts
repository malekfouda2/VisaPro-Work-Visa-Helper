import type { Tx } from '../db/db';

export interface AuditEvent {
  actorType: 'applicant' | 'attorney' | 'admin' | 'system' | 'staff';
  actorId?: string | null;
  action: string;
  entity?: string;
  entityId?: string;
  /** Must never contain personal data — ids, counts, versions and statuses only. */
  metadata?: Record<string, string | number | boolean | null>;
}

/** Writes to the append-only audit log inside the caller's transaction (atomic with the audited action). */
export async function audit(tx: Tx, e: AuditEvent): Promise<void> {
  await tx`
    INSERT INTO audit_log (actor_type, actor_id, action, entity, entity_id, metadata)
    VALUES (${e.actorType}, ${e.actorId ?? null}, ${e.action}, ${e.entity ?? null}, ${e.entityId ?? null},
            ${tx.json(e.metadata ?? {})})`;
}

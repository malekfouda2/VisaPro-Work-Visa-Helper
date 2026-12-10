import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { CONFIG, type AppConfig } from '../config';
import { KEY_PROVIDER, newDataKey, type KeyProvider } from '../crypto/envelope';
import { DB, type Db } from '../db/db';
import { audit } from './audit';

export interface ApplicantContext {
  sessionId: string;
  dek: Buffer;
  expiresAt: Date;
}

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url

export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

@Injectable()
export class SessionService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(KEY_PROVIDER) private readonly keys: KeyProvider,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  private expiry(): Date {
    return new Date(Date.now() + this.config.SESSION_TTL_DAYS * 86_400_000);
  }

  /** Creates an anonymous session. The raw token is returned once (for the cookie) and never stored. */
  async create(locale = 'en'): Promise<{ token: string; sessionId: string; expiresAt: Date }> {
    const token = randomBytes(32).toString('base64url');
    const sessionId = randomUUID();
    const { wrapped, keyId } = await this.keys.wrap(newDataKey());
    const expiresAt = this.expiry();
    await this.db.withScope({ sessionId, role: 'applicant' }, async (tx) => {
      await tx`
        INSERT INTO anonymous_sessions (id, token_hash, dek_wrapped, key_id, locale, expires_at)
        VALUES (${sessionId}, ${hashToken(token)}, ${wrapped}, ${keyId}, ${locale}, ${expiresAt})`;
      await audit(tx, { actorType: 'applicant', actorId: sessionId, action: 'session.create', entity: 'session', entityId: sessionId });
    });
    return { token, sessionId, expiresAt };
  }

  /** Resolves a cookie token to a session and its unwrapped data key; slides expiry on activity. */
  async resolve(token: string | undefined): Promise<ApplicantContext | null> {
    if (!token || !TOKEN_RE.test(token)) return null;
    const rows = await this.db.sql<{ id: string; dek_wrapped: Buffer; key_id: string; expires_at: Date }[]>`
      SELECT id, dek_wrapped, key_id, expires_at FROM resolve_session(${hashToken(token)})`;
    const row = rows[0];
    if (!row) return null;
    const dek = await this.keys.unwrap(row.dek_wrapped, row.key_id);
    let expiresAt = row.expires_at;
    // Sliding retention window; refresh at most about once a day to limit writes.
    if (expiresAt.getTime() - Date.now() < (this.config.SESSION_TTL_DAYS - 1) * 86_400_000) {
      expiresAt = this.expiry();
      await this.db.withScope({ sessionId: row.id, role: 'applicant' }, (tx) =>
        tx`UPDATE anonymous_sessions SET last_seen_at = now(), expires_at = ${expiresAt} WHERE id = ${row.id}`,
      );
    }
    return { sessionId: row.id, dek, expiresAt };
  }

  /** Right to erasure: deletes the session; all applicant data cascades and the wrapped key is destroyed. */
  async destroy(sessionId: string): Promise<void> {
    await this.db.withScope({ sessionId, role: 'applicant' }, async (tx) => {
      await tx`DELETE FROM anonymous_sessions WHERE id = ${sessionId}`;
      await audit(tx, { actorType: 'applicant', actorId: sessionId, action: 'session.delete', entity: 'session', entityId: sessionId });
    });
  }
}

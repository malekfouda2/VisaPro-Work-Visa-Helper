import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { CONFIG, type AppConfig } from '../config';
import { DB, type Db } from '../db/db';
import { audit } from '../security/audit';
import { hashToken, type ApplicantContext } from '../security/session.service';

export const MAILER = Symbol('MAILER');
export interface Mailer {
  send(msg: { to: string; subject: string; text: string }): Promise<void>;
}

export class SmtpMailer implements Mailer {
  private readonly t: Transporter;
  constructor(url: string, private readonly from: string) {
    this.t = createTransport(url);
  }
  async send(msg: { to: string; subject: string; text: string }) {
    await this.t.sendMail({ from: this.from, ...msg });
  }
}

const COPY: Record<string, { subject: string; body: (link: string, hours: number) => string }> = {
  en: {
    subject: 'Your VisaPath screening link',
    body: (link, h) =>
      `Use this link to continue your screening on another device or later:\n\n${link}\n\nIt works once and expires in ${h} hours. If you did not ask for it, ignore this email; nobody can see your answers without the link.`,
  },
};

/**
 * Save & resume by email. The address is used once to send the link and is never stored or logged; only a
 * hash of the single-use token is kept. Opening the link moves the session to the new browser.
 */
@Injectable()
export class ResumeService {
  private readonly log = new Logger('Resume');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(MAILER) private readonly mailer: Mailer | null,
  ) {}

  get enabled() {
    return this.mailer !== null;
  }

  async sendLink(a: ApplicantContext, email: string, locale: string): Promise<void> {
    if (!this.mailer) throw new ServiceUnavailableException({ error: 'email_unavailable' });
    const token = randomBytes(32).toString('base64url');
    const hours = this.config.RESUME_LINK_HOURS;
    await this.db.withScope({ sessionId: a.sessionId, role: 'applicant' }, async (tx) => {
      const [recent] = await tx<{ n: number }[]>`
        SELECT count(*)::int AS n FROM resume_tokens WHERE created_at > now() - interval '1 hour'`;
      if ((recent?.n ?? 0) >= 5) throw new ServiceUnavailableException({ error: 'too_many_links' });
      await tx`
        INSERT INTO resume_tokens (session_id, token_hash, expires_at)
        VALUES (${a.sessionId}, ${hashToken(token)}, now() + ${`${hours} hours`}::interval)`;
      await audit(tx, { actorType: 'applicant', actorId: a.sessionId, action: 'session.resume_link', entity: 'session', entityId: a.sessionId });
    });
    const lang = locale.split('-')[0] ?? 'en';
    const copy = COPY[lang] ?? COPY.en!;
    // Token in the fragment: never sent to servers in Referer or logs; the page posts it to the API.
    const link = `${this.config.APP_PUBLIC_URL}/${lang}/resume#${token}`;
    try {
      await this.mailer.send({ to: email, subject: copy.subject, text: copy.body(link, hours) });
    } catch (e) {
      this.log.error(`resume email failed: ${e instanceof Error ? e.name : 'error'}`);
      throw new ServiceUnavailableException({ error: 'email_unavailable' });
    }
  }

  /** Returns the new cookie token, or null if the link is invalid, used or expired. */
  async consume(linkToken: string): Promise<{ token: string; expiresAt: Date } | null> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(linkToken)) return null;
    const token = randomBytes(32).toString('base64url');
    const ttl = `${this.config.SESSION_TTL_DAYS} days`;
    const [row] = await this.db.sql<{ sid: string | null }[]>`
      SELECT consume_resume_token(${hashToken(linkToken)}, ${hashToken(token)}, ${ttl}::interval) AS sid`;
    if (!row?.sid) return null;
    return { token, expiresAt: new Date(Date.now() + this.config.SESSION_TTL_DAYS * 86_400_000) };
  }
}

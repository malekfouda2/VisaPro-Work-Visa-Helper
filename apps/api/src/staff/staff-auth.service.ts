import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import * as oidc from 'openid-client';
import { CONFIG, type AppConfig } from '../config';
import { DB, type Db, type StaffRole, type Tx } from '../db/db';
import { audit } from '../security/audit';

export interface StaffContext {
  sessionId: string;
  staffId: string;
  email: string;
  displayName: string;
  roles: StaffRole[];
  orgId: string | null;
}

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const RETURN_TO_RE = /^\/admin(\/[A-Za-z0-9/_?=&-]*)?$/;
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest();

export type CallbackOutcome =
  | { ok: true; token: string; returnTo: string; expiresAt: Date }
  | { ok: false; reason: 'invalid_state' | 'mfa_required' | 'not_authorized' | 'sign_in_failed' };

/**
 * Staff sign-in with OpenID Connect (authorization code + PKCE + nonce). Staff accounts are provisioned by an admin;
 * SSO only proves who someone is. MFA is enforced from the ID token's `amr` claim.
 */
@Injectable()
export class StaffAuthService {
  private readonly log = new Logger('StaffAuth');
  private oidcConfig: Promise<oidc.Configuration> | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  get enabled(): boolean {
    return !!this.config.OIDC_ISSUER;
  }

  private client(): Promise<oidc.Configuration> {
    if (!this.enabled) throw new ServiceUnavailableException({ error: 'staff_sign_in_not_configured' });
    this.oidcConfig ??= oidc
      .discovery(
        new URL(this.config.OIDC_ISSUER!),
        this.config.OIDC_CLIENT_ID!,
        undefined,
        oidc.ClientSecretPost(this.config.OIDC_CLIENT_SECRET!),
        this.config.OIDC_ALLOW_INSECURE ? { execute: [oidc.allowInsecureRequests] } : undefined,
      )
      .catch((e) => {
        this.oidcConfig = null; // retry discovery next time
        this.log.error(`OIDC discovery failed: ${e instanceof Error ? e.message : String(e)}`);
        throw new ServiceUnavailableException({ error: 'identity_provider_unavailable' });
      });
    return this.oidcConfig;
  }

  /** Builds the identity-provider URL and remembers state, nonce and PKCE verifier server-side (single use, 10 min). */
  async beginLogin(returnTo: string | undefined): Promise<URL> {
    const config = await this.client();
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const verifier = oidc.randomPKCECodeVerifier();
    const target = returnTo && RETURN_TO_RE.test(returnTo) ? returnTo : '/admin';
    await this.db.sql`SELECT oidc_state_create(${sha256(state)}, ${nonce}, ${verifier}, ${target})`;
    return oidc.buildAuthorizationUrl(config, {
      redirect_uri: this.config.OIDC_REDIRECT_URI!,
      scope: 'openid email profile',
      response_type: 'code',
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      state,
      nonce,
    });
  }

  /** Completes the code flow. `query` is the raw callback query string, applied to the configured redirect URI. */
  async completeLogin(query: string): Promise<CallbackOutcome> {
    const params = new URLSearchParams(query);
    const state = params.get('state');
    if (!state) return { ok: false, reason: 'invalid_state' };
    const [pending] = await this.db.sql<{ nonce: string; code_verifier: string; return_to: string }[]>`
      SELECT nonce, code_verifier, return_to FROM oidc_state_consume(${sha256(state)})`;
    if (!pending) return { ok: false, reason: 'invalid_state' };

    let claims: oidc.IDToken | undefined;
    try {
      const config = await this.client();
      const callbackUrl = new URL(this.config.OIDC_REDIRECT_URI!);
      callbackUrl.search = params.toString();
      const tokens = await oidc.authorizationCodeGrant(config, callbackUrl, {
        pkceCodeVerifier: pending.code_verifier,
        expectedState: state,
        expectedNonce: pending.nonce,
        idTokenExpected: true,
      });
      claims = tokens.claims();
    } catch (e) {
      this.log.warn(`staff sign-in failed: ${e instanceof Error ? e.name : 'error'}`);
      return { ok: false, reason: 'sign_in_failed' };
    }
    if (!claims?.sub || !claims.iss) return { ok: false, reason: 'sign_in_failed' };

    const amr = Array.isArray(claims.amr) ? claims.amr.filter((x): x is string => typeof x === 'string') : [];
    const required = this.config.OIDC_REQUIRED_AMR.split(',').map((s) => s.trim()).filter(Boolean);
    if (required.length > 0 && !amr.some((m) => required.includes(m))) {
      await this.db.withScope({ role: 'system', roles: [] }, (tx) =>
        audit(tx, { actorType: 'system', action: 'staff.login_denied_mfa', metadata: { amr: amr.join(',').slice(0, 60) } }),
      );
      return { ok: false, reason: 'mfa_required' };
    }

    const token = randomBytes(32).toString('base64url');
    const email = typeof claims.email === 'string' ? claims.email : '';
    const rows = await this.db.sql<{ staff_id: string }[]>`
      SELECT staff_id FROM staff_login(${claims.iss}, ${claims.sub}, ${email}, ${claims.email_verified === true},
                                       ${sha256(token)}, ${`${this.config.STAFF_SESSION_HOURS} hours`}::interval, ${amr})`;
    if (!rows[0]) return { ok: false, reason: 'not_authorized' };
    return { ok: true, token, returnTo: pending.return_to, expiresAt: new Date(Date.now() + this.config.STAFF_SESSION_HOURS * 3_600_000) };
  }

  async resolve(token: string | undefined): Promise<StaffContext | null> {
    if (!token || !TOKEN_RE.test(token)) return null;
    const rows = await this.db.sql<{ session_id: string; staff_id: string; email: string; display_name: string; roles: StaffRole[]; org_id: string | null }[]>`
      SELECT session_id, staff_id, email, display_name, roles, org_id
        FROM resolve_staff_session(${sha256(token)}, ${`${this.config.STAFF_IDLE_MINUTES} minutes`}::interval)`;
    const r = rows[0];
    return r ? { sessionId: r.session_id, staffId: r.staff_id, email: r.email, displayName: r.display_name, roles: r.roles, orgId: r.org_id } : null;
  }

  async logout(token: string | undefined, staff: StaffContext | null): Promise<void> {
    if (!token || !TOKEN_RE.test(token)) return;
    await this.db.sql`SELECT end_staff_session(${sha256(token)})`;
    if (staff) await this.scope(staff, (tx) => audit(tx, { actorType: 'staff', actorId: staff.staffId, action: 'staff.logout' }));
  }

  scope<T>(s: StaffContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.withScope({ role: 'staff', roles: s.roles, staffId: s.staffId, orgId: s.orgId ?? undefined }, fn);
  }
}

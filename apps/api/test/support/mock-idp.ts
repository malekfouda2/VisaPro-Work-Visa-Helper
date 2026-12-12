/**
 * Minimal OpenID Connect provider for tests and local development only. It implements discovery, JWKS,
 * authorization code + PKCE (S256), client_secret_post and RS256 ID tokens with nonce and amr.
 * The authorize page lists configured users as buttons ("sign in as"). Never deploy this.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';

export interface MockUser {
  sub: string;
  email: string;
  name?: string;
  emailVerified?: boolean;
  amr?: string[];
}

export interface MockIdp {
  issuer: string;
  close(): Promise<void>;
  /** Test helper: completes the authorize step for `sub` and returns the redirect URL (callback with code+state). */
  approve(authorizeUrl: string, sub: string): Promise<string>;
}

interface Pending {
  clientId: string;
  redirectUri: string;
  challenge: string;
  nonce: string;
  sub: string;
  expires: number;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function body(req: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

export async function startMockIdp(opts: { port: number; clientId: string; clientSecret: string; users: MockUser[]; host?: string }): Promise<MockIdp> {
  const host = opts.host ?? '127.0.0.1';
  const issuer = `http://${host}:${opts.port}`;
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: 'mock-1', alg: 'RS256', use: 'sig' };
  const codes = new Map<string, Pending>();

  const json = (res: ServerResponse, status: number, data: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(data));
  };

  function issueCode(q: URLSearchParams, sub: string): string | null {
    if (q.get('client_id') !== opts.clientId || q.get('response_type') !== 'code' || q.get('code_challenge_method') !== 'S256') return null;
    if (!opts.users.some((u) => u.sub === sub)) return null;
    const code = randomBytes(24).toString('base64url');
    codes.set(code, {
      clientId: opts.clientId,
      redirectUri: q.get('redirect_uri') ?? '',
      challenge: q.get('code_challenge') ?? '',
      nonce: q.get('nonce') ?? '',
      sub,
      expires: Date.now() + 60_000,
    });
    const back = new URL(q.get('redirect_uri') ?? '');
    back.searchParams.set('code', code);
    if (q.get('state')) back.searchParams.set('state', q.get('state')!);
    back.searchParams.set('iss', issuer);
    return back.href;
  }

  const server: Server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', issuer);
      if (url.pathname === '/.well-known/openid-configuration') {
        return json(res, 200, {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['client_secret_post'],
          authorization_response_iss_parameter_supported: true,
        });
      }
      if (url.pathname === '/jwks') return json(res, 200, { keys: [jwk] });
      if (url.pathname === '/authorize' && req.method === 'GET') {
        const q = url.searchParams;
        const buttons = opts.users
          .map((u) => `<button name="sub" value="${esc(u.sub)}">Sign in as ${esc(u.name ?? u.email)} (${esc((u.amr ?? []).join(',') || 'no MFA')})</button>`)
          .join('<br>');
        const hidden = [...q.entries()].map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(`<!doctype html><title>Mock identity provider</title><h1>Mock identity provider</h1><form method="post" action="/authorize">${hidden}${buttons}</form>`);
      }
      if (url.pathname === '/authorize' && req.method === 'POST') {
        const form = await body(req);
        const target = issueCode(form, form.get('sub') ?? '');
        if (!target) return json(res, 400, { error: 'invalid_request' });
        res.writeHead(302, { location: target });
        return res.end();
      }
      if (url.pathname === '/token' && req.method === 'POST') {
        const form = await body(req);
        if (form.get('client_id') !== opts.clientId || form.get('client_secret') !== opts.clientSecret) return json(res, 401, { error: 'invalid_client' });
        const p = codes.get(form.get('code') ?? '');
        codes.delete(form.get('code') ?? '');
        if (!p || p.expires < Date.now() || p.redirectUri !== form.get('redirect_uri')) return json(res, 400, { error: 'invalid_grant' });
        const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
        if (challenge !== p.challenge) return json(res, 400, { error: 'invalid_grant', error_description: 'pkce' });
        const u = opts.users.find((x) => x.sub === p.sub)!;
        const idToken = await new SignJWT({ email: u.email, email_verified: u.emailVerified ?? true, name: u.name, nonce: p.nonce, amr: u.amr ?? [] })
          .setProtectedHeader({ alg: 'RS256', kid: 'mock-1' })
          .setIssuer(issuer)
          .setSubject(u.sub)
          .setAudience(opts.clientId)
          .setIssuedAt()
          .setExpirationTime('5m')
          .sign(privateKey);
        return json(res, 200, { access_token: randomBytes(16).toString('hex'), token_type: 'Bearer', expires_in: 300, id_token: idToken });
      }
      json(res, 404, { error: 'not_found' });
    } catch {
      json(res, 500, { error: 'server_error' });
    }
  });

  await new Promise<void>((resolve) => server.listen(opts.port, host, resolve));
  return {
    issuer,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    async approve(authorizeUrl: string, sub: string) {
      const q = new URL(authorizeUrl).searchParams;
      const target = issueCode(q, sub);
      if (!target) throw new Error('mock idp rejected the authorize request');
      return target;
    },
  };
}

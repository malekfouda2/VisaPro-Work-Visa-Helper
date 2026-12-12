import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sniffMime } from '../../src/documents/scanner';
import { loadConfig } from '../../src/config';
import { decryptJson, encryptJson, LocalKeyProvider, newDataKey } from '../../src/crypto/envelope';
import { hashToken } from '../../src/security/session.service';

const key = () => randomBytes(32).toString('base64');

describe('envelope encryption', () => {
  it('round-trips JSON with matching AAD', () => {
    const dek = newDataKey();
    const blob = encryptJson(dek, { citizenships: ['EG'] }, 'applicant_profiles:s1:1');
    expect(decryptJson(dek, blob, 'applicant_profiles:s1:1')).toEqual({ citizenships: ['EG'] });
  });

  it('does not contain plaintext and uses a fresh IV each time', () => {
    const dek = newDataKey();
    const a = encryptJson(dek, { name: 'Sensitive Value' }, 'x');
    const b = encryptJson(dek, { name: 'Sensitive Value' }, 'x');
    expect(a.toString('latin1')).not.toContain('Sensitive');
    expect(a.equals(b)).toBe(false);
  });

  it('rejects ciphertext moved to another row (AAD mismatch)', () => {
    const dek = newDataKey();
    const blob = encryptJson(dek, { a: 1 }, 'applicant_profiles:s1:1');
    expect(() => decryptJson(dek, blob, 'applicant_profiles:s2:1')).toThrow();
  });

  it('rejects tampered ciphertext and wrong keys', () => {
    const dek = newDataKey();
    const blob = encryptJson(dek, { a: 1 }, 'x');
    const tampered = Buffer.from(blob);
    tampered[tampered.length - 1]! ^= 0xff;
    expect(() => decryptJson(dek, tampered, 'x')).toThrow();
    expect(() => decryptJson(newDataKey(), blob, 'x')).toThrow();
  });

  it('supports key rotation: new key wraps, old key still unwraps', async () => {
    const oldProvider = new LocalKeyProvider(`k1:${key()}`);
    const dek = newDataKey();
    const { wrapped, keyId } = await oldProvider.wrap(dek);
    const k1 = `k1:${(oldProvider as unknown as { keys: Map<string, Buffer> }).keys.get('k1')!.toString('base64')}`;
    const rotated = new LocalKeyProvider(`k2:${key()},${k1}`);
    expect(rotated.activeKeyId).toBe('k2');
    expect((await rotated.unwrap(wrapped, keyId)).equals(dek)).toBe(true);
  });

  it('rejects malformed master key specs', () => {
    expect(() => new LocalKeyProvider('')).toThrow();
    expect(() => new LocalKeyProvider('k1:short')).toThrow();
    expect(() => new LocalKeyProvider(`bad id!:${key()}`)).toThrow();
  });
});

describe('session tokens', () => {
  it('stores only a 32-byte SHA-256 hash', () => {
    expect(hashToken('a'.repeat(43))).toHaveLength(32);
  });
});

describe('configuration', () => {
  const base = { DATABASE_URL: 'postgres://u:p@localhost/db', LOCAL_MASTER_KEYS: `k1:${key()}` };

  it('loads valid development config', () => {
    expect(loadConfig({ ...base }).KEY_PROVIDER).toBe('local');
  });

  it('trusts proxies by hop count only; a blanket "true" is refused (X-Forwarded-For spoofing)', () => {
    expect(loadConfig({ ...base }).TRUST_PROXY).toBe(0);
    expect(loadConfig({ ...base, TRUST_PROXY: 'false' }).TRUST_PROXY).toBe(0);
    expect(loadConfig({ ...base, TRUST_PROXY: '2' }).TRUST_PROXY).toBe(2);
    expect(() => loadConfig({ ...base, TRUST_PROXY: 'true' })).toThrow(/TRUST_PROXY/);
    expect(() => loadConfig({ ...base, TRUST_PROXY: '9' })).toThrow(/TRUST_PROXY/);
  });

  it('refuses the local key provider in production', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/KEY_PROVIDER/);
  });

  it('refuses to accept documents without malware scanning in production', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', MALWARE_SCANNER: 'none' })).toThrow(/MALWARE_SCANNER/);
  });

  it('review mode relaxes only the key provider, demo AI and scanner checks', () => {
    const review = { ...base, NODE_ENV: 'production', REVIEW_MODE: 'true', AI_PROVIDER: 'demo', MALWARE_SCANNER: 'none', APP_PUBLIC_URL: 'https://review.example' };
    expect(loadConfig(review).REVIEW_MODE).toBe(true);
    expect(() => loadConfig({ ...review, REVIEW_MODE: 'false' })).toThrow(/KEY_PROVIDER/);
    expect(() => loadConfig({ ...review, COOKIE_SECURE: 'false' })).toThrow(/COOKIE_SECURE/);
    expect(() => loadConfig({ ...review, APP_PUBLIC_URL: 'http://review.example' })).toThrow(/APP_PUBLIC_URL/);
    expect(() => loadConfig({ ...review, OIDC_REQUIRED_AMR: ' ' })).toThrow(/OIDC_REQUIRED_AMR/);
  });

  it('keeps AI off unless explicitly enabled', () => {
    expect(loadConfig(base).AI_PROVIDER).toBe('disabled');
  });

  it('refuses insecure cookies in production', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', COOKIE_SECURE: 'false' })).toThrow(/COOKIE_SECURE/);
  });

  it('never echoes secret values in errors', () => {
    const secret = 'super-secret-value';
    try {
      loadConfig({ DATABASE_URL: secret, LOCAL_MASTER_KEYS: secret });
    } catch (e) {
      expect(String(e)).not.toContain(secret);
    }
  });
});

describe('document type sniffing', () => {
  it('decides type by magic bytes, not by name or header', () => {
    expect(sniffMime(Buffer.from('%PDF-1.7 rest'))).toBe('application/pdf');
    expect(sniffMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffMime(Buffer.from('MZ\x90\x00 windows exe'))).toBeNull();
    expect(sniffMime(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
    expect(sniffMime(Buffer.alloc(0))).toBeNull();
  });
});

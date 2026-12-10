import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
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

  it('refuses the local key provider in production', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/KEY_PROVIDER/);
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

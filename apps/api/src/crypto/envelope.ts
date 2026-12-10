import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Envelope encryption.
 *  - Each applicant session has its own random 256-bit data key (DEK).
 *  - The DEK is stored only in wrapped form (encrypted by a key-encryption key held in KMS / master key).
 *  - Fields are AES-256-GCM encrypted with the DEK and bound to their location via AAD
 *    (e.g. "applicant_profiles:<session>:<version>"), so ciphertext cannot be swapped between rows.
 *  - Deleting the session row deletes the wrapped DEK → crypto-shredding of any leftover copies (backups).
 */

const FORMAT_V1 = 0x01;
const IV_LEN = 12;
const TAG_LEN = 16;

export interface KeyProvider {
  /** Key id used to wrap new DEKs (stored alongside the wrapped DEK for rotation). */
  readonly activeKeyId: string;
  wrap(dek: Buffer): Promise<{ wrapped: Buffer; keyId: string }>;
  unwrap(wrapped: Buffer, keyId: string): Promise<Buffer>;
}

export const KEY_PROVIDER = Symbol('KEY_PROVIDER');

function seal(key: Buffer, plaintext: Buffer, aad: string): Buffer {
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([Buffer.from([FORMAT_V1]), iv, cipher.getAuthTag(), ct]);
}

function open(key: Buffer, blob: Buffer, aad: string): Buffer {
  if (blob.length < 1 + IV_LEN + TAG_LEN || blob[0] !== FORMAT_V1) throw new Error('ciphertext: unsupported format');
  const iv = blob.subarray(1, 1 + IV_LEN);
  const tag = blob.subarray(1 + IV_LEN, 1 + IV_LEN + TAG_LEN);
  const ct = blob.subarray(1 + IV_LEN + TAG_LEN);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

export function newDataKey(): Buffer {
  return randomBytes(32);
}

export function encryptJson(dek: Buffer, value: unknown, aad: string): Buffer {
  return seal(dek, Buffer.from(JSON.stringify(value), 'utf8'), aad);
}

export function decryptJson<T = unknown>(dek: Buffer, blob: Buffer, aad: string): T {
  return JSON.parse(open(dek, blob, aad).toString('utf8')) as T;
}

/**
 * Development key provider: master keys from env (`keyId:base64,...`). First key is active; older keys
 * remain for unwrapping during rotation. Production must use a KMS-backed provider (AWS KMS / GCP KMS / Vault).
 */
export class LocalKeyProvider implements KeyProvider {
  private readonly keys: Map<string, Buffer>;
  readonly activeKeyId: string;

  constructor(spec: string) {
    const entries = spec.split(',').map((s) => s.trim()).filter(Boolean).map((pair) => {
      const idx = pair.indexOf(':');
      if (idx <= 0) throw new Error('LOCAL_MASTER_KEYS: expected keyId:base64');
      const id = pair.slice(0, idx);
      const key = Buffer.from(pair.slice(idx + 1), 'base64');
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) throw new Error('LOCAL_MASTER_KEYS: invalid key id');
      if (key.length !== 32) throw new Error(`LOCAL_MASTER_KEYS: key ${id} must be 32 bytes`);
      return [id, key] as const;
    });
    if (entries.length === 0) throw new Error('LOCAL_MASTER_KEYS: no keys');
    this.keys = new Map(entries);
    this.activeKeyId = entries[0]![0];
  }

  async wrap(dek: Buffer) {
    const kek = this.keys.get(this.activeKeyId)!;
    return { wrapped: seal(kek, dek, `dek:${this.activeKeyId}`), keyId: this.activeKeyId };
  }

  async unwrap(wrapped: Buffer, keyId: string) {
    const kek = this.keys.get(keyId);
    if (!kek) throw new Error('unknown key id');
    return open(kek, wrapped, `dek:${keyId}`);
  }
}

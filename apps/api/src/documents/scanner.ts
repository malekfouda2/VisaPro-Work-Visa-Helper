import { connect } from 'node:net';

export type ScanVerdict = 'clean' | 'infected';

export interface MalwareScanner {
  scan(data: Buffer): Promise<ScanVerdict>;
}

export const MALWARE_SCANNER = Symbol('MALWARE_SCANNER');

/**
 * ClamAV daemon client (INSTREAM protocol). Throws on any connection/protocol problem — callers must
 * treat a failed scan as a rejection (fail closed), never as clean.
 */
export class ClamdScanner implements MalwareScanner {
  constructor(
    private readonly host: string,
    private readonly port: number,
    private readonly timeoutMs = 15_000,
  ) {}

  scan(data: Buffer): Promise<ScanVerdict> {
    return new Promise((resolve, reject) => {
      const socket = connect({ host: this.host, port: this.port });
      let reply = '';
      const fail = (err: Error) => {
        socket.destroy();
        reject(err);
      };
      socket.setTimeout(this.timeoutMs, () => fail(new Error('clamd timeout')));
      socket.on('error', fail);
      socket.on('data', (chunk) => (reply += chunk.toString('utf8')));
      socket.on('end', () => {
        const line = reply.replace(/\0/g, '').trim();
        if (/\bOK$/.test(line)) resolve('clean');
        else if (/FOUND$/.test(line)) resolve('infected');
        else reject(new Error('clamd unexpected reply'));
      });
      socket.on('connect', () => {
        socket.write('zINSTREAM\0');
        const CHUNK = 64 * 1024;
        for (let off = 0; off < data.length; off += CHUNK) {
          const part = data.subarray(off, off + CHUNK);
          const len = Buffer.alloc(4);
          len.writeUInt32BE(part.length, 0);
          socket.write(len);
          socket.write(part);
        }
        socket.write(Buffer.alloc(4)); // zero-length chunk terminates the stream
      });
    });
  }
}

/** Development only: no scanning. Refused by config validation in production. */
export class NoopScanner implements MalwareScanner {
  async scan(): Promise<ScanVerdict> {
    return 'clean';
  }
}

export const DOCUMENT_MIME_TYPES = ['application/pdf', 'image/png', 'image/jpeg'] as const;
export type AllowedMime = (typeof DOCUMENT_MIME_TYPES)[number];

/** File type is decided by content (magic bytes), and must match the declared Content-Type. */
export function sniffMime(data: Buffer): AllowedMime | null {
  if (data.length >= 5 && data.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  return null;
}

/** Review mode: no scanner is available, so every upload is refused (callers treat a throw as scan_failed). */
export class RefusingScanner implements MalwareScanner {
  async scan(): Promise<ScanVerdict> {
    throw new Error('document upload is disabled in this deployment');
  }
}

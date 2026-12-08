/** Small helpers shared by the Worker and the Durable Objects. */

const enc = new TextEncoder();

/** `bytes` random bytes as URL-safe base64 (no padding). */
export function randomId(bytes: number): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** SHA-256 as hex. Secrets are only ever stored hashed. */
export async function hash(secret: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(secret));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Constant-time comparison of two hex hashes. */
export function sameHash(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  return x.length === y.length && crypto.subtle.timingSafeEqual(x, y);
}

const PART = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * A device token is `<accountId>.<deviceId>.<secret>`. The account id tells the
 * Worker which Durable Object to ask; only that object can check the secret.
 */
export interface DeviceToken {
  accountId: string;
  deviceId: string;
  secret: string;
}

export function parseDeviceToken(token: string | null | undefined): DeviceToken | null {
  const p = (token ?? '').trim().split('.');
  if (p.length !== 3 || !p.every((x) => PART.test(x))) return null;
  return { accountId: p[0], deviceId: p[1], secret: p[2] };
}

/** Pairing tickets and Claude connector keys are `<accountId>.<secret>`. */
export function parseAccountSecret(value: string | null | undefined): { accountId: string; secret: string } | null {
  const p = (value ?? '').trim().split('.');
  if (p.length !== 2 || !p.every((x) => PART.test(x))) return null;
  return { accountId: p[0], secret: p[1] };
}

/** True for an IANA zone the runtime knows, e.g. Asia/Kolkata. */
export function validZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** A short, printable device name. */
export function cleanName(name: unknown, fallback: string): string {
  const s = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) : '';
  return s || fallback;
}

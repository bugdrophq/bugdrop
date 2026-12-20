import { bytes, hmac, utf8, reject, record, keys } from '../../../src/managed/local/protocol';

export async function derive(apiKey: string): Promise<{ keyId: string; authorization: string }> {
  const match = /^bd_api_v1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(apiKey);
  if (!match || match[0] !== apiKey) return reject();
  bytes(match[1], 16);
  bytes(match[2], 32);
  const secret = await hmac(match[2], utf8(`bugdrop:auth:v1\0${match[1]}`));
  return { keyId: match[1], authorization: `Bearer bd_auth_v1.${match[1]}.${secret}` };
}

// Response envelopes allow clock skew. Ingress requires strict signed-token expiry.
export function validEnvelope(value: unknown, now: number): boolean {
  try {
    const r = record(value);
    keys(r, ['schemaVersion', 'token', 'expiresAt']);
    if (
      r.schemaVersion !== 1 ||
      typeof r.token !== 'string' ||
      !r.token ||
      typeof r.expiresAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(r.expiresAt)
    )
      return false;
    const expiry = Date.parse(r.expiresAt);
    return (
      Number.isFinite(expiry) &&
      new Date(expiry).toISOString() === r.expiresAt &&
      expiry > now - 30_000 &&
      expiry <= now + 330_000
    );
  } catch {
    return false;
  }
}

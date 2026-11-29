/**
 * Notices that services send us (Polar's, Clerk's), signed the Standard
 * Webhooks way: HMAC-SHA256 over "id.timestamp.body", keyed with the base64
 * bytes after `whsec_`, sent as space-separated "v1,<base64>" signatures.
 * Clerk sends them through Svix, which names the headers `svix-id`,
 * `svix-timestamp` and `svix-signature`; Polar names them `webhook-…`.
 */

/** How far a notice's time may be from ours, in seconds, before it is taken for a replay. */
export const TOLERANCE = 5 * 60;

const utf8 = new TextEncoder();
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/**
 * Whether the holder of `secret` signed this, lately. `legacy` also tries the
 * whole secret's text as the key (Polar keyed its secrets that way before
 * September 2026). The comparison is the platform's own, in constant time.
 */
export async function signedWebhook(
  secret: string,
  id: string | null,
  timestamp: string | null,
  signatures: string | null,
  body: string,
  { legacy = false, now = Date.now() }: { legacy?: boolean; now?: number } = {},
): Promise<boolean> {
  if (!secret || !id || !timestamp || !signatures || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > TOLERANCE) return false;
  const keys: Uint8Array[] = [];
  try {
    keys.push(fromBase64(secret.replace(/^whsec_/, '')));
  } catch {
    /* not base64: only the older scheme can match */
  }
  if (legacy) keys.push(utf8.encode(secret));
  const given: Uint8Array[] = [];
  for (const part of signatures.split(' ')) {
    const [version, value] = part.split(',');
    if (version !== 'v1' || !value) continue;
    try {
      given.push(fromBase64(value));
    } catch {
      /* not a signature */
    }
  }
  const data = utf8.encode(`${id}.${timestamp}.${body}`);
  for (const raw of keys) {
    if (!raw.length) continue;
    const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    for (const signature of given) if (await crypto.subtle.verify('HMAC', key, signature, data)) return true;
  }
  return false;
}

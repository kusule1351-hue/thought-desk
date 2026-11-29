/**
 * Clerk's notices (signed by Clerk, through Svix, not by an account).
 *
 *   POST /clerk/notices   `user.deleted`: everything this server keeps of that account goes
 *
 * The app deletes an account through `DELETE /account` first, and only then
 * the Clerk user. A user deleted at Clerk itself (from its dashboard, say, on
 * an emailed request) would otherwise leave behind their synced copy, its
 * files, a Pro subscription that goes on renewing, and what the assistant
 * counted. So Clerk tells us, and the same steps run as for `DELETE /account`
 * (account.ts, `forgetAccount`). Those are safe to run twice, so a notice for
 * an account the app already deleted changes nothing.
 *
 * If they can't finish (Polar can't be told), the answer is an error, and
 * Svix sends the notice again later. Every other event is acknowledged and
 * left alone. Off until CLERK_WEBHOOK_SECRET is set.
 */

import { forgetAccount, type AccountEnv } from './account';
import { readText } from './mailbox';
import { PolarError } from './plan';
import { signedWebhook } from './webhook';

export interface ClerkEnv extends AccountEnv {
  /** The secret Clerk signs its notices with (`npx wrangler secret put CLERK_WEBHOOK_SECRET`). Without it notices are refused. */
  CLERK_WEBHOOK_SECRET?: string;
}

/** The biggest notice read (a deleted user's is a few hundred bytes). */
const MAX_NOTICE = 64 * 1024;
const ACCOUNT = /^[A-Za-z0-9_-]{1,128}$/;

const empty = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });

export async function handleClerk(request: Request, env: ClerkEnv): Promise<Response> {
  if (new URL(request.url).pathname !== '/clerk/notices') return empty(404);
  if (request.method !== 'POST') return empty(405);
  if (!env.CLERK_WEBHOOK_SECRET) return empty(503);
  let text: string;
  try {
    text = await readText(request, MAX_NOTICE);
  } catch {
    return empty(400);
  }
  const h = request.headers;
  if (!(await signedWebhook(env.CLERK_WEBHOOK_SECRET, h.get('svix-id'), h.get('svix-timestamp'), h.get('svix-signature'), text))) return empty(403);

  let event: unknown;
  try {
    event = JSON.parse(text);
  } catch {
    return empty(202);
  }
  if (!event || typeof event !== 'object') return empty(202);
  const { type, data } = event as { type?: unknown; data?: { id?: unknown } | null };
  if (type !== 'user.deleted') return empty(202);
  const sub = data && typeof data === 'object' ? data.id : undefined;
  if (typeof sub !== 'string' || !ACCOUNT.test(sub)) return empty(202);

  try {
    await forgetAccount(sub, env);
  } catch (e) {
    // Nothing that matters was deleted; Svix tries again.
    console.error('Could not forget a deleted user', e instanceof PolarError ? e.said : e instanceof Error ? e.name : typeof e);
    return empty(502);
  }
  console.log(JSON.stringify({ event: 'account-forgotten', account: sub, by: 'clerk', at: new Date().toISOString() }));
  return empty(204);
}

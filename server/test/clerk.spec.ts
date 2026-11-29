// Clerk's notices: POST /clerk/notices, signed by Clerk through Svix (Standard Webhooks with `svix-` headers).
// `user.deleted` forgets the account as DELETE /account does: Pro stops renewing, the synced copy and its files
// go, and the assistant's counts are cleared. Polar and Clerk's keys are faked like account.spec.ts does.
// Run with `npm test`.
import { env } from 'cloudflare:workers';
import { runInDurableObject } from 'cloudflare:test';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Budget } from '../src/budget';
import worker from '../src/index';
import { encode } from '../src/mailbox';
import { signedWebhook } from '../src/webhook';

const ISSUER = env.CLERK_ISSUERS.split(',')[0];
const ORIGIN = 'http://tauri.localhost';
const POLAR = 'https://polar.test';
const PRO = 'prod_pro';
const S1 = '22222222-2222-4222-8222-222222222222';
const clerk = await generateKeyPair('RS256');
/** A made-up signing secret, as Clerk shows one: `whsec_` and 32 bytes of base64. */
const SECRET = `whsec_${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))}`;

const billing = { ...env, POLAR_ACCESS_TOKEN: 'polar_test', POLAR_API: POLAR, POLAR_PRO_PRODUCTS: PRO, ASSISTANT_ACCESS: 'everyone', CLERK_WEBHOOK_SECRET: SECRET };

const polar = {
  calls: [] as { url: string; method: string }[],
  state: new Map<string, { active_subscriptions: Record<string, unknown>[] }>(),
  /** The status every PATCH gets, when Polar is to fail. */
  failing: 0,
};

beforeAll(async () => {
  const jwk = { ...(await exportJWK(clerk.publicKey)), kid: 'ins_1', alg: 'RS256', use: 'sig' };
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith('/.well-known/jwks.json')) return Response.json({ keys: [jwk] });
    if (url.startsWith(POLAR)) {
      const method = (input instanceof Request ? input.method : init?.method) ?? 'GET';
      const raw = input instanceof Request ? await input.text() : init?.body;
      const body = typeof raw === 'string' && raw ? JSON.parse(raw) : null;
      polar.calls.push({ url, method });
      const external = /\/v1\/customers\/external\/([^/]+)\/state$/.exec(url);
      if (external) {
        const state = polar.state.get(decodeURIComponent(external[1]));
        return state ? Response.json(state) : new Response('{}', { status: 404 });
      }
      if (url.endsWith('/v1/customer-sessions/')) return Response.json({ token: 'polar_cst_one' });
      if (method === 'PATCH') {
        if (polar.failing) return new Response('{}', { status: polar.failing });
        for (const state of polar.state.values()) {
          const s = state.active_subscriptions.find((x) => url.endsWith(`/v1/customer-portal/subscriptions/${x.id as string}`));
          if (s) return Response.json(Object.assign(s, { cancel_at_period_end: body.cancel_at_period_end }));
        }
      }
      return new Response('{}', { status: 404 });
    }
    if (/polar\.sh|clerk\.com|svix/.test(url)) throw new Error(`a real request: ${url}`);
    return real(input, init);
  });
});

beforeEach(() => {
  polar.calls = [];
  polar.state = new Map();
  polar.failing = 0;
});

function token(sub: string) {
  return new SignJWT({ sid: 'sess_1', sts: 'active', v: 2, azp: ORIGIN, fva: [1, -1] })
    .setProtectedHeader({ alg: 'RS256', kid: 'ins_1' })
    .setSubject(sub)
    .setIssuer(ISSUER)
    .setExpirationTime('1m')
    .setIssuedAt(Math.floor(Date.now() / 1000))
    .sign(clerk.privateKey);
}

let counter = 0;
const account = () => `user_c${++counter}x${Math.random().toString(36).slice(2, 8)}`;

const send = (path: string, init: RequestInit, using: object = billing) => worker.fetch(new Request(`https://relay.test${path}`, init), using as never, { waitUntil() {}, passThroughOnException() {} } as never);

/** The base64 HMAC-SHA256 of "id.timestamp.body", keyed as Svix keys it. */
async function sign(secret: string, id: string, timestamp: string, body: string) {
  const raw = Uint8Array.from(atob(secret.replace(/^whsec_/, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${timestamp}.${body}`));
  return btoa(String.fromCharCode(...new Uint8Array(mac)));
}

interface Sending {
  secret?: string;
  /** Seconds the notice is dated before now. */
  age?: number;
  /** Replaces the signature header. */
  signature?: string | null;
  /** The body sent, when it isn't the one signed. */
  sent?: string;
  using?: object;
  method?: string;
}

/** Sends Clerk's notice of `event`, signed (unless told otherwise). */
async function notify(event: unknown, { secret = SECRET, age = 0, signature, sent, using = billing, method = 'POST' }: Sending = {}) {
  const body = typeof event === 'string' ? event : JSON.stringify(event);
  const id = `msg_${crypto.randomUUID()}`;
  const timestamp = String(Math.floor(Date.now() / 1000) - age);
  const headers = new Headers({ 'content-type': 'application/json', 'svix-id': id, 'svix-timestamp': timestamp });
  const sig = signature === undefined ? `v1,${await sign(secret, id, timestamp, body)}` : signature;
  if (sig !== null) headers.set('svix-signature', sig);
  return send('/clerk/notices', { method, headers, body: method === 'GET' ? undefined : (sent ?? body) }, using);
}

const deleted = (sub: unknown) => ({ data: { deleted: true, id: sub, object: 'user' }, object: 'event', type: 'user.deleted', timestamp: Date.now() });

/** Gives the account a synced copy with a key, an item and a file in it, and something the assistant counted. */
async function keep(sub: string) {
  const auth = { Authorization: `Bearer ${await token(sub)}`, 'Content-Type': 'application/json' };
  const proof = encode(crypto.getRandomValues(new Uint8Array(32)).buffer as ArrayBuffer);
  expect((await send('/sync/key', { method: 'PUT', headers: auth, body: JSON.stringify({ wrappedKey: `wrapped-${sub}`, proof }) })).status).toBe(204);
  const body = JSON.stringify({ items: [{ key: 'x', kind: 'r', data: encode(new Uint8Array(20).fill(7).buffer as ArrayBuffer), base: 0 }] });
  expect((await send('/sync/push', { method: 'POST', headers: { ...auth, 'X-Vault-Proof': proof, 'content-length': String(body.length) }, body })).status).toBe(200);
  await env.SYNC_BLOBS.put(`v/${sub}/${'0'.repeat(32)}`, 'bytes');
  // The push asked which plan the account is on (Pro has more room): that is setup, not what is tested.
  polar.calls = [];
  await runInDurableObject(budgetOf(sub), (b: Budget) => {
    b.admit('2026-11', 1_000_000, 0);
    b.settle('2026-11', 0, 1234);
  });
}
const synced = async (sub: string) => ((await (await send('/sync/info', { headers: { Authorization: `Bearer ${await token(sub)}` } })).json()) as { wrappedKey: string | null; used: number });
const objectsOf = async (sub: string) => (await env.SYNC_BLOBS.list({ prefix: `v/${sub}/` })).objects.map((o) => o.key);
const budgetOf = (sub: string) => env.BUDGET.get(env.BUDGET.idFromName(`account:${sub}`));
const spent = (sub: string) => runInDurableObject(budgetOf(sub), (b: Budget) => b.spent('2026-11'));
/** Everything `keep` made is still there. */
async function untouched(sub: string) {
  expect((await synced(sub)).wrappedKey).toBe(`wrapped-${sub}`);
  expect(await objectsOf(sub)).toHaveLength(1);
  expect(await spent(sub)).toBe(1234);
}
const subscription = () => ({ id: S1, product_id: PRO, status: 'active', current_period_end: '2030-01-01T00:00:00.000Z', cancel_at_period_end: false, ends_at: null });

describe('which notices are taken', () => {
  it('refuses every notice while no secret is set, and anything but POST', async () => {
    const sub = account();
    await keep(sub);
    expect((await notify(deleted(sub), { using: { ...billing, CLERK_WEBHOOK_SECRET: '' } })).status).toBe(503);
    expect((await notify(deleted(sub), { method: 'GET' })).status).toBe(405);
    expect((await send('/clerk/other', { method: 'POST', body: '{}' })).status).toBe(404);
    await untouched(sub);
  });

  it('refuses unsigned, stale, wrongly signed and changed notices, and deletes nothing', async () => {
    const sub = account();
    await keep(sub);
    const other = `whsec_${btoa('another secret entirely, 32 bytes!!')}`;
    const refused: [string, Sending][] = [
      ['unsigned', { signature: null }],
      ['empty signature', { signature: '' }],
      ['not v1', { signature: 'v2,AAAA' }],
      ['signed with another secret', { secret: other }],
      ['ten minutes old', { age: 10 * 60 }],
      ['from the future', { age: -10 * 60 }],
      ['changed after signing', { sent: JSON.stringify(deleted(account())) }],
    ];
    for (const [why, how] of refused) expect((await notify(deleted(sub), how)).status, why).toBe(403);
    // Polar's older way of keying (the whole secret's text) is not Clerk's.
    const id = 'msg_1';
    const ts = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify(deleted(sub));
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const legacy = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${body}`)))));
    expect(await signedWebhook(SECRET, id, ts, `v1,${legacy}`, body)).toBe(false);
    expect(await signedWebhook(SECRET, id, ts, `v1,${legacy}`, body, { legacy: true })).toBe(true);
    expect(polar.calls).toHaveLength(0);
    await untouched(sub);
  });

  it('acknowledges other events, and deletions it cannot place, and changes nothing', async () => {
    const sub = account();
    await keep(sub);
    polar.state.set(sub, { active_subscriptions: [subscription()] });
    for (const event of [
      { type: 'user.updated', data: { id: sub } },
      { type: 'user.created', data: { id: sub } },
      { type: 'session.removed', data: { user_id: sub } },
      { type: 'user.deleted', data: { id: '../user_x' } },
      { type: 'user.deleted', data: { id: 42 } },
      { type: 'user.deleted', data: null },
      { type: 'user.deleted' },
      'not json',
      [],
    ])
      expect((await notify(event)).status, JSON.stringify(event)).toBe(202);
    expect(polar.calls).toHaveLength(0);
    await untouched(sub);
  });
});

describe('user.deleted', () => {
  it('stops Pro renewing, removes the synced copy and its files, and forgets what the assistant counted', async () => {
    const [sub, other] = [account(), account()];
    await keep(sub);
    await keep(other);
    polar.state.set(sub, { active_subscriptions: [subscription()] });
    const res = await notify(deleted(sub));
    expect(res.status).toBe(204);
    expect(polar.calls.filter((c) => c.method === 'PATCH').map((c) => c.url)).toEqual([`${POLAR}/v1/customer-portal/subscriptions/${S1}`]);
    expect(await synced(sub)).toMatchObject({ wrappedKey: null, used: 0 });
    expect(await objectsOf(sub)).toEqual([]);
    expect(await spent(sub)).toBe(0);
    // Nothing of another account.
    await untouched(other);
  });

  it('is safe to be told twice, and about an account that never had anything here', async () => {
    const sub = account();
    await keep(sub);
    expect((await notify(deleted(sub))).status).toBe(204);
    expect((await notify(deleted(sub))).status).toBe(204);
    expect((await notify(deleted(account()))).status).toBe(204);
    expect((await notify(deleted(account()), { using: { ...billing, POLAR_ACCESS_TOKEN: '' } })).status).toBe(204);
  });

  it('answers an error, with nothing deleted, while Polar cannot be told, so Svix sends it again', async () => {
    const sub = account();
    await keep(sub);
    polar.state.set(sub, { active_subscriptions: [subscription()] });
    polar.failing = 500;
    expect((await notify(deleted(sub))).status).toBe(502);
    await untouched(sub);
    polar.failing = 0;
    expect((await notify(deleted(sub))).status).toBe(204);
    expect((await synced(sub)).wrappedKey).toBeNull();
  });
});

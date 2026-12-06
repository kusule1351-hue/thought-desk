import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// The mailbox tests run inside the Workers runtime (real Durable Objects and R2,
// simulated locally). The sign-in tests (auth.test.ts) stay on Node's own runner.
// The local runtime has no jurisdictions, so the EU setting the deployed relay
// runs with (VAULT_JURISDICTION, see src/region.ts) is switched off here.
// The mailbox tests are about the mailbox, so sync is open to every account in them; the
// tests of who gets in (src/access.ts) pass their own setting.
// A key in server/.dev.vars would reach the tests too: the assistant's is replaced by a made-up one, and
// Polar's is emptied, so no test can ask Polar anything (the billing tests hand in a made-up key and address).
// The real yearly Pro product is emptied too: the tests that need one hand in their own.
// Share to web is off in what is deployed until its bucket exists (wrangler.jsonc), so the tests get
// a bucket and an address for it here, open to every account.
export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: './wrangler.jsonc' }, miniflare: { bindings: { VAULT_JURISDICTION: '', SYNC_ACCESS: 'everyone', ASSISTANT_ACCESS: 'everyone', ANTHROPIC_API_KEY: 'test-key', POLAR_ACCESS_TOKEN: '', POLAR_PRO_YEARLY: '', PAGES_ORIGIN: 'https://pages.test', PUBLISH_ACCESS: 'everyone' }, r2Buckets: { SYNC_BLOBS: 'thoughtdesk-sync', PUBLISHED: 'thoughtdesk-published' } } })],
  test: { include: ['test/*.spec.ts'] },
});

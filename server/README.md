# Live-session relay and sync mailbox

The relay that lets two friends write one page together, at **relay.thoughtdesk.org**. It's a Cloudflare Worker with one Durable Object per session. The Durable Object passes both people's edits and cursors between them (Yjs over a WebSocket).

- **It keeps nothing.** When everyone has left, the room is gone. Each person's app keeps the session's state locally, so reconnecting, or restarting mid-session, loses nothing.
- **It's only held open while someone writes.** A room is paid for every second someone is connected, so the app lets go after 10 minutes with no writing and nobody at the page. It reconnects when its person comes back, or when the other one writes or comes back: their app wakes it with an empty broadcast on Supabase Realtime (`nudges` in `src/lib/cloud/`).
- **Only the two people in an active session get in** (`src/auth.ts`):
  1. The app sends the person's Clerk session token as the WebSocket's second subprotocol (`Sec-WebSocket-Protocol: thoughtdesk, <token>`), never in the address, so it stays out of URLs and their logs. The relay answers with `thoughtdesk`.
  2. The relay checks the token against the public keys of the Clerk instance that issued it (RS256, via `jose`). The issuer must be one of `CLERK_ISSUERS`, the page the token was made on (`azp`, when there is one) one of `APP_ORIGINS`, and the session fully signed in. No secret is needed.
  3. It asks Supabase whether that session is active, **using that person's own token**. Row-level security returns the session only to its two people, so the database makes the decision.
- **It keeps asking.** A Clerk token lasts a minute, so while connected the app sends a fresh one every 45 seconds, over the connection (`token:<token>`, a y-partyserver custom message). The room checks each like the first, Supabase included: a session that has ended, or two people who are no longer friends, closes the room. A connection that hasn't shown a fresh token for two minutes is let go, and the app reconnects with a fresh one if it's still signed in.
- **Limits:** a message may be up to 4 MB (a long page pasted at once fits), and one person may have up to 3 connections in a room (the app needs one). Who's connecting reaches the room from the Worker alone, never from the client.
- **Rooms are session IDs** (UUIDs from `cowork_sessions`). Any other path gets a 404.

## The sync mailbox

The same Worker also holds each account's encrypted sync mailbox, under `/sync` (the API is in [docs/sync.md](../docs/sync.md)). It can't read what it stores.

- **One `Vault` Durable Object per account**, named by the Clerk user id (`src/vault.ts`). Numbered items are in its SQLite storage; items over 64 KB, and file chunks, are R2 objects at `v/<user id>/<name>`. The path always comes from the verified token, never from the request.
- **The sign-in** is the Clerk token check from `src/auth.ts`, sent as `Authorization: Bearer <token>` (as the second subprotocol on `/sync/live`). It needs no Supabase lookup. Anything not signed in gets a bare 401. CORS answers only the origins in `APP_ORIGINS`.
- **The vault proof:** a call that changes or deletes something also carries `X-Vault-Proof`, and the Vault keeps only its SHA-256 (set once, with the wrapped key). A bare sign-in token can read only what it can't decrypt.
- **Who may use it:** until sync is opened, only the accounts listed in the `SYNC_TESTERS` secret (`src/access.ts`). The app hides sync, but anyone can build an app from this repository that shows it, so the relay is what decides: a signed-in account that isn't listed gets `403 {"closed": true}` on every `/sync` route, before anything of theirs is read or stored. `SYNC_ACCESS` in `wrangler.jsonc` is `testers`; changing it to `everyone` opens sync. Closed is the default, so a missing or misspelt setting never opens it. List the testers (Clerk user ids, comma-separated) with `npx wrangler secret put SYNC_TESTERS`; it takes effect at once, with no deploy.
- **Quota:** `used` is a counter kept in the same transaction as every change, and `SYNC_LIMIT_BYTES` (1 GiB, in `wrangler.jsonc`) is the most one account on the free plan may store; an account on Pro (`src/plan.ts`, asked on `/info`, `/push` and blob uploads) gets `SYNC_PRO_LIMIT_BYTES` (10 GiB). When Pro ends over 1 GiB nothing is deleted: reads and deletes go on, and what would add bytes gets the usual 413 until the account is under 1 GiB again or back on Pro. Every item costs its data plus 256 bytes plus its key; a blob is reserved in `used` before it is uploaded, so R2 never holds bytes the quota didn't count. A change that doesn't add bytes always goes through.
- **Limits:** 1000 items per push and 6 MiB per body (checked from `Content-Length`, before the body is read), 2 MB per item, 9 MiB per blob (written once). A bucket of 200,000 items per account refills over a day; every call also spends from a per-minute budget (`src/limits.ts`).
- **Live notices** use hibernating WebSockets: an idle connection costs nothing, anything but `ping` closes it, and one is let go after 15 minutes so the app reconnects with a fresh sign-in.

A deployer creates the R2 bucket once, before the first deploy (the binding is `SYNC_BLOBS` in `wrangler.jsonc`):

```bash
npx wrangler r2 bucket create thoughtdesk-sync --jurisdiction eu
```

Both places sync keeps things are in Cloudflare's EU jurisdiction, stored and processed in the EU only: the bucket (made that way above, and bound that way in `wrangler.jsonc`) and each account's `Vault` (`VAULT_JURISDICTION`, `src/region.ts`). Neither can be moved later: a bucket's jurisdiction is fixed when it is made, and a vault's id comes from its jurisdiction. On this computer (`npm run dev`, the tests) the setting is off, since the local runtime has no jurisdictions.

## Share to web

The same Worker also publishes pages to the web (`src/publish/publish.ts`). The app sends a page as the editor keeps it, with the pictures it shows; the HTML is made here (`src/publish/render.ts`), so no markup an app sends is ever served; and anyone with the link reads the result. Unlike sync, a published page is **not encrypted**: it is a public copy, made when its owner pressed the button, in a bucket of its own.

The pages have an address of their own (`PAGES_ORIGIN`), served by this Worker and answering nothing but pages, their pictures and one stylesheet. A page runs no script and loads nothing from elsewhere, and search engines are asked to leave it out.

It is **off** in what `npm run deploy` deploys until all of this is done (until then `/publish` answers 404):

```sh
npx wrangler r2 bucket create thoughtdesk-published --jurisdiction eu
```

then, in the top level of `wrangler.jsonc`:

- add `{ "binding": "PUBLISHED", "bucket_name": "thoughtdesk-published", "jurisdiction": "eu" }` to `r2_buckets`;
- add `{ "pattern": "pages.thoughtdesk.org", "custom_domain": true }` to `routes`;
- add `"PAGES_ORIGIN": "https://pages.thoughtdesk.org"` and `"PUBLISH_ACCESS": "testers"` to `vars`.

- **Who may publish:** as with sync, closed is the default. With `PUBLISH_ACCESS` at `testers`, only the Clerk user ids in the `PUBLISH_TESTERS` secret may (`npx wrangler secret put PUBLISH_TESTERS`, comma-separated, no deploy needed); `everyone` opens it.
- **The limits** (constants in `src/publish/publish.ts`): 2 pages on the web at once on the free plan and 20 on Pro (`FREE_PAGES`, `PRO_PAGES`), 10 MiB a page with its pictures, 100 pictures a page, 100 publishes or updates a day. A page's first 1000 formulas are typeset; the rest show as LaTeX, since typesetting takes the Worker's time.
- **Which plan** is `planOf` in `src/plan.ts`, the same answer the assistant and sync use (Polar's, kept for a few hours beside the account's allowance). Where nothing is sold (no `POLAR_ACCESS_TOKEN`), everyone is on the free plan. Only a *new* page counts: past the limit, a new one is refused with `403 { "error": "publish_limit", "limit": 2, "used": 2, "plan": "free" }`, while a page already on the web can always be updated or unpublished. So when Pro ends, everything published stays on the web; the account publishes nothing new until it is under 2 again. `GET /publish` says the account's `plan`, its limit and Pro's (`limits.pro`).
- **Taking a page down:** every page has a "Report this page" link that writes to support@thoughtdesk.org with the page's address. To act on a report, set a key once (`npx wrangler secret put PUBLISH_ADMIN_KEY`, a long random string) and then, with the 20 characters at the end of the page's address:

  ```sh
  # That page goes, from the web and from its publisher's list:
  curl -X POST https://relay.thoughtdesk.org/publish/takedown -H "Authorization: Bearer $PUBLISH_ADMIN_KEY" -d '{"id":"<the 20 characters>"}'
  # The same, and every page of whoever published it; they can publish nothing more:
  curl -X POST https://relay.thoughtdesk.org/publish/takedown -H "Authorization: Bearer $PUBLISH_ADMIN_KEY" -d '{"id":"<the 20 characters>","block":true}'
  # Letting them publish again (the account id is in the answer to the call above, and in the logs):
  curl -X POST https://relay.thoughtdesk.org/publish/takedown -H "Authorization: Bearer $PUBLISH_ADMIN_KEY" -d '{"account":"<Clerk user id>","block":false}'
  ```

  Without the key set, the route is not there.
- **Deleting an account** takes everything it published off the web (`forgetPublished`, called from `src/account.ts`).
- **The icons** on published pages are the app's own (`src/publish/icons.ts`, made from `src/lib/page-icons-data.ts`): run `npm run icons` after the app's icons change, or `npm test` fails.

On this computer (`npm run dev`) published pages are at `http://pages.localhost:8787`.

### Forms

A database's form view can be put on the web too (`src/publish/forms.ts`, the page in `src/publish/form-page.ts`): anyone with the link fills it in, at `/f/<id>` on the pages' address, and each answer becomes a row of the database. The form is plain HTML that posts to its own address, with no script; its policy lets it send to itself and nowhere else.

The server can't add the row: the notes are on their owner's computer, and what sync holds is encrypted. So it keeps each answer, **not encrypted**, until the owner's app next asks (`POST /forms/<view>/collect`), makes the row, and says so (`POST /forms/<view>/collected`), which deletes the answer here. One of the owner's computers collects at a time (a two-minute lease), so one answer doesn't become two rows.

- Forms need nothing set up beyond what published pages need, and are open to the same accounts (`PUBLISH_ACCESS`).
- **The limits** (constants in `src/publish/forms.ts` and `form-page.ts`): 2 forms on the web at once on the free plan and 20 on Pro (`FREE_FORMS`, `PRO_FORMS`, counted apart from pages, with the same `publish_limit` refusal and the same rule after Pro ends: shared forms stay up and keep taking answers, only a new one is refused), 50 questions a form, 200 choices a question, 1000 answers waiting a form (past that the form says it isn't taking answers until some are collected), 64 KiB an answer. Sharing or changing a form counts towards the account's 100 writes a day.
- **Not there yet:** nothing limits how fast answers may be sent to a form, and nothing tells a person from a program. Add both before this is open to everyone.
- **Taking a form down** is the same call as for a page, with the 20 characters at the end of the form's address; blocking the account takes its forms as well as its pages, and deleting an account takes its forms and the answers that waited.

## The assistant

The same Worker is also the assistant's way to its model, under `/assistant` (`src/assistant.ts`). The app holds no key: it sends the conversation and the tools it offers, and this asks Claude with a key kept here and passes the answer back as it is written. The tools run in the app, on the person's own computer. Nothing that passes through is stored or logged; only what it cost is counted.

- **The key** is the `ANTHROPIC_API_KEY` secret: `npx wrangler secret put ANTHROPIC_API_KEY` (from the [Claude Console](https://platform.claude.com/); set a spending limit there too). Without it every request is answered "not set up", and nothing else changes. To run it on this computer, put `ANTHROPIC_API_KEY=…` in `server/.dev.vars`, which git ignores.
- **Who may use it:** `ASSISTANT_ACCESS` in `wrangler.jsonc` is `everyone` since 2026-11-28: any signed-in account may use it, within its allowance. Without the variable, closed is the default, as with sync. Setting it to `testers` closes it again to the Clerk user ids in the `ASSISTANT_TESTERS` secret (`npx wrangler secret put ASSISTANT_TESTERS`, comma-separated, no deploy needed).
- **What is passed on:** the model (`ASSISTANT_MODEL`), the longest answer and the biggest request (400 KiB) are set here, whatever the request says. Only text, the model's own turns handed back, and the app's own tools are passed on: a request carrying a picture, a document, or a tool Anthropic would run (web search, code) is refused. The app is open source, so anyone signed in can send anything here.
- **What it may cost** (`src/budget.ts`, a `Budget` Durable Object per account and one for everyone): each account on the free plan has `ASSISTANT_MONTHLY_MICROUSD` a month (100000: 10 cents) and the free accounts together `ASSISTANT_DAILY_MICROUSD` a day (10000000: 10 dollars; an account on Pro is outside the day's limit, so a busy day on the free plan never closes out someone who pays), in millionths of a US dollar, counted from the tokens each answer reports at the prices in `src/assistant.ts`. A request holds its worst case before it runs and is settled after, so the limits hold with requests in flight. An account may also start 30 requests a minute. An account on Pro also has a day of its own, `ASSISTANT_PRO_DAILY_MICROUSD` (500000: 50 cents; "0" for none), so one day can't use up most of its month; it is counted beside the month in the account's `Budget` (rows of one kind of period are told apart by their length). The free plan has no day of its own. Keep the price table in step with the model you choose: one it doesn't list is counted at the dearest price.
- **What the app is told:** refusals come in the shape of Anthropic's own errors, with an `x-td-reason` header (`signed-out`, `closed`, `off`, `spent`, `today`, `busy`, `fast`, `bad`). `today`: an account on Pro has used its day. A full day for the free accounts is `busy` (as apps before 0.10 know it) with `x-td-limit: day`, so newer apps can tell it from a model that is busy for a moment. Nothing about the owner's account is passed on. `GET /assistant/usage` answers `{ used, limit, month, on, plan, perQuestion }` for the signed-in account, plus `today: { used, limit }` on Pro. `perQuestion` is what a typical question costs (`ASSISTANT_TYPICAL_QUESTION_MICROUSD`, 3000 by default; how it was worked out is in `src/assistant.ts`): the app shows "roughly N questions" and never an amount of money.

## Pro

Polar (polar.sh) sells Thought Desk Pro for us as the merchant of record; this Worker only learns who has paid (`src/plan.ts`, `src/billing.ts`). No card detail ever comes here.

- **The key** is the `POLAR_ACCESS_TOKEN` secret (`npx wrangler secret put POLAR_ACCESS_TOKEN`), an organisation access token with the scopes `checkouts:write`, `customers:read`, `customer_sessions:write`, `subscriptions:read` and `products:read`. Without it nothing can be bought and every account is on the free plan. On this computer it goes in `server/.dev.vars`, and must be a key from Polar's sandbox (sandbox.polar.sh), which is what `env.dev` points at (`POLAR_API`).
- **Which products are Pro:** `POLAR_PRO_PRODUCTS`, the product ids, comma-separated. Production and the sandbox each have their own (the first is the monthly one that is sold). `POLAR_PRO_YEARLY` is the yearly product's id: once it is set, `GET /billing/plan` says `yearly: true`, the app offers a yearly choice, and `POST /billing/checkout` with `cadence: "yearly"` starts Polar's checkout on it. Not set yet in `wrangler.jsonc`: the product has to be made in Polar first (production and sandbox).
- **Who is on Pro:** a checkout started here (`POST /billing/checkout`) carries the account's Clerk user id as the customer's external id, so the payment belongs to the account whatever email is typed at Polar. The plan is Polar's "customer state" for that id, kept beside the account's allowance and asked again when Polar says something changed, when the app comes back from paying (`GET /billing/plan?fresh=1`), and when the kept answer is six hours old. A missed notice delays a change; it doesn't lose one.
- **Polar's notices** go to `POST /billing/polar`, at `https://relay.thoughtdesk.org/billing/polar`, signed with the endpoint's secret (`npx wrangler secret put POLAR_WEBHOOK_SECRET`; Standard Webhooks). Send it the subscription events, `order.paid` and `customer.state_changed`. Unsigned or stale notices are refused; every signed one is acknowledged.
- **Deleting an account:** `DELETE /account` (`src/account.ts`) is the server's part of "Delete Account" in the app's Settings: it stops Pro renewing (and deletes nothing if Polar can't be told), removes the synced copy without its vault proof, and clears the assistant's counts. It needs a sign-in proved in the last ten minutes (the token's `fva` claim; the app asks for a code from the person's email first). The app then calls `delete_account()` in Supabase and deletes the Clerk user.
- **A user deleted at Clerk** (from its dashboard, on an emailed request) is forgotten here the same way: Clerk sends `user.deleted` to `POST /clerk/notices` (`src/clerk.ts`), at `https://relay.thoughtdesk.org/clerk/notices`, signed with the endpoint's secret (`npx wrangler secret put CLERK_WEBHOOK_SECRET`; Svix, which is Standard Webhooks with `svix-` headers). In the Clerk dashboard (production instance → Webhooks), add that endpoint and subscribe it to `user.deleted` only. Without the secret every notice is refused (503); an unsigned or stale one gets 403, any other event 202. The steps are those of `DELETE /account` (`forgetAccount` in `src/account.ts`) and safe to run twice; if Polar can't be told, the answer is 502 and Svix sends the notice again later.
- **Deleting only the synced copy without its vault proof** (`DELETE /sync/account?anyway=1`, the app's "Delete and Start Over…" when joining a copy that has notes in it and nobody has its recovery key; the app asks for a code from the person's email first) also needs a sign-in proved in the last ten minutes; otherwise it is answered `403 { verify: true }`. Without `anyway`, the vault proof is still asked for (except for an empty copy). Deleting the copy, either way, keeps the account's item bucket and its calls of the last minute, so deleting and making it again is no way round them; deleting the whole account resets them.
- **Agreeing first:** `POST /billing/checkout` makes no checkout unless the request carries `accepted`, equal to `TERMS_VERSION` (the "last updated" date on `site/public/terms.html` and `privacy.html`, in `src/billing.ts`). The app shows a sheet with a box to tick and sends it; the version and the time go to Polar as the checkout's metadata. Change `TERMS_VERSION` whenever either page changes in a way people must agree to again.
- **What Pro gets:** the assistant's monthly allowance becomes `ASSISTANT_PRO_MONTHLY_MICROUSD` (3 dollars). `POST /billing/portal` opens Polar's own page for the card and receipts. `POST /billing/cancel` stops Pro renewing from inside the app (Pro lasts to the date paid for) and `POST /billing/resume` takes that back; both act as the customer, in a session Polar makes for them, so the key needs no right to change subscriptions.
- It is closed to the same accounts the assistant is closed to (`ASSISTANT_ACCESS`).

## Run it

```bash
cd server
npm install
npm run dev          # ws://localhost:8787, with real sign-in checks (needs internet), `env.dev`
npm test             # the sign-in checks (Node), then the mailbox (Vitest, inside the Workers runtime)
npm run check        # type-checks the Worker
```

The interface tests start the relay themselves with `npm run test-relay`: port 8788, with `AUTH_MODE=test` (also `env.dev`), which accepts the fake cloud's `test.<user id>` tokens. Test mode works only for requests from this computer (`CF-Connecting-IP` is a loopback address, which Cloudflare never lets an outside request claim), whatever the setting says.

## Deploy it

You need a free Cloudflare account. Durable Objects that store data in SQLite are on the free plan, and the relay stores nothing. R2 has a free allowance too, but needs the bucket above.

```bash
cd server
npx wrangler login     # once: approve in the browser
npm run deploy         # relay.thoughtdesk.org (the top level of wrangler.jsonc, as `--env=""`)
```

`wrangler.jsonc` puts it on relay.thoughtdesk.org (a custom domain on the same Cloudflare account) and nowhere else (`workers_dev: false`). The app connects there unless `VITE_COWORK_URL` says otherwise at build time, and its content security policy (`src-tauri/tauri.conf.json`, `connect-src`) allows only `wss://relay.thoughtdesk.org`. The Supabase project's address and publishable key, the Clerk instances' issuers (`CLERK_ISSUERS`) and where the app runs (`APP_ORIGINS`) are in `wrangler.jsonc` (`vars`); all are public by design.

What is deployed trusts only the production Clerk instance (`https://clerk.thoughtdesk.org`) and the desktop app's origins (`http://tauri.localhost`, `tauri://localhost`). The development Clerk instance and the Vite dev server (`http://localhost:1420`) live in `env.dev`, which `npm run dev` and `npm run test-relay` use and `npm run deploy` never does. Wrangler inherits no bindings, migrations or vars into an environment, so `env.dev` repeats them (and sets `routes: []`, or it would inherit the custom domain); keep the two in step when you change either. Check what a deploy would send without sending it: `npx wrangler deploy --dry-run --env=""` and `npx wrangler deploy --dry-run --env dev`. Never run `wrangler deploy --env dev`: it would put a second Worker on your account. `env.dev` also names a bucket of its own (`thoughtdesk-sync-dev`): `wrangler dev` keeps it in a folder on this computer, so nothing run from that environment can reach the real one.

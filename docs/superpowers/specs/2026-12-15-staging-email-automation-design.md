# Staging EMAIL automation: current audit and proposed design

Status: implementation approved by the user on 15 December 2026. OPEN recipient scope remains gated on the first controlled inbox receipt; the controlled inbox is `vikaskumar.tech1@gmail.com`.
Audit date: 15 December 2026, Asia/Kolkata. All remote operations in this audit were read-only.

## Intent and scope

Run the nine EMAIL workflows from new, valid staging customer activity without renewing a 30-minute send window. Keep Supabase authoritative, Framer responsible for visible commerce, QStash as transport, and existing message/delivery records as the ledger. Preserve commerce pricing, payment, renewal and fulfilment behavior, analytics, lead integrations and WhatsApp controls. Production database, deployment and configuration are outside this task.

The user's requested first deliverable is a fresh current-state audit and exact change plan. No production code, remote configuration, database rows, templates, rules or deployments have been changed in this phase. Existing `docs/communication-query-plan.json` modifications and untracked `outputs/` belong to the pre-existing working tree.

## Fresh evidence

- Local branch: `staging`; HEAD `52e81b5da6e57946c2b34f6e433b5085b3ca1676`.
- Supabase project `jwsivyxapfnyaafdcdos`, named `uppermost-staging`, is `ACTIVE_HEALTHY`, Postgres 17.11.0.003.
- Vercel project: `prj_kO5LjprIPXhyhcGwrj4pTDKg7RUb`, team `team_NxHcdb7IGiOReXEyg6m9hUrB`.
- Current staging deployment `dpl_9M5hXKFADzi7gLZJC8BDXWtotHmK` is READY, branch `staging`, same SHA as local HEAD; alias `staging.uppermost.store`. Preview-filtered deployment listing reports target null, Vercel's Preview deployment representation, not Production.
- Preview branch configuration: `COMMUNICATION_DRY_RUN=true`; `NEXT_PUBLIC_SUPABASE_URL=https://jwsivyxapfnyaafdcdos.supabase.co`; `COMMUNICATION_PROVIDER_MUTATIONS_ENABLED=false`.
- `COMMUNICATION_BASE_URL=https://staging.uppermost.store` currently comes from an unbranched Preview variable. Propose a branch-specific override for this rollout.
- Restricted order-confirmation switch is true, but its current expiry is `2026-12-14T10:04:24.000Z`, already expired. The permanent mode does not exist.
- `SHIPROCKET_API_ENABLED=false`, `SHIPROCKET_STAGING_SIMULATION_ENABLED=true`. Shipping email tests can use the existing audited simulation path, and must be labelled simulation evidence rather than actual courier evidence.
- Brevo API key, webhook token, sender configuration and QStash token/signing-key entries exist in branch-specific Preview configuration. Presence is not proof of sender health, provider authorization, schedule configuration or inbox delivery; secret values were not retrieved.
- Fresh database runs show checkout recovery executing at 15-minute slots and completing with zero recipients; recent outbox operations are published/completed. QStash schedule configuration itself has not been inspected.
- Canonical EMAIL MARKETING preferences currently contain zero allowed and zero denied rows. No consent will be manufactured to make a test pass; tests require new recorded signup consent.
- In the last 14 days, EMAIL has ten order-confirmation DRY_RUN records, three payment-failed DRY_RUN records and one order-confirmation OPENED record dated 14 December. This is historical persisted provider evidence, not a new end-to-end pass and not current inbox evidence.
- Selected commerce and communication tables have RLS enabled and no anon/authenticated SELECT grant. Communications run/claim/prepare/welcome RPCs deny these roles.
- Fresh privilege inspection confirms `apply_recurring_mandate_event` and `resolve_razorpay_payment_attempt` are SECURITY DEFINER and executable by anon/authenticated. The full mandate function has no caller authorization guard. Supabase also reports exposed renewal/payment claim functions. These grants need scoped validation/correction on staging before trusting server-only financial facts for real-send rollout. No RPC was invoked to demonstrate an unauthorized mutation.
- Migration history lists only seven recorded migrations, although older schemas/functions exist. Do not replay all repository migrations. Inspect actual definitions and add only explicit forward migrations with preconditions.

## Current nine-workflow matrix

| Workflow | Rule | Selected EMAIL version | Current blockers |
| --- | --- | --- | --- |
| Welcome | DRAFT v2 | DRAFT v1 | Permanent permission, real signup consent, shop URL/address and test evidence |
| Cart recovery | DRAFT v4 | ACTIVE v1 | Current rule contains `cart_url: "http"`; server-owned pre-checkout cart capture and supported restore flow missing |
| Checkout recovery | ACTIVE v3 | ACTIVE v1 | No trusted checkout URL/address; no per-checkout scheduled subject binding; zero recent eligible recipients |
| Order confirmation | ACTIVE v5 | ACTIVE v2 DIRECT_CONTENT | Restricted window expired; enforce captured evidence independently of template placeholders; new controlled test |
| Payment failed | ACTIVE v3 | ACTIVE v1 | No trusted payment URL/address; exact failed-attempt and later-success suppression needed |
| Shipping update | DRAFT v2 | DRAFT v1 | Exact owned shipment/current status, captured settlement and tracking URL/address |
| Delivery confirmation | DRAFT v2 | DRAFT v1 | Exact delivered shipment, captured settlement and order URL/address |
| Product care | DRAFT v2 | DRAFT v1 | Delivery-specific due time and once-only identity; care URL/address; consent |
| Replenishment | DRAFT v2 | DRAFT v1 | Delivery/product-specific identity, later-purchase and subscription suppression; shop URL/address; consent |

Eight selected EMAIL versions map to Brevo provider-template IDs 18–20 and 22–26; order confirmation uses canonical direct content. Do not edit shared Brevo templates as a shortcut. Create new immutable staging direct-content versions where necessary and preserve original versions/deliveries.

## Link and frontend audit

`COMMUNICATION_BASE_URL` is the dashboard/API origin, not the customer storefront. Fresh HTTP GET checks: `/` redirects to `/login`; `/experience`, `/cart`, `/checkout` return 404.

The configured commerce origin is `https://shining-patterns-900607--uppermost-staging-q827fsqyv.framer.app`. Fresh HTTP GET checks: `/` redirects to `/ghee`; `/experience` returns 200; `/cart` and `/checkout` return 404. A 200 page is not proof that token/API integration works; that needs a controlled order and browser test.

Current variable resolver supplies name/message/order/amount/status fields. It does not resolve customer-bound payment/cart/checkout/tracking links. Arbitrary rule constants currently supply non-reserved keys. The compiler rejects missing placeholders and non-HTTPS URLs, but HTTPS alone does not prove ownership or purpose. Preflight only compiles declared local content; provider-template content parity needs verification if retained.

Existing `checkout_sessions.experience_token` and order token hash supply a server-owned basis for order/tracking links after ownership and hash checks. Tokens must never be returned in dashboard traceability, audit artifacts, analytics or provider notes.

`carts`/`cart_items` exist. Existing WhatsApp workflow preparation can copy prepared checkout order lines into communication-linked carts, but this is not a pre-checkout Framer cart producer. A cart-recovery event inferred solely from browser cart value is not a customer-owned restorable cart.

## Approaches and recommendation

Recommended: extend the existing engine with an EMAIL-only policy, durable send reservations, workflow subject facts and trusted link resolvers. Reuse run/recipient/outbox/message/delivery identities. Add small service-only policy/evidence tables rather than a second generic ledger or worker.

Repeatedly extending the existing short window fails the routine-testing goal. Setting global dry-run false violates requested WhatsApp isolation. A separate email queue/service would duplicate durable intent and deduplication unnecessarily. These alternatives are excluded by the user's requirements.

## Proposed design

### 1. Permanent mode and durable cap

Add `COMMUNICATION_STAGING_EMAIL_ENABLED`, default false, scoped to Preview branch staging. Exact environment, branch, database URL and communication base must all match; global dry-run must remain exactly true. Bind the explicit approved Framer customer origin separately. Production, other branches/databases and missing values fail closed.

Add a singleton server-only staging policy row with enabled flag, daily limit, rollout stage, activation epoch and per-workflow enabled flags. Environment switch AND database enabled must both pass. The database flag is the immediate off switch; environment changes also require redeploy. Start disabled and controlled-recipient-only. The user confirmed a cap of 50 provider attempts per Asia/Kolkata day during this audit.

Reserve cap capacity atomically immediately before provider access using a locked day bucket and durable attempt reservation unique on delivery plus attempt. Count every actual provider attempt, including explicit provider rejection and ambiguous outcome, conservatively against the cap. Duplicate QStash invocations cannot reserve twice or call twice. Invalid content/permissions do not consume cap. Unknown outcomes retain the reservation and enter RECONCILIATION_PENDING; no operator/transport retry can silently clear it. A retry after a proven non-acceptance consumes a new attempt budget and revalidates everything.

Do not use process-memory counters. Keep these tables/functions RLS-enabled, service-only, and deny PUBLIC/anon/authenticated EXECUTE and table access. Document cap/off-switch reasons and stop behavior. Remaining daily budget is operational metadata, not a customer field.

### 2. Verified delivery authorization

Load delivery, recipient, run, current rule, immutable template, customer and source subject through bounded owned reads. Require EMAIL/BREVO, current rule ACTIVE and mapped version ACTIVE; verify delivery/recipient/message/customer/run bindings and snapshot identity. A paused rule or superseded template blocks a queued staging send even if the old snapshot originally permitted it. Scope this stricter staging behavior without changing other-channel immutable snapshot semantics.

EVENT runs retain original outbox/event identity and server capture timestamp, not only a copied arbitrary status. Match exact allowlisted event type and subject. SCHEDULE runs retain immutable qualifying subject identity and qualifying source timestamp; manually running an unbound audience cannot invent an order or shipment. Verify rule conditions at send against the compact read model and load only the selected exact subject for content/finality.

Order confirmation always requires CONFIRMED/paid order and exactly one captured/confirmed correlated Razorpay settlement matching amount/currency/provider order, regardless of placeholders. Payment failed requires the event's failed attempt and owned pending order/checkout, correct provider binding, and no later capture/settlement; do not send a stale failure after successful retry. Shipping/delivery require owned matching shipment, expected normalized state and captured order; reject contradictory/stale events. Welcome uses the existing unique completed-signup intent and recorded consent.

A private authorization object binds delivery ID, customer/destination, rule/version, workflow, subject, content hash and policy epoch. Check it at delivery processing and revalidate/re-reserve via service-only database operation at the Brevo boundary. A copied JavaScript object, email destination or arbitrary status cannot authorize a send. The final reservation rechecks the current off switch, cap, state/ownership, consent and active bindings. Never authorize WhatsApp, SMS, Lemlist, OTP or legacy Brevo contact/welcome operations through this mode.

### 3. Marketing and fresh-only work

Preserve explicit marketing consent, opt-out/hard-bounce handling, quiet hours and durable weekly/cooldown reservations. No checkout recurring consent conversion to marketing consent. Quiet-hour behavior remains suppression for that run, as documented. New signup must create genuine consent evidence through the existing lead flow.

Use per-workflow activation timestamp/epoch and original event/delivery source timestamps. Re-enabling a workflow starts a new fresh-only epoch; queued work from disabled periods and prior runs cannot leak through. Never revive DRY_RUN, SUPPRESSED or ambiguous historical deliveries or use recovery/backfill to launch campaigns. Recovery of projections remains projection-only.

Scheduled eligibility reads bounded indexed projections, retaining exact cart/checkout or delivered-shipment identity and source timestamp. Use one logical once-only key per workflow/subject, independent of edited rule version or repeated schedule slot. Product care uses a new delivery's +1-day window; replenishment uses +30 days, suppressing later relevant purchase or active subscription. Do not shorten real customer timing to generate a pass.

### 4. Trusted variables and customer recovery

Reserve protected URL variables so rule constants and browser telemetry cannot override them. For order/tracking, construct the exact approved Framer `/experience?t=...` URL using owned checkout/order token and verify matching hash; verify matching shipment for shipping content. Shop/care links use configured, checked public Framer destinations. Business address remains approved operator configuration and cannot be invented.

For cart/checkout/payment recovery, add a narrow communication-recovery capability: high-entropy expiring token, hash stored server-side, bound to customer, subject, purpose and source epoch. Public resolution returns only safe cart lines and recovery intent, never saved identity/address/provider token/old quote token. GET does not charge or consume a quote. Framer opens its existing drawer, restores line choices, requests a fresh authoritative quote and uses existing prepare/verify idempotency. Recheck conversion/capture at resolution and at payment boundaries. Pending or activation-pending payments must not launch a second payment.

Add a narrow cart-capture contract for identified, consented pre-checkout customers; browser SKU/quantity/mode are proposed choices validated against catalog, never price or ownership proof. Use an existing proven identity/session capability; if none exists before checkout, require an explicit customer-bound consent/session capability instead of trusting analytics visitor ID or supplied customer/email. This is a frontend/backend integration dependency, not a generic anonymous cart-email endpoint.

The Framer code is external to this repository. Supply a separately labelled integration component/patch and contract, and verify actual publication before marking recovery workflows passed. Do not invent `/cart` or `/checkout` pages in the dashboard. Framer access/publication is a remaining dependency.

Pre-render all required subject/body/link variables before provider access; record actionable non-sensitive reasons such as SOURCE_EVENT_MISSING, CUSTOMER_BINDING_MISMATCH, CAPTURED_PAYMENT_REQUIRED, FAILED_ATTEMPT_STALE, SHIPMENT_STATUS_MISMATCH, REQUIRED_VARIABLE_MISSING, RECOVERY_LINK_UNAVAILABLE and LINK_ORIGIN_INVALID. Store field/key and reference IDs, never tokens or full provider payloads. Invalid data is permanent/suppressed as appropriate, not a retryable provider failure.

### 5. Provider and observability

Preserve existing transport signature verification, durable claims, acceptance correlation and monotonic callbacks. Tighten staging Brevo ambiguous HTTP outcomes: network errors, malformed success/missing ID and potentially accepted 5xx responses become RECONCILIATION_PENDING unless provider evidence proves non-acceptance. Do not change other providers' retry behavior as an unrelated refactor.

Create isolated immutable DIRECT_CONTENT versions for staging where required, compile reviewed local HTML and avoid altering shared provider templates. Inspect current Brevo sender/log responses before sends. Add a staged, ADMIN-only candidate-test path for exact DRAFT version/rule and exact new source event, controlled inbox only, through the same validations/cap/delivery ledger. This is a dedicated test authorization, not normal automation or ACTIVE bypass. Once event -> run -> delivery -> Brevo -> inbox evidence passes, activate that exact candidate using compare-and-set. Existing ACTIVE workflows remain disabled by the new policy until revalidated. This resolves the user's requirement to test DRAFT candidates before activating normal ACTIVE-only automation.

In Communications Deliveries show recipient email snapshot, safe order/subject reference, template key/version, status/reason, queued time, accepted/sent time and actual delivered time when a callback proves delivery. Do not relabel accepted time as delivered. Keep provider message ID/run/event links available for operator traceability. Existing server operator authentication remains mandatory; no tokens, full addresses or raw payloads are exposed. Snapshot recipient at send so later profile edits cannot rewrite history.

Brevo callbacks currently isolate projection failure after saving legacy events. Add bounded reconciliation from persisted callback receipts for the new staging lane so a lost projection does not silently lose unsubscribe evidence. Do not replay sends. Confirm suppression before any marketing send.

Expected table: `Recipient | Order / subject | Template / version | Status / reason | Queued | Sent | Delivered`.

## Exact implementation sequence and file scope

1. Update architecture communications extension and current communication/Framer contracts to describe the staging-only exception and recovery capability before product code changes. Preserve all payment/fulfilment invariants.
2. Inspect complete scoped RPC grants; add a forward staging remediation for unsafe commerce function grants while preserving service-role use. Do not invoke broad production migrations or rewrite financial functions/state.
3. Generate ordered migration names using installed Supabase CLI `migration new` after checking its help/version. Add policy, daily reservations, subject projection/receipts, recovery capability and recipient evidence fields/indexes/RLS/grants. Add guarded staging-only candidate content/data migrations separately; no historical inserts into campaign intent.
4. Add `lib/communications/stagingEmailAutomation.ts`, `stagingEmailFacts.ts`, `stagingEmailLinks.ts` (proposed names); extend `stagingEmailSafety.ts`, `sendSafety.ts`, `delivery.ts`, `preferences.ts`, `variables.ts`, `providers/send.ts` and narrowly `providers/http.ts`.
5. Extend `consumer.ts`, `rules.ts` and database run/recipient functions for original source IDs and scheduled subject snapshots. Keep current QStash route and outbox operations. Add fresh-only bounded scheduling/projection handlers and cross-channel isolation tests.
6. Add recovery/capture API modules under `app/api/communications/` with strict schemas, rate limits, origin checks and purpose-bound capabilities. Add external Framer integration artifact under `docs/integrations/` and update `FRAMER_COMMERCE_CONTRACT.md` / `UPPERMOST_FRAMER_INTEGRATION.md` without changing existing checkout bodies/hashes.
7. Extend `app/api/admin/communications/route.ts`, `lib/admin/communications.ts` and `components/operations/Communications.tsx` for bounded delivery traceability and controlled candidate tests. Preserve existing access policy and unrelated dashboard areas.
8. Add focused TypeScript and PGlite database tests in `tests/communications/` for all user-requested failures, transactional cap races, duplicate schedule/event/version changes, boundary revocation, paused rule, superseded template, stale source epoch, recipient edits, recovery token expiry/cross-customer use and ambiguous provider outcomes. Add recovery contract tests with fresh quote/idempotency checks.
9. Run focused suites, `npm run typecheck`, `npm test -- --maxWorkers=1`, `npm run build`, supported scoped lint and `git diff --check`. Report baseline/global lint failures separately. The audit itself freshly ran four existing focused files: 91/91 passed; no new implementation tests or full build/typecheck have run yet.
10. Review exact staging migration/config/deployment diff, deploy only branch staging/Preview, verify READY and alias/SHA/bindings. Reconfirm actual deployment configuration after redeploy; project configuration is not proof of deployed runtime values.
11. Roll out controlled tests in order below. No permanent workflow enablement until its complete evidence chain passes. Immediate rollback: disable DB policy and Preview mode, preserve ledger, leave global dry-run true, no historical delivery replay.

## Rollout and evidence acceptance

Order: order confirmation -> payment failed -> shipping update -> delivery confirmation -> welcome -> cart recovery -> checkout recovery -> product care -> replenishment. Each test uses a new valid event, verifies controlled destination before provider access, and stores source event ID, exact rule/version/run, delivery ID, provider message ID/log result and independent inbox confirmation. Provider ACCEPTED, DELIVERED or OPENED alone is not inbox evidence. Confirm duplicate source event does not produce a second provider call.

Use the existing signed/verified payment path with Razorpay test-mode evidence; do not manually mark a financial record captured/failed to simulate success. Verify test key context before causing payment activity. Shipping simulation uses the existing authenticated operator transition and does not create a real Shiprocket shipment. Scope all test events to fresh controlled subjects so optional WhatsApp test lanes cannot accidentally fire; inspect current independent WhatsApp flags/windows before each source event.

Product care and replenishment must pass a clock-controlled local integration test immediately. A genuinely new staging shipment becomes eligible after the configured real delay; an accelerated isolated synthetic staging fixture may prove plumbing only and must be labelled accordingly. Do not falsely report a new real +30-day replenishment pass in the same session, backdate commerce records or send to historical customers.

## Decisions and remaining dependencies

- User must identify controlled inboxes and how receipt evidence will be supplied; no current allowlist proves inbox ownership.
- Approved daily cap: 50 attempts/day in Asia/Kolkata.
- Customer storefront recovery behavior and Framer publication/access must be confirmed. No safe existing recovery handler was found in repository contracts. Default recommendation is the existing drawer plus a minimal restore component, not a new cart page.
- Validate/fix staging commerce RPC grants before a real-send readiness claim.
- Brevo sender/account logs and controlled inbox access are not yet verified.
- Actual QStash schedule settings/quotas and Framer analytics/consent integration need direct read-only inspection during implementation; persisted runs demonstrate activity but do not prove configuration.
- Product care/replenishment real-delay evidence necessarily extends beyond this implementation session unless an expressly labelled synthetic test is used.

No real sends, activation, migrations, configuration updates or deployment occurred during this audit.

# Staging EMAIL automation rollout — 15 December 2026

Repository implementation and controlled rollout are separate from nine-workflow end-to-end completion.

## Changes prepared

- Additive `staging_email_automation` migration: disabled-by-default policy, temporary CONTROLLED / receipt-gated OPEN stages, immediate DB stop flag, maximum 50 attempts per Asia/Kolkata day, per-workflow activation cutoffs, exact owned source subjects and durable attempt reservations. OPEN has no recipient allowlist or renewable window.
- Scoped corrections to anon/authenticated/PUBLIC EXECUTE grants on seven existing financial RPCs; service_role access preserved. No financial states or historical messages are rewritten.
- EMAIL delivery verifies exact deployment/customer bindings, current rule/version/category, original source, order settlement, failed attempt, shipment state, consent/opt-out, quiet hours, existing caps and purchase suppression. Brevo boundary revalidates and reserves immediately before HTTP. Ambiguous outcomes/persistence failures quarantine.
- Existing outbox/QStash/run/recipient/delivery architecture retained. EMAIL preparation uses a separate durable child so provider/fact preparation can recover independently. Historical sources cannot become campaigns after enable/re-enable.
- Trusted experience/recovery/shop/care/opt-out variables, customer-bound capabilities, strict public recovery/cart APIs. Existing checkout quote/prepare/verify contracts retain their bodies and pricing/idempotency authority.
- Communications Deliveries shows recipient snapshot, safe event/order reference, template/version, send state, callback state and separate queued/sent/delivered timestamps.
- External Framer adapter: `docs/integrations/framer-staging-email.ts`. Actual drawer source/editor was not available through the browser runtime; publication is unverified. Recovery readiness remains false until actual wiring/publication and safe checkout tests pass.

## Verification

Baseline plus new integration/unit tests exercise all nine fact paths locally, wrong customer/order, missing settlement, stale failed attempt, shipment mismatch, invalid URL/missing variables, consent denial, purchased cart, duplicate source/attempt, cap contention, switch/epoch revocation, production rejection, WhatsApp isolation, controlled candidate authorization and quota-denied marketing reservation rollback behavior.

- Final full suite: **64 files / 794 tests passed**, including the quota/cooldown regression.
- Latest focused SQL: 23 tests passed; boundary 15, provider 11 and recovery route 4 passed at their checkpoints.
- Typecheck passed. Local build passed with existing dashboard warnings. Scoped source lint: zero errors and three existing Communications unused-variable warnings. `git diff --check` passed (existing CRLF notices only).
- Independent review was limited to supplied source excerpts because child tools could not read the checkout. Its quota/cooldown finding was reproduced RED and fixed GREEN. This is not a clean independent whole-branch review claim.

## Staging configuration and evidence gate

Target only Supabase `jwsivyxapfnyaafdcdos`, Vercel Preview branch `staging`, API `https://staging.uppermost.store`, customer `https://shining-patterns-900607--uppermost-staging-q827fsqyv.framer.app`.

Preserve `COMMUNICATION_DRY_RUN=true`, all WhatsApp flags/windows, legacy allowlists and all Production configuration. Add branch-specific EMAIL enable/customer-origin/base/care variables only. The verified staging FAQ `/ghee/faq` returns 200 and contains storage/care information; use it for `care_url`.

Initial policy after deployment: CONTROLLED, controlled destination `vikaskumar.tech1@gmail.com`, limit 50, recovery_ready false, only ORDER_CONFIRMATION enabled. New genuine order capture is required; no old delivery is requeued or money state fabricated. Do not open recipient scope until the user independently confirms receipt and a correlated controlled delivery has Brevo delivery/open/click evidence. `comm_email_open` then clears controlled_email and starts a fresh OPEN epoch. A cap is not a permission to send to an ineligible customer.

The immediate stop action is `update communication_email_policy set enabled=false where singleton`, issued only against the staging project, or ADMIN `STOP_STAGING_EMAIL`. Pause/disable before repairing ambiguous work; never reset unknown provider outcomes to PENDING.

## Nine-workflow evidence matrix before the first genuine controlled event

| Workflow | Repository facts/guard tests | Remaining staging evidence / dependency |
| --- | --- | --- |
| Order confirmation | Passed | New genuine controlled paid order, event/run/delivery/Brevo evidence, user inbox receipt |
| Payment failed | Passed | Published recovery drawer, new genuine failed attempt; workflow disabled until validated |
| Shipping update | Passed | Exact new shipment event and controlled delivery; current rule/template DRAFT |
| Delivery confirmation | Passed | Exact new delivered shipment event; current rule/template DRAFT |
| Welcome | Passed | New completed consented signup; current rule/template DRAFT; zero existing canonical EMAIL marketing opt-ins at audit |
| Cart recovery | Passed | Published adapter, consent-bound new cart, actual one-hour eligibility; current rule DRAFT |
| Checkout recovery | Passed | Published adapter, new owned prepared checkout, actual one-hour eligibility; mode disabled despite existing ACTIVE rule/template |
| Product care | Local clock-controlled test passed | New delivered subject, consent, candidate/ACTIVE rule/template, real +1-day evidence |
| Replenishment | Local clock-controlled test passed | New delivered subject, consent, later-purchase/subscription checks, candidate/ACTIVE rule/template, real +30-day evidence |

No workflow is declared end-to-end complete by this matrix. Brevo ACCEPTED is not inbox proof. Same-day disposable local clock tests are not real staging delayed evidence. Shiprocket simulation events must be labelled simulation, not real courier delivery.

## Deployment record

Staging migration `20261215112522_staging_email_automation.sql` applied successfully. Post-apply verification: all seven new tables RLS-enabled and deny anon/authenticated SELECT; the seven scoped financial RPCs and new send RPC deny anon/authenticated EXECUTE and retain service_role execution. Policy remains disabled, CONTROLLED, 50/day, recovery_ready false, zero subjects and zero attempt reservations. The existing approved business address was inherited successfully.

Four new/overridden environment settings were created only for Preview branch `staging`: EMAIL_ENABLED=true, exact STAGING_CUSTOMER_ORIGIN, branch-specific COMMUNICATION_BASE_URL, and the verified staging FAQ care URL. Production and WhatsApp settings were not changed. READY deployment and controlled enablement are pending. No historical event or delivery has been replayed.

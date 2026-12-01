# Staging order-confirmation email

Scope: `staging` branch, Preview alias `staging.uppermost.store`, Supabase project `jwsivyxapfnyaafdcdos` only. No order creation, payment mutation, email send, historical delivery retry, or production rollout is part of this change.

The staging `/experience` page returned HTTP 404 on 1 December 2026; the root redirects to the dashboard login. The new canonical EMAIL version therefore removes the order link and `order_url` entirely. It uses `DIRECT_CONTENT`, leaving shared Brevo template #21 unchanged. `docs/staging-order-confirmation-email.json` is the reviewed canonical content; the migration embeds the same content and its database test checks equality.

For order-confirmation delivery, the worker loads the customer-owned confirmed/paid order and selects at most two linked Razorpay attempts filtered to `CAPTURED` and normalized `CONFIRMED`, with a bound provider payment ID. Exactly one settlement with matching amount/currency and provider identifiers is required. Failed attempts do not compete with the captured attempt; zero or multiple captures fail closed. Provider IDs and payment metadata are never included in message variables. Campaign constants cannot override payment status.

The worker marks a provider attempt only when its fetch adapter is invoked. Compilation/configuration errors before HTTP become permanent content failures; transport ambiguity and acceptance-persistence failures remain quarantined.

## Staging data rollout

Apply the ordered `*_staging_order_confirmation_content.sql` migration only through the explicitly selected staging project, with the transaction-local setting `uppermost.staging_project_ref=jwsivyxapfnyaafdcdos`. Without that explicit opt-in the migration is a no-op. The marker is an operator guard, not proof of project identity: the connection/project selection must also be verified. Never opt in on another project.

The migration locks the unique rule, checks the approved address and bound template, creates a new immutable version, supersedes the prior active version, and changes only the rule's EMAIL version binding plus its version/timestamp. It preserves rule constants, status, conditions, and existing runs/deliveries. It never edits old template content or Brevo provider templates.

Keep the existing staging email window expired during the initial code deployment. Once that exact staging commit is READY, bind the staging-only `COMMUNICATION_STAGING_ORDER_CONFIRMATION_VERSION_ID` to the new active version and renew the existing approved inbox's expiry for at most 30 minutes. Preserve `COMMUNICATION_DRY_RUN=true`, exact staging branch/database/base bindings and the exact recipient allowlist. Redeploy Preview to apply the variables, check READY and read back the configuration. Validate the authorization locally without invoking a sender. Only then signal the operator to create their new manual test order.

No old `RECONCILIATION_PENDING` delivery should be retried, reset, re-bound or updated. Its old immutable version and run snapshot remain historical evidence.

## Verification and rollback

Focused tests cover real variable/compiler behavior, missing/foreign/unpaid orders, failed/unverified/missing/duplicate payment evidence, binding conflicts, pre-HTTP compilation failures, transport ambiguity and the real migration on PGlite. Full suite, typecheck, build and scoped lint are required. Global lint already has unrelated errors; report them separately.

To stop the staging test lane, expire/disable its staging-only authorization and redeploy Preview. Do not reset deliveries. A code rollback uses a new staging commit restoring the affected application paths; do not deploy the old link-bearing email or restore the old ambiguous delivery. Keep the new content inactive until the payment resolver is present again.

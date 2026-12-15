# Staging order 000079: verified event facts regression

Date: 15 December 2026. Scope: staging project `jwsivyxapfnyaafdcdos` and Vercel Preview branch `staging` only.

## Incident and root cause

Read-only inspection confirmed order `UPM-20261215-000079` is CONFIRMED with captured, amount/currency-matched payment evidence. Its source event is `commerce.order.confirmed`. Delivery `86127949-bc4f-43be-9669-9392e41fd467` failed before Brevo with `REQUIRED_VARIABLE_MISSING:payment_status`; there are zero provider attempt reservations.

`comm_email_context` returned the verified `payment_status=CAPTURED` but omitted `facts.event_type`. `resolveMessageVariables` intentionally requires the verified event type before exposing the payment status. Payment-failed and shipment status aliases had the same SQL projection gap.

The forward migration replaces only this function and adds `event_type`, `at`, and the verified payment/shipment/order `status` after all existing ownership, event, payment and shipment guards. No renderer trust checks were loosened. Browser input and campaign constants remain unable to set these protected status variables. Existing function grants remain service-only.

## Verification before rollout

- Actual migrations run in disposable PGlite through `comm_email_inspect`, the real variable resolver, required-variable validation and HTML compilation.
- RED: four new rendering cases failed before the migration: order confirmation, payment failed, shipping update, delivery confirmation.
- GREEN: focused suite 3 files / 57 tests passed.
- Full suite: 64 files / 798 tests passed, exit 0.
- Typecheck and build passed, exit 0. Build emitted existing dashboard warnings.
- Standalone lint of the changed test found the pre-existing `no-explicit-any` helper at line 9; this patch adds no new lint violations.
- Compared the old/new SQL function: only the final verified fact projection changed.

## Staging database rollout

Applied migration `20261215120953_staging_email_verified_event_facts.sql`. Read-only post-apply verification confirmed the new projection and EXECUTE privileges: anon false, authenticated false, service_role true.

The failed delivery was not replayed or edited. Before/after values match: FAILED_PERMANENT, same suppression reason, retry_count 1, updated_at `2026-12-15T11:50:24.304289Z`, sent_at null, provider_message_id null, zero Brevo attempts. This migration contains no delivery-row updates.

A new genuine staging order using `vikaskumar.tech1@gmail.com` is required for the next controlled test. Do not reuse order 000079. No new send or inbox receipt is claimed by these integration tests. Controlled mode, daily limit, fresh cutoff, production and WhatsApp settings are unchanged. Framer/payment UI is unavailable to the current automation runtime; genuine checkout and inbox confirmation remain external evidence requirements.

# Staging email automation implementation plan

> **For agentic workers:** Use superpowers:executing-plans; implement in this staging checkout. Steps use checkboxes for tracking.

**Goal:** All nine EMAIL workflows use durable, fresh, verified staging subjects and a 50-attempt IST daily budget without renewable windows or a permanent recipient allowlist.
**Architecture:** Extend the existing rule/run/recipient/outbox/delivery engine. Supabase revalidates subject facts and atomically reserves sends; the Brevo boundary revalidates the same context. Framer retains the drawer and checkout.
**Tech Stack:** Next.js, TypeScript, Postgres/Supabase, QStash, Brevo, Vitest/PGlite.
**Spec:** `docs/superpowers/specs/2026-12-15-staging-email-automation-design.md`, approved by user; first inbox `vikaskumar.tech1@gmail.com`, unrestricted valid staging recipients only after receipt confirmation.

## Global constraints

- Exact Preview/staging/database/API-base/customer-origin bindings; global dry-run true, WhatsApp and production unchanged.
- Immediate DB off switch; 50 Brevo attempts per Asia/Kolkata day; no historical campaign backfill.
- First controlled phase is temporary; open phase has no recipient allowlist or renewable window.
- Normal sends require ACTIVE current rule/template and matching customer/event/order/payment/shipment facts.
- Marketing consent, opt-out, quiet hours, caps, purchase suppression and durable dedupe remain enforced.
- All money/checkout authority remains in existing commerce code. Recovery never charges on GET.

## Review focus

- Revocation/customer edit between render and HTTP must block: boundary comparison tests.
- Duplicate schedule slots/rule edits must not resend one subject: unique subject receipt SQL tests.
- Ambiguous 5xx/timeout or acceptance-persistence failure must quarantine: provider tests.
- New epoch must exclude old sources even if delivery is new: cutoff SQL tests.
- Recovery cannot expose identity, old quote tokens or charge pending payments: route tests.

## Tasks / progress ledger

- [ ] Task 1: database guards, source facts and permissions. Add failing PGlite tests, observe RED, generate migration with CLI, implement policy/context/reservation/scheduling/recovery, verify GREEN. Interfaces: `comm_email_context(delivery,context)`, `comm_email_reserve(delivery,context,fingerprint)`, `comm_email_dispatch(context)`.
- [ ] Task 2: EMAIL delivery/provider integration. Add failing boundary tests, observe RED, implement `stagingEmailAutomation.ts` and trusted links; isolate new mode in `delivery.ts` and `providers/send.ts`, verify GREEN. No shared-provider retry changes.
- [ ] Task 3: recovery and frontend contract. Test capability expiry/ownership/purchase checks, implement safe resolver/unsubscribe and external drawer bridge artifact. Record Framer publication separately.
- [ ] Task 4: operator traceability and controlled rollout operations. Test bounded authorized delivery enrichment; add recipient/reference/version/send/delivery fields and candidate test/policy controls.
- [ ] Task 5: migration content, fresh tests and staging rollout. Run focused/full tests, typecheck/build/scoped lint/diff checks; fresh review; report evidence before staging deploy. Only new genuine controlled event can produce first send. Wait for inbox receipt before open stage. Verify each workflow separately.

Ruling: continue natively without another plan approval round because the user explicitly approved implementation and specified staged sending/deployment. Use the existing staging checkout; preserve pre-existing changes. The database remains disabled until local verification and staged rollout.

## Execution evidence

- Tasks 1/2 repository implementation: policy/context/final reservation, source subjects, scoped grants, durable cap and channel-isolated delivery implemented. Initial module tests failed RED; migration compatibility and cap/cooldown regressions reproduced and fixed. Full suite checkpoint: 64 files / 793 tests passed; final added cap regression makes the next full run 794.
- Task 3 backend APIs and executable external Framer adapter implemented. Actual Framer publication blocked: browser runtime fails Windows sandbox setup before inventory. `recovery_ready` stays false. No recovery end-to-end completion claim.
- Task 4 Deliveries projection and controlled candidate/open/stop operations implemented. Public contacts/tokens/full addresses are not exposed.
- Typecheck and build passed; scoped source lint: zero errors, three pre-existing Communications unused-variable warnings.
- Fresh independent whole-branch review could not read files because child execution failed and escalation stalled. A partial review of supplied source excerpts found cap denial consuming marketing cooldown. Regression observed RED (one reservation), fixed by checking the locked daily quota first, verified GREEN (zero reservations). This is not a clean whole-branch review verdict.
- Ruling: controlled staging rollout may proceed after green final tests, with only the existing ACTIVE order-confirmation workflow enabled. Unpublished recovery and untested workflows remain blocked. OPEN still requires the user's actual controlled inbox receipt and provider evidence.

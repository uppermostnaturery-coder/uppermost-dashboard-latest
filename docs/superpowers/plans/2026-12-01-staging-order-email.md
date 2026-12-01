# Staging order confirmation email implementation plan

User-approved scope: resolve persisted captured payment facts, remove the order link when the staging experience page is unavailable, classify validation before HTTP as permanent, test and deploy staging, then renew the existing recipient restriction. No orders or emails are created; old ambiguous deliveries and production are untouched.

- [x] Add failing tests for captured/failed/duplicate/missing payment evidence and pre-send compilation errors.
- [x] Load one customer-owned confirmed order and its unique verified captured settlement. Reject missing/conflicting evidence; campaign constants cannot override payment status.
- [x] Mark a provider attempt only at the actual HTTP boundary, preserving ambiguous transport and acceptance-persistence outcomes.
- [x] Create an ordered, explicitly staging-gated migration for a new immutable link-free EMAIL version using DIRECT_CONTENT. Preserve company_address and old delivery/version snapshots.
- [x] Verify full canonical compilation, missing-data failures, full tests, typecheck, build and scoped lint; review the diff.
- [ ] Commit and push staging only. Apply the staging data migration, verify deployment READY, then renew the existing approved inbox/version window and redeploy Preview. Verify guards without sending.

Evidence: staging `/experience` returned HTTP 404; `/` redirects to `/login`. No customer token is needed or read for the link-free fallback.

Execution: inline in the existing clean staging checkout, as requested. No new branch/worktree. Review focuses on ownership, settlement cardinality, no token exposure, unchanged old delivery, and retaining fail-closed dry-run/window checks.

Validation: payment/compilation regressions observed RED then GREEN. Full suite 556/556, typecheck, build and scoped lint pass. Global lint retains the baseline 49 errors/47 warnings. Missing-template migration precondition also reproduced RED and fixed with strict bindings. Migration filename aligned to staging's recorded version 20261201074656. Saved staging template compiles and matches the reviewed canonical JSON; missing address/payment/order-number checks reject compilation.

Review: an independent reviewer approved the supplied exact code/migration logic, finding no critical/important issues. Its shell access was blocked, so this review did not independently inspect files or execute tests. No runtime facts rely on that review alone.

Ruling: use a new DIRECT_CONTENT version because staging /experience is 404 and shared Brevo #21 must remain untouched. This changes the staging email to the reviewed canonical layout. Ruling: explicit project selection plus a transaction-local staging marker controls the data migration; the marker alone is not project authentication. Both are required operationally.

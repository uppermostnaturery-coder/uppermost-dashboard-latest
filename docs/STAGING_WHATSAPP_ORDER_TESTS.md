# Restricted staging WhatsApp Order Confirmation tests

Local implementation and migration draft only. No configuration, database, Meta,
rule activation, deployment, event replay or actual send is authorized by this file.

## Existing restrictions and the exception

`dispatchWhatsAppWorkflows()` previously always called the workflow dispatcher
with `p_dry=true`. The existing run keeps that dry-run snapshot, and both
`sendDelivery()` and `sendProvider()` independently suppress global dry-run sends.
`isAllowedTestDestination()` also rejects all ordinary test destinations while
global dry-run is enabled. The old dormant E2E gate is bound to ORDER_SHIPPED and
retains its behavior, sharing its existing verified server-context check through
the pure staging configuration module. Database access in the new gate is lazy,
so disabled gates and other providers do not initialize the database client.

The new dispatcher calls the original dispatcher with `p_dry=true`, then opts in
only fresh ORDER_CONFIRMATION runs before any audience snapshot, in the same
transaction. All other workflows retain their original run flags. The existing
outbox, QStash publication, recipient preparation and delivery claims are reused.
No delivery or historical intent is reset, replayed, or re-created.

At delivery, a service-only read RPC checks the full owned-order/payment,
workflow/run/message/recipient, consent/STOP, template, approved Meta mapping,
freshness, authorization window and available budget. An opaque in-process
capability can bypass only the WhatsApp-specific suppression and recipient gates.
At the provider boundary, template content, artifact identity, rendered parameters,
runtime identity, phone allowlist and expiry are checked again. An atomic RPC
locks the window budget and phone (using the existing STOP lock), revalidates the
database snapshot, and records an immutable attempt **before** HTTP.

One order and one delivery can spend at most one attempt, even across windows.
A lost reservation response or provider failure is quarantined as
RECONCILIATION_PENDING. No automatic retries after provider access. A failed,
expired or revoked window never restores a spent attempt. A crash after reserving
can spend allowance without sending; this is deliberate to avoid duplicate sends.
The database reservation is the authorization point; no database lock spans HTTP.

## Migrations (correction requires separate approval)

`supabase/migrations/20261204083747_restricted_whatsapp_order_tests.sql` is already applied to staging (operator-confirmed). It added:

- RLS-protected service-only windows (1–5 approved phones, 1–10 attempts,
  maximum 30 minutes, active ADMIN approval, current reviewed build/sender binding).
- Immutable attempts, unique by delivery and by order, with a serialized window budget.
- A restricted dispatcher plus read authorization and one-use reservation RPCs.

It creates no authorization windows, changes no existing rules/templates, and
grants no browser access. Do not rerun the historical migration. Any future
application must be separately approved for project `jwsivyxapfnyaafdcdos` only.
An opt-in flag without the migration fails closed. No provider call is made to
verify payment: the existing verified reconciliation records are the authority.

## Configuration proposal (do not apply yet)

All values are server-side and scoped to the `staging` branch's Preview environment.
No `.env` file was changed. Values below are review inputs, not active settings.

| Variable | Proposed value / condition |
| --- | --- |
| `COMMUNICATION_DRY_RUN` | Keep exactly `true`. |
| `COMMUNICATION_STAGING_WHATSAPP_ORDER_ENABLED` | New opt-in; absent/false is disabled. Set `true` only after separate approval. |
| `COMMUNICATION_STAGING_WHATSAPP_ORDER_WINDOW_ID` | New UUID of the reviewed durable window below. No individual order IDs. |
| `COMMUNICATION_E2E_REVIEWED_BUILD_SHA` | Reuse existing binding; exact deployed `VERCEL_GIT_COMMIT_SHA`. |
| `COMMUNICATION_ALLOWED_TEST_PHONES` | Reuse the existing authorized phone list; each recipient must also be in the window's list. |
| `VERCEL_ENV` / `VERCEL_GIT_COMMIT_REF` | Exactly `preview` / `staging`. |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://jwsivyxapfnyaafdcdos.supabase.co` |
| `COMMUNICATION_BASE_URL` | `https://staging.uppermost.store` |
| `WHATSAPP_APP_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_PHONE_NUMBER_ID` | Existing reviewed numeric staging identities, bound into the window. |
| `WHATSAPP_ACCESS_TOKEN` | Existing server-only credential; do not copy into a window or logs. |

The template and rule must already be ACTIVE through their existing separately
approved lifecycle. This implementation never activates either. The artifact must
be APPROVED and map to `uppermost_order_confirmation_v1`, ID `1449102433837178`,
language `en`. Body keys must be `name`, `order_number`, `total_formatted`.
The window pins the exact immutable template version. Existing Email, SMS, OTP,
production, and other WhatsApp workflows receive no new authorization.

## Window issuance SQL proposal (do not execute)

After separately approving the migration and configuration, review a single
window for a small number of **new initial orders**. No per-order setup is needed.
The window starts at database issuance time; orders must be created and paid after
that time, with a new correlated order-confirmed outbox event. Recovery-only,
historical, pre-window, generic template-test and previously attempted orders fail.
Do not weaken freshness or reset records to include an older order.

```sql
-- REVIEW ONLY. NULL/empty inputs intentionally fail closed.
do $reviewed_window$
declare
  actor uuid := null;       -- Reviewed, active ADMIN user ID
  approval uuid := null;    -- Unique operator approval reference
  phones text[] := '{}';    -- Reviewed canonical +<country><number> values
  reviewed_build text := null;
  app text := null;
  waba text := null;
  sender text := null;
  result uuid;
  version_id uuid := 'd3ca6319-853b-4c82-850a-9a359c1f6735';
begin
  if current_setting('uppermost.staging_project_ref',true)
       is distinct from 'jwsivyxapfnyaafdcdos'
     or actor is null or approval is null or cardinality(phones)=0
     or reviewed_build is null or app is null or waba is null or sender is null then
    raise exception 'REVIEWED_STAGING_INPUTS_REQUIRED';
  end if;
  -- The marker is an operator guard, not proof of project identity.
  -- Independently verify the selected connection/project before execution.
  perform 1 from public.communication_template_versions v
    join public.communication_templates t on t.id=v.template_id
    join public.communication_template_provider_artifacts a on a.template_version_id=v.id
    where v.id=version_id and v.status='ACTIVE' and v.channel='WHATSAPP'
      and v.category='TRANSACTIONAL'
      and t.logical_key='UPPERMOST_WHATSAPP_ORDER_CONFIRMATION_V1'
      and a.provider='META_WHATSAPP' and a.provider_status='APPROVED'
      and a.provider_template_id='1449102433837178'
      and a.provider_template_name='uppermost_order_confirmation_v1'
      and a.provider_language='en';
  if not found then raise exception 'APPROVED_ACTIVE_ORDER_TEMPLATE_REQUIRED';end if;
  insert into public.communication_whatsapp_order_test_windows
    (approval_ref,approved_by,template_version_id,recipient_phones,context,expires_at,max_sends)
  values (approval,actor,version_id,phones,jsonb_build_object(
    'project_ref','jwsivyxapfnyaafdcdos','base_url','https://staging.uppermost.store',
    'environment','preview','branch','staging','dry_run',true,
    'build_sha',reviewed_build,'reviewed_build_sha',reviewed_build,
    'app_id',app,'waba_id',waba,'sender_id',sender),
    clock_timestamp()+interval '20 minutes',3)
  returning id into result;
  raise notice 'Reviewed authorization window: %',result;
end
$reviewed_window$;
```

After future approved setup, create fresh paid orders normally. No manual RUN_RULE,
retry/reset, cron replay or historical event replay is needed or permitted here.
An affirmative current WhatsApp transactional preference is required in addition
to the phone allowlist; an opt-out prevents reservation.

## Rollback proposal (do not execute)

Disable the new opt-in flag or let the short window expire; global dry-run stays
`true`. With separate approval, set the specific window's `revoked_at` to
`clock_timestamp()` (idempotently). Keep the immutable attempt ledger; do not
delete, truncate, restore allowance, or requeue anything. Disable the restricted opt-in before any code rollback; reverting code alone
does not guarantee all restricted recipients remain dry. Leave the schema dormant.

Tests use synthetic credentials, mocked HTTP/RPCs and in-memory PGlite only.
They cannot establish actual Meta delivery, deployed configuration or migration
state. No actual messages or connected-database writes were used in implementation.

## Phone correction and fresh retest prerequisites (8 December 2026)

The failed restricted test used a ten-digit raw customer phone and a matching
saved canonical phone with country code 91. Restricted SQL instead prefixed only
'+', so the dispatcher left the run dry and authorization could not verify the
binding. Expiry was not the original failure: the delivery existed before expiry.
No allowance was consumed and no Meta request was made (operator-supplied evidence).

The forward migration
`supabase/migrations/20261208104210_restricted_whatsapp_order_phone_normalization.sql`
replaces only the restricted snapshot and dispatcher functions. It strips
non-digits, adds '+91' only for exactly ten digits, otherwise prefixes '+',
requires canonical format (10-15 digits, first digit nonzero), and verifies exact
equality with `customers.normalized_phone` before window-recipient and STOP checks.
Missing, invalid or inconsistent identities fail closed. Existing international
and formatted inputs retain commerce policy; this is not new country inference.

Restricted delivery independently verifies the current raw/saved pair and its
exact match to the database-issued capability destination. That canonical phone
passes through the delivery allowlist and provider reservation; Meta receives its
digits without '+'. The pure verifier does not import the database-initializing
commerce customer module. Email, SMS, OTP, other WhatsApp lanes and production
retain their destination selection and authorization behavior. In particular, the
older dormant ORDER_SHIPPED gate is outside this correction and still has its
historical normalization behavior; changing that gate requires separate scope.

Local verification uses mocked HTTP and in-memory PGlite with actual ordered
migrations. It covers normalization, upgrade compatibility and preserved function
attributes/ACLs, denied identity/consent/STOP/payment/ownership/event/template/window
bindings, expiry and irreversible duplicate reservation. These tests do not prove
the current deployed configuration, database state, transport or Meta delivery.

The following are separate, later approved staging steps, not actions performed
by this change:

1. Review and apply only the new forward migration to the independently verified
   staging project. Confirm existing signatures, SECURITY INVOKER, empty search
   paths, service-role permissions and RLS. Preserve all customer and attempt rows.
2. Deploy the corrected staging code; verify the deployed build and reviewed-build
   SHA agree, and the project/base URL/environment/branch/sender bindings are exact.
   Keep global `COMMUNICATION_DRY_RUN=true`.
3. Read current eligibility without changing it: raw/saved phone agreement,
   environment allowlist, affirmative transactional consent and no STOP record;
   exact ACTIVE rule/template version, APPROVED provider artifact and three body
   parameters; healthy outbox/QStash/delivery processing. Missing approval or
   consent is a blocker for a separate authorized action, never a reason to relax
   the gate or edit a customer phone as a workaround.
4. Only after separate approval, issue a new short authorization window pinned to
   the corrected deployed build/sender and reviewed canonical recipients. The old
   expired window is unusable even with unused allowance. Use its new UUID only
   through separately approved staging configuration; do not reuse old IDs here.
5. Create a fresh initial order normally after window issuance. Require captured
   verified payment, matching amount/currency and a fresh correlated confirmation
   event. Let normal workers dispatch, snapshot, claim and reserve once before
   expiry. Do not replay/reset the historical failed order, intent, run or delivery.
6. Inspect normalized delivery state, immutable attempt count and provider message
   ID, then allow expiry or separately revoke the window. A consumed or ambiguous
   attempt must never be restored or automatically resent.

Rollback: stop the restricted opt-in or separately revoke/expire its window while
keeping global dry-run true. Preserve the attempt ledger. Prefer leaving the
corrected functions dormant. If source rollback is explicitly required later,
prepare another ordered migration restoring both prior function definitions;
do not edit migration history, drop the schema or restore spent allowance.

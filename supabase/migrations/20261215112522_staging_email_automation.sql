-- Additive staging EMAIL lane. Disabled by default; no historical source scan.
create table public.communication_email_policy(
 singleton boolean primary key default true check(singleton),enabled boolean not null default false,
 stage text not null default 'CONTROLLED' check(stage in ('CONTROLLED','OPEN')),
 controlled_email text,business_address text,daily_limit integer not null default 50 check(daily_limit between 1 and 50),
 customer_origin text not null default 'https://shining-patterns-900607--uppermost-staging-q827fsqyv.framer.app',
 fresh_after timestamptz not null default now(), receipt_confirmed_at timestamptz, recovery_ready boolean not null default false,updated_at timestamptz not null default now(),
 check(stage<>'OPEN' or receipt_confirmed_at is not null)
);
insert into public.communication_email_policy(singleton) values(true);
update public.communication_email_policy set business_address=(select nullif(btrim(action_config->'variables'->>'company_address'),'') from public.communication_rules where name='UPPERMOST_ORDER_CONFIRMATION_V1' and status='ACTIVE' order by updated_at desc limit 1) where singleton;
create table public.communication_email_workflows(
 workflow text primary key,rule_name text unique not null,enabled boolean not null default false,fresh_after timestamptz not null default now()
);
insert into public.communication_email_workflows(workflow,rule_name) values
 ('WELCOME','UPPERMOST_WELCOME_V1'),('CART_RECOVERY','UPPERMOST_CART_RECOVERY_V1'),('CHECKOUT_RECOVERY','UPPERMOST_CHECKOUT_RECOVERY_V1'),
 ('ORDER_CONFIRMATION','UPPERMOST_ORDER_CONFIRMATION_V1'),('PAYMENT_FAILED','UPPERMOST_PAYMENT_FAILED_V1'),('SHIPPING_UPDATE','UPPERMOST_SHIPPING_UPDATE_V1'),
 ('DELIVERY_CONFIRMATION','UPPERMOST_DELIVERY_CONFIRMATION_V1'),('PRODUCT_CARE','UPPERMOST_PRODUCT_CARE_V1'),('REPLENISHMENT','UPPERMOST_REPLENISHMENT_REMINDER_V1');
create table public.communication_email_subjects(
 id uuid primary key default gen_random_uuid(),workflow text not null references public.communication_email_workflows,
 customer_id uuid not null references public.customers,subject_id uuid not null,source_outbox_id uuid references public.integration_outbox,
 order_id uuid references public.orders,payment_attempt_id uuid references public.payment_attempts,shipment_id uuid references public.shipments,cart_id uuid references public.carts,
 expected_status text,source_at timestamptz not null,due_at timestamptz not null,expires_at timestamptz not null,
 run_id uuid references public.communication_runs,created_at timestamptz not null default now(),
 unique(workflow,subject_id)
);
create index communication_email_subjects_due on public.communication_email_subjects(due_at,id) where run_id is null;
create unique index communication_email_subject_run on public.communication_email_subjects(run_id) where run_id is not null;
create table public.communication_email_candidate_tests(
 delivery_id uuid primary key references public.message_deliveries,rule_id uuid not null references public.communication_rules,
 version_id uuid not null references public.communication_template_versions,actor_id uuid not null,rule_snapshot jsonb not null,version_snapshot jsonb not null,created_at timestamptz not null default now()
);
create table public.communication_email_days(day date primary key,attempts integer not null default 0 check(attempts between 0 and 50));
create table public.communication_email_attempts(
 delivery_id uuid not null references public.message_deliveries,attempt integer not null,day date not null references public.communication_email_days,
 fingerprint text not null,created_at timestamptz not null default now(),primary key(delivery_id,attempt)
);
create table public.communication_email_links(
 token_hash text primary key,customer_id uuid not null references public.customers,subject_id uuid references public.communication_email_subjects,
 purpose text not null check(purpose in ('RECOVERY','UNSUBSCRIBE','CART_SESSION')),
 expires_at timestamptz not null,created_at timestamptz not null default now()
);
-- Legacy Brevo analytics is provisioned outside commerce migration history.
do $$ begin if to_regclass('public.brevo_email_events') is not null then
 create index if not exists communication_email_brevo_suppression on public.brevo_email_events((lower(btrim(email)))) where event in ('unsubscribed','hard_bounce','blocked');
end if;end $$;
alter table public.message_deliveries add column recipient_email text,add column email_reference text,add column source_event_id uuid;

create function private.email_context_valid(p_context jsonb) returns boolean language sql immutable set search_path='' as $$
 select coalesce(p_context->>'environment'='preview' and p_context->>'branch'='staging'
 and p_context->>'project_ref'='jwsivyxapfnyaafdcdos' and p_context->>'base_url'='https://staging.uppermost.store'
 and p_context->'dry_run'='true'::jsonb and p_context->>'customer_origin'='https://shining-patterns-900607--uppermost-staging-q827fsqyv.framer.app',false);
$$;

-- Source capture is exception-isolated by the consumer, never called from checkout.
create function public.comm_email_capture(p_outbox uuid,p_context jsonb) returns integer language plpgsql set search_path='' as $$
declare e public.integration_outbox;pol public.communication_email_policy;w text;sid uuid;stamp timestamptz;wf public.communication_email_workflows;n integer:=0;
begin
 if not private.email_context_valid(p_context) then return 0;end if;
 select * into pol from public.communication_email_policy where singleton;
 if not pol.enabled then return 0;end if;
 select * into e from public.integration_outbox where id=p_outbox and provider='COMMUNICATIONS' and operation='EVENT' and customer_id is not null;
 if not found or coalesce((e.payload->>'projection_only')::boolean,false) then return 0;end if;
 stamp:=least(e.created_at,coalesce((e.payload->>'at')::timestamptz,e.created_at));
 if stamp<pol.fresh_after then return 0;end if;
 w:=case when e.event_type='lead.completed' then 'WELCOME' when e.event_type='commerce.order.confirmed' then 'ORDER_CONFIRMATION'
 when e.event_type='commerce.payment.changed' and e.payload->>'status'='FAILED' then 'PAYMENT_FAILED'
 when e.event_type='commerce.shipment.changed' and upper(replace(e.payload->>'status',' ','_'))='DELIVERED' then 'DELIVERY_CONFIRMATION'
 when e.event_type='commerce.shipment.changed' and upper(replace(e.payload->>'status',' ','_')) in ('SHIPPED','ORDER_SHIPPED','IN_TRANSIT','OUT_FOR_DELIVERY') then 'SHIPPING_UPDATE' end;
 if w is null then return 0;end if;
 sid:=case w when 'WELCOME' then e.customer_id when 'ORDER_CONFIRMATION' then (e.payload->>'order_id')::uuid when 'PAYMENT_FAILED' then (e.payload->>'payment_id')::uuid else (e.payload->>'shipment_id')::uuid end;
 for wf in select * from public.communication_email_workflows where workflow=w or (w='DELIVERY_CONFIRMATION' and workflow in ('PRODUCT_CARE','REPLENISHMENT')) loop
  if not wf.enabled or stamp<wf.fresh_after then continue;end if;
  insert into public.communication_email_subjects(workflow,customer_id,subject_id,source_outbox_id,order_id,payment_attempt_id,shipment_id,expected_status,source_at,due_at,expires_at)
  values(wf.workflow,e.customer_id,sid,e.id,(e.payload->>'order_id')::uuid,(e.payload->>'payment_id')::uuid,(e.payload->>'shipment_id')::uuid,
   e.payload->>'status',stamp,stamp+case wf.workflow when 'PRODUCT_CARE' then interval '1 day' when 'REPLENISHMENT' then interval '30 days' else interval '0' end,
   stamp+case wf.workflow when 'PRODUCT_CARE' then interval '2 days' when 'REPLENISHMENT' then interval '31 days' else interval '1 day' end)
  on conflict(workflow,subject_id) do nothing;n:=n+1;
 end loop;return n;
end $$;

-- Validate before render and again in the final reservation. No browser facts enter here.
create function public.comm_email_context(p_delivery uuid,p_context jsonb) returns jsonb language plpgsql set search_path='' as $$
declare pol public.communication_email_policy;d public.message_deliveries;m public.customer_messages;rec public.communication_run_recipients;
 run public.communication_runs;r public.communication_rules;v public.communication_template_versions;t public.communication_templates;
 s public.communication_email_subjects;wf public.communication_email_workflows;c public.customers;o public.orders;p public.payment_attempts;sh public.shipments;
 cs public.checkout_sessions;f public.communication_customer_features;pref boolean;email_purpose text;cnt integer;hour_value integer;qh jsonb;facts jsonb:='{}';e public.integration_outbox;candidate boolean;
begin
 if not private.email_context_valid(p_context) then return jsonb_build_object('reason','STAGING_EMAIL_CONFIGURATION_INVALID');end if;
 select * into pol from public.communication_email_policy where singleton;
 if not pol.enabled then return jsonb_build_object('reason','STAGING_EMAIL_DISABLED');end if;
 if pol.customer_origin is distinct from p_context->>'customer_origin' then return jsonb_build_object('reason','LINK_ORIGIN_INVALID');end if;
 select * into d from public.message_deliveries where id=p_delivery;
 if not found or d.channel<>'EMAIL' or d.provider<>'BREVO' or d.status<>'SENDING' then return jsonb_build_object('reason','EMAIL_DELIVERY_NOT_SENDABLE');end if;
 select * into m from public.customer_messages where id=d.customer_message_id;
 select * into rec from public.communication_run_recipients where id=d.run_recipient_id;
 select * into run from public.communication_runs where id=rec.run_id;
 select * into r from public.communication_rules where id=run.rule_id;
 select * into v from public.communication_template_versions where id=d.template_version_id;
 select * into t from public.communication_templates where id=v.template_id;
 select exists(select 1 from public.communication_email_candidate_tests ct where ct.delivery_id=d.id and ct.rule_id=r.id and ct.version_id=v.id
  and ct.rule_snapshot=to_jsonb(r) and ct.version_snapshot=to_jsonb(v) and pol.stage='CONTROLLED' and ct.created_at>=pol.fresh_after
  and exists(select 1 from public.admin_memberships where user_id=ct.actor_id and active and role='ADMIN')) into candidate;
 if r.id is null or (r.status<>'ACTIVE' and not(candidate and r.status='DRAFT')) or r.version<>run.rule_version or r.action_config->'templates'->>'EMAIL' is distinct from v.id::text
 or v.id is null or (v.status<>'ACTIVE' and not(candidate and v.status='DRAFT')) or v.channel<>'EMAIL' or (t.status<>'ACTIVE' and not(candidate and t.status='DRAFT')) then return jsonb_build_object('reason','ACTIVE_RULE_TEMPLATE_REQUIRED');end if;
 if (r.valid_from is not null and r.valid_from>now()) or (r.valid_until is not null and r.valid_until<=now()) then return jsonb_build_object('reason','RULE_OUTSIDE_VALIDITY');end if;
 select * into s from public.communication_email_subjects where run_id=run.id;
 select * into wf from public.communication_email_workflows where workflow=s.workflow;
 if s.id is null or wf.rule_name is distinct from r.name or not wf.enabled then return jsonb_build_object('reason','SOURCE_SUBJECT_REQUIRED');end if;
 if t.logical_key is distinct from wf.rule_name then return jsonb_build_object('reason','TEMPLATE_WORKFLOW_MISMATCH');end if;
 if s.workflow in ('CART_RECOVERY','CHECKOUT_RECOVERY','PAYMENT_FAILED') and not pol.recovery_ready then return jsonb_build_object('reason','RECOVERY_FRAMER_NOT_READY');end if;
 if run.event_context->>'email_subject_id' is distinct from s.id::text then return jsonb_build_object('reason','SOURCE_EVENT_MISMATCH');end if;
 if s.source_at<greatest(pol.fresh_after,wf.fresh_after) or d.created_at<pol.fresh_after or now()<s.due_at or now()>=s.expires_at then return jsonb_build_object('reason','SOURCE_OUTSIDE_FRESH_WINDOW');end if;
 if m.customer_id is distinct from s.customer_id or rec.customer_id is distinct from s.customer_id or run.subject_customer_id is distinct from s.customer_id
 or (m.order_id is not null and m.order_id is distinct from s.order_id) then return jsonb_build_object('reason','CUSTOMER_BINDING_MISMATCH');end if;
 select * into c from public.customers where id=s.customer_id;
 if c.id is null or c.email is null or c.email !~ '^[^[:space:]@,]+@[^[:space:]@,]+[.][^[:space:]@,]+$' or lower(btrim(c.email)) is distinct from c.normalized_email then return jsonb_build_object('reason','INVALID_CUSTOMER_EMAIL');end if;
 if pol.stage='CONTROLLED' and lower(btrim(c.email)) is distinct from lower(btrim(pol.controlled_email)) then return jsonb_build_object('reason','CONTROLLED_RECIPIENT_REQUIRED');end if;
 if pol.stage='OPEN' and pol.receipt_confirmed_at is null then return jsonb_build_object('reason','CONTROLLED_RECEIPT_REQUIRED');end if;
 email_purpose:=case when s.workflow in ('WELCOME','CART_RECOVERY','CHECKOUT_RECOVERY','PRODUCT_CARE','REPLENISHMENT') then 'MARKETING' else 'TRANSACTIONAL' end;
 if v.category is distinct from email_purpose then return jsonb_build_object('reason','TEMPLATE_CATEGORY_MISMATCH');end if;
 select allowed into pref from public.communication_preferences where customer_id=c.id and channel='EMAIL' and communication_preferences.purpose=email_purpose;
 if pref is false or (email_purpose='MARKETING' and pref is distinct from true) then return jsonb_build_object('reason','CONSENT_REQUIRED');end if;
 if exists(select 1 from public.brevo_email_events where lower(btrim(email))=c.normalized_email and event in ('unsubscribed','hard_bounce','blocked')) then return jsonb_build_object('reason','EMAIL_PROVIDER_SUPPRESSED');end if;
 select * into f from public.communication_customer_features where customer_id=c.id;
 if not exists(select 1 from public.comm_audience(r.condition_config,null,1,c.id)) then return jsonb_build_object('reason','RULE_CONDITION_CHANGED');end if;
 if email_purpose='MARKETING' then
  qh:=r.quiet_hours;hour_value:=extract(hour from now() at time zone r.timezone);
  if (qh->>'start')::integer<>(qh->>'end')::integer and
   (case when (qh->>'start')::integer<(qh->>'end')::integer then hour_value>=(qh->>'start')::integer and hour_value<(qh->>'end')::integer else hour_value>=(qh->>'start')::integer or hour_value<(qh->>'end')::integer end)
  then return jsonb_build_object('reason','QUIET_HOURS');end if;
 end if;
 if s.source_outbox_id is not null then
  select * into e from public.integration_outbox where id=s.source_outbox_id and provider='COMMUNICATIONS' and operation='EVENT';
  if e.id is null or e.customer_id is distinct from c.id or coalesce((e.payload->>'projection_only')::boolean,false) then return jsonb_build_object('reason','SOURCE_EVENT_MISMATCH');end if;
 end if;
 if s.workflow='WELCOME' then
  if e.event_type is distinct from 'lead.completed' or not exists(select 1 from public.communication_welcome_intents where customer_id=c.id and outbox_id=e.id) then return jsonb_build_object('reason','WELCOME_INTENT_REQUIRED');end if;
 elsif s.workflow in ('CART_RECOVERY','CHECKOUT_RECOVERY') then
  if f.cart_converted or f.last_order_at>=s.source_at or f.last_cart_activity_at>s.source_at or exists(select 1 from public.integration_outbox where customer_id=c.id and event_type='commerce.order.confirmed' and status<>'completed') then return jsonb_build_object('reason','PURCHASE_SUPPRESSED');end if;
  if not exists(select 1 from public.carts ct where ct.id=s.cart_id and ct.customer_id=c.id and ct.status in ('OPEN','ABANDONED') and ct.updated_at=s.source_at)
   or not exists(select 1 from public.cart_items where cart_id=s.cart_id) then return jsonb_build_object('reason','OWNED_CART_REQUIRED');end if;
 end if;
 if s.order_id is not null then
  select * into o from public.orders where id=s.order_id and customer_id=c.id;
  select * into cs from public.checkout_sessions where id=o.checkout_session_id and customer_id=c.id and order_id=o.id;
  if o.id is null then return jsonb_build_object('reason','ORDER_OWNERSHIP_MISMATCH');end if;
  facts:=jsonb_build_object('order_id',o.id,'order_number',o.order_number,'total_paise',o.total_paise,'discount_paise',o.discount_paise);
 end if;
 if s.workflow in ('ORDER_CONFIRMATION','SHIPPING_UPDATE','DELIVERY_CONFIRMATION','PRODUCT_CARE','REPLENISHMENT') then
  select count(*) into cnt from public.payment_attempts where order_id=o.id and provider='RAZORPAY' and status='CAPTURED' and normalized_state='CONFIRMED'
   and amount_paise=o.total_paise and currency=o.currency and provider_payment_id is not null and provider_order_id is not null
   and (cs.id is null or (checkout_session_id=cs.id and provider_order_id=cs.provider_order_id));
  if o.status is distinct from 'CONFIRMED' or o.paid_at is null or cnt<>1 then return jsonb_build_object('reason','CAPTURED_PAYMENT_REQUIRED');end if;
  if s.workflow='ORDER_CONFIRMATION' and (e.event_type is distinct from 'commerce.order.confirmed' or e.payload->>'order_id' is distinct from o.id::text) then return jsonb_build_object('reason','SOURCE_EVENT_MISMATCH');end if;
  facts:=facts||jsonb_build_object('payment_status','CAPTURED');
 end if;
 if s.workflow='PAYMENT_FAILED' then
  select * into p from public.payment_attempts where id=s.payment_attempt_id and order_id=o.id and provider='RAZORPAY';
  if p.status is distinct from 'FAILED' or p.provider_payment_id is null or p.provider_order_id is null or p.amount_paise is distinct from o.total_paise or p.currency is distinct from o.currency
  or cs.id is null or cs.provider_order_id is distinct from p.provider_order_id or o.status is distinct from 'PAYMENT_PENDING' or o.paid_at is not null
  or e.event_type is distinct from 'commerce.payment.changed' or e.payload->>'payment_id' is distinct from p.id::text or e.payload->>'order_id' is distinct from o.id::text or e.payload->>'status' is distinct from 'FAILED'
  or exists(select 1 from public.payment_attempts where order_id=o.id and (status='CAPTURED' or (id<>p.id and status in ('CREATED','AUTHORIZED','PENDING')))) then return jsonb_build_object('reason','FAILED_ATTEMPT_STALE');end if;
  facts:=facts||jsonb_build_object('payment_status','FAILED');
 end if;
 if s.shipment_id is not null then
  select * into sh from public.shipments where id=s.shipment_id and order_id=o.id;
  if sh.id is null or e.event_type is distinct from 'commerce.shipment.changed' or e.payload->>'shipment_id' is distinct from sh.id::text or e.payload->>'order_id' is distinct from o.id::text
   or upper(replace(sh.status,' ','_')) is distinct from upper(replace(s.expected_status,' ','_')) then return jsonb_build_object('reason','SHIPMENT_STATUS_MISMATCH');end if;
  if s.workflow in ('DELIVERY_CONFIRMATION','PRODUCT_CARE','REPLENISHMENT') and upper(sh.status)<>'DELIVERED' then return jsonb_build_object('reason','DELIVERED_SHIPMENT_REQUIRED');end if;
  facts:=facts||jsonb_build_object('shipment_status',sh.status);
 end if;
 if s.workflow='REPLENISHMENT' and (f.active_subscription_count>0 or f.last_order_at>s.source_at) then return jsonb_build_object('reason','LATER_PURCHASE_OR_SUBSCRIPTION');end if;
 if s.workflow='CHECKOUT_RECOVERY' and (cs.id is null or cs.id<>s.subject_id or e.event_type is distinct from 'commerce.checkout.prepared' or e.payload->>'checkout_id' is distinct from cs.id::text or o.status<>'PAYMENT_PENDING' or cs.state in ('CONFIRMED','ACTIVATION_PENDING','PENDING','VERIFYING','AUTHORIZING')) then return jsonb_build_object('reason','CHECKOUT_NOT_RECOVERABLE');end if;
 return jsonb_build_object('delivery_id',d.id,'attempt',d.retry_count,'destination',lower(btrim(c.email)),'customer',jsonb_build_object('id',c.id,'name',c.name),
  'subject_id',s.id,'workflow',s.workflow,'source_event_id',e.event_id,'source_at',s.source_at,'cart_id',s.cart_id,'order_id',o.id,'reference',coalesce(o.order_number,s.subject_id::text),
  'version',to_jsonb(v),'rule',jsonb_build_object('id',r.id,'name',r.name,'status',r.status,'version',r.version,'condition_config',r.condition_config,'action_config',r.action_config,'frequency_cap',r.frequency_cap,'quiet_hours',r.quiet_hours,'timezone',r.timezone,'valid_from',r.valid_from,'valid_until',r.valid_until),
  'facts',facts,'origin',pol.customer_origin,'experience_token',cs.experience_token,'experience_token_hash',o.experience_token_hash,
  'epoch',greatest(pol.fresh_after,wf.fresh_after),'expires_at',s.expires_at,'company_address',pol.business_address);
end $$;

create function public.comm_email_reserve(p_delivery uuid,p_context jsonb,p_fingerprint text) returns jsonb language plpgsql set search_path='' as $$
declare pol public.communication_email_policy;ctx jsonb;stamp date;used integer;d public.message_deliveries;r public.communication_rules;
begin
 select * into pol from public.communication_email_policy where singleton for update;
 select * into d from public.message_deliveries where id=p_delivery for update;
 ctx:=public.comm_email_context(p_delivery,p_context);
 if ctx ? 'reason' then return ctx;end if;
 if md5(ctx::text)<>p_fingerprint then return jsonb_build_object('reason','EMAIL_AUTHORIZATION_CHANGED');end if;
 if exists(select 1 from public.communication_email_attempts where delivery_id=d.id and attempt=d.retry_count) then return jsonb_build_object('reason','EMAIL_ATTEMPT_ALREADY_RESERVED');end if;
 stamp:=(clock_timestamp() at time zone 'Asia/Kolkata')::date;
 insert into public.communication_email_days(day) values(stamp) on conflict do nothing;
 select attempts into used from public.communication_email_days where day=stamp for update;
 if used>=pol.daily_limit then return jsonb_build_object('reason','STAGING_EMAIL_DAILY_CAP');end if;
 if ctx->'version'->>'category'='MARKETING' then
  select * into r from public.communication_rules where id=(ctx->'rule'->>'id')::uuid;
  if not public.comm_reserve_marketing(d.id,(ctx->'customer'->>'id')::uuid,'EMAIL',coalesce((r.frequency_cap->>'weekly')::integer,3),coalesce((r.frequency_cap->>'cooldown_hours')::integer,24)) then return jsonb_build_object('reason','FREQUENCY_CAP');end if;
 end if;
 insert into public.communication_email_attempts(delivery_id,attempt,day,fingerprint) values(d.id,d.retry_count,stamp,p_fingerprint);
 update public.communication_email_days set attempts=attempts+1 where day=stamp;
 update public.message_deliveries set recipient_email=ctx->>'destination',email_reference=ctx->>'reference',source_event_id=(ctx->>'source_event_id')::uuid where id=d.id;
 return jsonb_build_object('reserved',true);
end $$;

create function public.comm_email_inspect(p_delivery uuid,p_context jsonb) returns jsonb language plpgsql set search_path='' as $$
declare ctx jsonb;begin
 update public.message_deliveries d set recipient_email=coalesce(d.recipient_email,lower(btrim(c.email))),email_reference=coalesce(d.email_reference,o.order_number)
 from public.customer_messages m join public.customers c on c.id=m.customer_id left join public.orders o on o.id=m.order_id and o.customer_id=c.id
 where d.id=p_delivery and d.customer_message_id=m.id and d.channel='EMAIL';
 ctx:=public.comm_email_context(p_delivery,p_context);
 if not(ctx ? 'reason') then update public.message_deliveries set email_reference=ctx->>'reference',source_event_id=(ctx->>'source_event_id')::uuid where id=p_delivery;end if;
 return jsonb_build_object('context',ctx,'fingerprint',md5(ctx::text));end $$;

create function public.comm_email_dispatch(p_context jsonb) returns integer language plpgsql set search_path='' as $$
declare s public.communication_email_subjects;r public.communication_rules;pol public.communication_email_policy;wf public.communication_email_workflows;rid uuid;n integer:=0;
begin
 if not private.email_context_valid(p_context) then return 0;end if;
 select * into pol from public.communication_email_policy where singleton;
 if not pol.enabled then return 0;end if;
 for s in select * from public.communication_email_subjects where run_id is null and due_at<=now() and expires_at>now() and source_at>=pol.fresh_after order by due_at,id limit 50 for update skip locked loop
  select * into wf from public.communication_email_workflows where workflow=s.workflow and enabled and fresh_after<=s.source_at;
  if not found then continue;end if;
  select * into r from public.communication_rules where name=wf.rule_name and status='ACTIVE';
  if not found then continue;end if;
  rid:=public.comm_start_run(r.id,null,null,'staging-email:'||s.id,true,s.customer_id,null,jsonb_build_object('email_subject_id',s.id,'source_outbox_id',s.source_outbox_id));
  if rid is not null then update public.communication_email_subjects set run_id=rid where id=s.id;n:=n+1;end if;
 end loop;return n;
end $$;

-- Changing enabled/cutoff settings cannot revive queued historical work.
create function private.email_policy_epoch() returns trigger language plpgsql set search_path='' as $$
begin
 if (new.enabled and not old.enabled) or (tg_table_name='communication_email_policy' and to_jsonb(new)->>'stage' is distinct from to_jsonb(old)->>'stage') then new.fresh_after:=clock_timestamp();end if;
 return new;
end $$;
create trigger email_policy_epoch before update on public.communication_email_policy for each row execute function private.email_policy_epoch();
create trigger email_workflow_epoch before update on public.communication_email_workflows for each row execute function private.email_policy_epoch();

-- A prepared checkout supplies canonical contact and immutable line choices.
-- This narrow downstream hook never fails a financial transaction.
create function private.email_checkout_subject() returns trigger language plpgsql set search_path='' as $$
declare pol public.communication_email_policy;wf public.communication_email_workflows;o public.orders;ct uuid;source_id uuid;stamp timestamptz:=clock_timestamp();
begin
 select * into pol from public.communication_email_policy where singleton and enabled;
 select * into wf from public.communication_email_workflows where workflow='CHECKOUT_RECOVERY' and enabled;
 if pol.singleton is null or wf.workflow is null or new.created_at<greatest(pol.fresh_after,wf.fresh_after) or new.order_id is null or new.provider_order_id is null then return new;end if;
 select * into o from public.orders where id=new.order_id and customer_id=new.customer_id and checkout_session_id=new.id and status='PAYMENT_PENDING';
 if not found or not exists(select 1 from public.order_items where order_id=o.id) then return new;end if;
 insert into public.carts(customer_id,guest_session_id,status,communication_checkout_session_id,updated_at)
 values(new.customer_id,new.guest_session_id,'OPEN',new.id,stamp) on conflict(communication_checkout_session_id) do nothing returning id into ct;
 if ct is null then return new;end if;
 insert into public.cart_items(cart_id,line_id,product_variant_id,quantity,purchase_mode,interval_days)
 select ct,line_id,product_variant_id,quantity,purchase_mode,interval_days from public.order_items where order_id=o.id;
 insert into public.integration_outbox(provider,operation,aggregate_id,idempotency_key,event_type,customer_id,payload)
 values('COMMUNICATIONS','EVENT',new.id::text,'email-checkout:'||new.id,'commerce.checkout.prepared',new.customer_id,jsonb_build_object('checkout_id',new.id,'cart_id',ct,'order_id',o.id,'at',stamp)) returning id into source_id;
 insert into public.communication_email_subjects(workflow,customer_id,subject_id,source_outbox_id,cart_id,order_id,source_at,due_at,expires_at)
 values('CHECKOUT_RECOVERY',new.customer_id,new.id,source_id,ct,o.id,stamp,stamp+interval '1 hour',stamp+interval '24 hours') on conflict do nothing;
 insert into public.communication_customer_features(customer_id,last_cart_activity_at,last_checkout_started_at,cart_checkout_started,cart_converted,cart_value_paise)
 values(new.customer_id,stamp,stamp,true,false,o.total_paise) on conflict(customer_id) do update set last_cart_activity_at=excluded.last_cart_activity_at,
 last_checkout_started_at=excluded.last_checkout_started_at,cart_checkout_started=true,cart_converted=false,cart_value_paise=excluded.cart_value_paise;
 return new;
exception when others then raise warning 'email_checkout_capture_failed sqlstate=%',sqlstate;return new;
end $$;
create trigger email_checkout_subject after update of provider_order_id,order_id on public.checkout_sessions for each row execute function private.email_checkout_subject();

create function public.comm_email_cart(p_hash text,p_lines jsonb,p_context jsonb) returns jsonb language plpgsql set search_path='' as $$
declare link public.communication_email_links;pol public.communication_email_policy;wf public.communication_email_workflows;ct uuid;source_id uuid;ln jsonb;v public.product_variants;stamp timestamptz:=clock_timestamp();total bigint:=0;previous integer;
begin
 if not private.email_context_valid(p_context) then raise exception 'STAGING_EMAIL_CONFIGURATION_INVALID';end if;
 select * into pol from public.communication_email_policy where singleton and enabled;
 select * into link from public.communication_email_links where token_hash=p_hash and purpose='CART_SESSION' and expires_at>now() for update;
 if pol.singleton is null or link.customer_id is null or link.created_at<pol.fresh_after then raise exception 'CART_SESSION_INVALID';end if;
 if not exists(select 1 from public.communication_preferences where customer_id=link.customer_id and channel='EMAIL' and purpose='MARKETING' and allowed) then raise exception 'CONSENT_REQUIRED';end if;
 if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines) not between 1 and 20 then raise exception 'INVALID_CART_LINES';end if;
 select count(*) into previous from public.carts where guest_session_id='email-session:'||p_hash and updated_at>now()-interval '1 hour';
 if previous>=10 then raise exception 'CART_SESSION_RATE_LIMIT';end if;
 -- Retire earlier snapshots in this browser session; they must not emit stale recovery emails.
 update public.carts set status='CONVERTED' where guest_session_id='email-session:'||p_hash and status in ('OPEN','ABANDONED');
 insert into public.carts(customer_id,guest_session_id,status,updated_at) values(link.customer_id,'email-session:'||p_hash,'OPEN',stamp) returning id into ct;
 for ln in select value from jsonb_array_elements(p_lines) loop
  select pv.* into v from public.product_variants pv join public.products p on p.id=pv.product_id where pv.sku=ln->>'sku' and pv.is_active and p.is_active;
  if not found or (ln->>'qty')::integer not between 1 and 20 or ln->>'purchase_mode' not in ('BUY_ONCE','SUBSCRIPTION') then raise exception 'INVALID_CART_LINES';end if;
  insert into public.cart_items(cart_id,line_id,product_variant_id,quantity,purchase_mode,interval_days) values(ct,ln->>'line_id',v.id,(ln->>'qty')::integer,ln->>'purchase_mode',(ln->>'interval_days')::integer);
  total:=total+v.price_paise*(ln->>'qty')::integer;
 end loop;
 select * into wf from public.communication_email_workflows where workflow='CART_RECOVERY' and enabled;
 if wf.workflow is not null and stamp>=greatest(pol.fresh_after,wf.fresh_after) then
  insert into public.integration_outbox(provider,operation,aggregate_id,idempotency_key,event_type,customer_id,payload)
  values('COMMUNICATIONS','EVENT',ct::text,'email-cart:'||ct,'commerce.cart.recorded',link.customer_id,jsonb_build_object('cart_id',ct,'at',stamp)) returning id into source_id;
  insert into public.communication_email_subjects(workflow,customer_id,subject_id,source_outbox_id,cart_id,source_at,due_at,expires_at)
  values('CART_RECOVERY',link.customer_id,ct,source_id,ct,stamp,stamp+interval '1 hour',stamp+interval '24 hours');
 end if;
 insert into public.communication_customer_features(customer_id,last_cart_activity_at,cart_checkout_started,cart_converted,cart_value_paise)
 values(link.customer_id,stamp,false,false,total) on conflict(customer_id) do update set last_cart_activity_at=stamp,cart_checkout_started=false,cart_converted=false,cart_value_paise=total;
 return jsonb_build_object('saved',true);
end $$;

create function public.comm_email_recover(p_hash text,p_context jsonb) returns jsonb language plpgsql set search_path='' as $$
declare link public.communication_email_links;s public.communication_email_subjects;pol public.communication_email_policy;wf public.communication_email_workflows;lines jsonb;cs public.checkout_sessions;
begin
 if not private.email_context_valid(p_context) then raise exception 'STAGING_EMAIL_CONFIGURATION_INVALID';end if;
 select * into pol from public.communication_email_policy where singleton and enabled;
 select * into link from public.communication_email_links where token_hash=p_hash and purpose='RECOVERY' and expires_at>now();
 select * into s from public.communication_email_subjects where id=link.subject_id and customer_id=link.customer_id;
 select * into wf from public.communication_email_workflows where workflow=s.workflow and enabled;
 if pol.singleton is null or s.id is null or wf.workflow is null or s.source_at<greatest(pol.fresh_after,wf.fresh_after) or now()>=s.expires_at then raise exception 'RECOVERY_LINK_EXPIRED';end if;
 if exists(select 1 from public.communication_customer_features where customer_id=s.customer_id and (cart_converted or last_order_at>=s.source_at or (s.cart_id is not null and last_cart_activity_at>s.source_at)))
 or exists(select 1 from public.integration_outbox where customer_id=s.customer_id and event_type='commerce.order.confirmed' and status<>'completed') then raise exception 'RECOVERY_PURCHASE_SUPPRESSED';end if;
 if s.order_id is not null then
  select * into cs from public.checkout_sessions where order_id=s.order_id and customer_id=s.customer_id;
  if cs.id is null or cs.state in ('PENDING','VERIFYING','AUTHORIZING','ACTIVATION_PENDING','CONFIRMED') or not exists(select 1 from public.orders where id=s.order_id and customer_id=s.customer_id and status='PAYMENT_PENDING' and paid_at is null)
   or exists(select 1 from public.payment_attempts where order_id=s.order_id and status in ('AUTHORIZED','CAPTURED','PENDING')) then raise exception 'RECOVERY_PAYMENT_NOT_RETRYABLE';end if;
 end if;
 if s.cart_id is not null then
  if not exists(select 1 from public.carts where id=s.cart_id and customer_id=s.customer_id and status in ('OPEN','ABANDONED') and updated_at=s.source_at) then raise exception 'RECOVERY_CART_CHANGED';end if;
  select jsonb_agg(jsonb_build_object('line_id',ci.line_id,'sku',pv.sku,'qty',ci.quantity,'purchase_mode',ci.purchase_mode,'interval_days',ci.interval_days) order by ci.line_id) into lines
   from public.cart_items ci join public.product_variants pv on pv.id=ci.product_variant_id where ci.cart_id=s.cart_id;
 else
  select jsonb_agg(jsonb_build_object('line_id',oi.line_id,'sku',oi.sku,'qty',oi.quantity,'purchase_mode',oi.purchase_mode,'interval_days',oi.interval_days) order by oi.line_id) into lines
   from public.order_items oi where oi.order_id=s.order_id;
 end if;
 if lines is null then raise exception 'RECOVERY_LINES_MISSING';end if;
 return jsonb_build_object('items',lines,'requires_fresh_quote',true,'expires_at',link.expires_at);
end $$;

create function public.comm_email_unsubscribe(p_hash text) returns boolean language plpgsql set search_path='' as $$
declare c uuid;begin
 select customer_id into c from public.communication_email_links where token_hash=p_hash and purpose='UNSUBSCRIBE';
 if c is null then return false;end if;
 insert into public.communication_preferences(customer_id,channel,purpose,allowed,source,evidence) values(c,'EMAIL','MARKETING',false,'EMAIL_UNSUBSCRIBE',jsonb_build_object('receipt_hash',p_hash))
 on conflict(customer_id,channel,purpose) do update set allowed=false,source='EMAIL_UNSUBSCRIBE',evidence=excluded.evidence,updated_at=now();return true;
end $$;

create function public.comm_email_cart_session(p_lead uuid,p_hash text,p_context jsonb) returns boolean language plpgsql set search_path='' as $$
declare c uuid;pol public.communication_email_policy;begin
 if not private.email_context_valid(p_context) then return false;end if;
 select * into pol from public.communication_email_policy where singleton and enabled;
 if pol.singleton is null then return false;end if;
 select i.customer_id into c from public.communication_welcome_intents i join public.communication_lead_customers l on l.customer_id=i.customer_id and l.lead_id=p_lead
 where i.created_at>=pol.fresh_after and exists(select 1 from public.communication_preferences where customer_id=i.customer_id and channel='EMAIL' and purpose='MARKETING' and allowed);
 if c is null or length(p_hash)<>64 then return false;end if;
 insert into public.communication_email_links(token_hash,customer_id,purpose,expires_at) values(p_hash,c,'CART_SESSION',now()+interval '24 hours');return true;
end $$;

create function public.comm_email_open(p_delivery uuid,p_receipt_reference text,p_actor uuid,p_context jsonb) returns void language plpgsql set search_path='' as $$
declare pol public.communication_email_policy;d public.message_deliveries;begin
 if not private.email_context_valid(p_context) or not exists(select 1 from public.admin_memberships where user_id=p_actor and active and role='ADMIN') then raise exception 'EMAIL_MODE_FORBIDDEN';end if;
 select * into pol from public.communication_email_policy where singleton and enabled and stage='CONTROLLED' for update;
 select * into d from public.message_deliveries where id=p_delivery and channel='EMAIL' and provider='BREVO' and status in ('DELIVERED','OPENED','CLICKED');
 if pol.singleton is null or d.id is null or d.provider_message_id is null or d.recipient_email is distinct from lower(btrim(pol.controlled_email)) or d.created_at<pol.fresh_after
  or not exists(select 1 from public.communication_email_attempts where delivery_id=d.id) or nullif(btrim(p_receipt_reference),'') is null then raise exception 'CONTROLLED_INBOX_EVIDENCE_REQUIRED';end if;
 update public.communication_email_policy set stage='OPEN',controlled_email=null,receipt_confirmed_at=now(),updated_at=now() where singleton;
 -- Audit only safe references, never the private inbox message/content.
 insert into public.communication_preference_history(customer_id,channel,purpose,allowed,source,evidence)
 select m.customer_id,'EMAIL','TRANSACTIONAL',true,'STAGING_INBOX_RECEIPT',jsonb_build_object('delivery_id',d.id,'actor',p_actor,'reference',left(p_receipt_reference,500))
 from public.customer_messages m where m.id=d.customer_message_id;
end $$;

-- Explicit ADMIN candidate test, never used by normal automation and never usable in OPEN mode.
create function public.comm_email_candidate(p_subject uuid,p_actor uuid,p_context jsonb) returns uuid language plpgsql set search_path='' as $$
declare pol public.communication_email_policy;s public.communication_email_subjects;wf public.communication_email_workflows;r public.communication_rules;v public.communication_template_versions;
 run uuid;rec uuid;msg uuid;d uuid;
begin
 if not private.email_context_valid(p_context) or not exists(select 1 from public.admin_memberships where user_id=p_actor and role='ADMIN' and active) then raise exception 'EMAIL_CANDIDATE_FORBIDDEN';end if;
 select * into pol from public.communication_email_policy where singleton and enabled and stage='CONTROLLED' for update;
 select * into s from public.communication_email_subjects where id=p_subject for update;
 if pol.singleton is null or s.id is null or s.run_id is not null or s.source_at<pol.fresh_after or not exists(select 1 from public.customers where id=s.customer_id and lower(btrim(email))=lower(btrim(pol.controlled_email))) then raise exception 'EMAIL_CANDIDATE_SOURCE_INVALID';end if;
 select * into wf from public.communication_email_workflows where workflow=s.workflow and enabled and fresh_after<=s.source_at;
 select * into r from public.communication_rules where name=wf.rule_name and status in ('DRAFT','ACTIVE');
 select * into v from public.communication_template_versions where id::text=r.action_config->'templates'->>'EMAIL' and channel='EMAIL' and status in ('DRAFT','ACTIVE');
 if r.id is null or v.id is null then raise exception 'EMAIL_CANDIDATE_BINDING_INVALID';end if;
 insert into public.communication_runs(rule_id,rule_version,dedupe_key,rule_snapshot,status,dry_run,subject_customer_id,event_context)
 values(r.id,r.version,'staging-email-candidate:'||s.id,to_jsonb(r),'COMPLETED',true,s.customer_id,jsonb_build_object('email_subject_id',s.id,'source_outbox_id',s.source_outbox_id)) returning id into run;
 insert into public.customer_messages(customer_id,order_id,message_key,title,body,severity,metadata) values(s.customer_id,s.order_id,'COMMUNICATION_RULE',r.name,'Controlled candidate test','INFO','{"communication_engine":true}') returning id into msg;
 insert into public.communication_run_recipients(run_id,customer_id,message_id,status) values(run,s.customer_id,msg,'QUEUED') returning id into rec;
 insert into public.message_deliveries(customer_message_id,channel,provider,template_version_id,run_recipient_id,dedupe_key)
 values(msg,'EMAIL','BREVO',v.id,rec,'staging-email-candidate:'||s.id) returning id into d;
 update public.communication_email_subjects set run_id=run where id=s.id;
 insert into public.communication_email_candidate_tests(delivery_id,rule_id,version_id,actor_id,rule_snapshot,version_snapshot) values(d,r.id,v.id,p_actor,to_jsonb(r),to_jsonb(v));
 insert into public.integration_outbox(provider,operation,aggregate_id,idempotency_key,event_type,lane,payload)
 values('COMMUNICATIONS','SEND',d::text,'send:'||d,'communication.delivery.ready','REALTIME',jsonb_build_object('delivery_id',d,'provider','brevo'));return d;
end $$;

do $$ declare obj text;fn record;begin
 foreach obj in array array['communication_email_policy','communication_email_workflows','communication_email_subjects','communication_email_days','communication_email_attempts','communication_email_links','communication_email_candidate_tests'] loop
  execute format('alter table public.%I enable row level security',obj);
  execute format('revoke all on table public.%I from public,anon,authenticated',obj);
  execute format('grant select,insert,update on table public.%I to service_role',obj);
 end loop;
 for fn in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and
  (p.proname like 'comm_email_%' or p.proname in ('apply_recurring_mandate_event','resolve_razorpay_payment_attempt','claim_payment_webhook_event','claim_due_subscription_cycles','claim_notification_due_subscription_cycles','establish_renewal_order','establish_renewal_payment_attempt')) loop
  execute format('revoke all on function %s from public,anon,authenticated',fn.signature);
  execute format('grant execute on function %s to service_role',fn.signature);
 end loop;
end $$;

-- REVIEW DRAFT ONLY. Do not apply without separate staging approval.
-- No grants to browsers, no policy activation, no environment or template changes.
-- Bring in only the pure validator from the dormant shipment migration. Never
-- replace an existing implementation: differing source/attributes require review.
do $context_dependency$
declare
 expected_body text := $context_body$
 select coalesce(jsonb_typeof(c)='object'
 and c->>'project_ref'='jwsivyxapfnyaafdcdos'
 and c->>'base_url'='https://staging.uppermost.store'
 and c->>'environment'='preview' and c->>'branch'='staging'
 and c->'dry_run'='true'::jsonb
 and c->>'build_sha' ~ '^[0-9a-f]{40}$'
 and c->>'reviewed_build_sha'=c->>'build_sha'
 and c->>'app_id' ~ '^[0-9]+$' and c->>'waba_id' ~ '^[0-9]+$' and c->>'sender_id' ~ '^[0-9]+$',false);
$context_body$;
 function_oid oid;
 existing pg_catalog.pg_proc%rowtype;
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('private.whatsapp_e2e_context_valid(jsonb)',20261204));
 function_oid:=pg_catalog.to_regprocedure('private.whatsapp_e2e_context_valid(jsonb)');
 if function_oid is null then
  execute format('create function private.whatsapp_e2e_context_valid(c jsonb) returns boolean language sql immutable security invoker set search_path=%L as %L','',expected_body);
 else
  select * into existing from pg_catalog.pg_proc where oid=function_oid;
  if existing.prokind<>'f' or existing.prorettype<>'pg_catalog.bool'::regtype
   or existing.prolang<>(select oid from pg_catalog.pg_language where lanname='sql')
   or existing.provolatile<>'i' or existing.proparallel<>'u'
   or existing.prosecdef or existing.proisstrict or existing.proretset or existing.proleakproof
   or existing.provariadic<>0 or existing.pronargdefaults<>0 or existing.proargmodes is not null
   or existing.proargnames is distinct from array['c']::text[]
   or existing.proconfig is distinct from array['search_path=""']::text[]
   -- Normalize line endings and surrounding whitespace only, never SQL literals.
   or btrim(replace(existing.prosrc,E'\r\n',E'\n'),E' \t\r\n')
      is distinct from btrim(replace(expected_body,E'\r\n',E'\n'),E' \t\r\n') then
   raise exception 'WHATSAPP_CONTEXT_VALIDATOR_CONFLICT: private.whatsapp_e2e_context_valid(jsonb) differs from the reviewed original';
  end if;
 end if;
 revoke all on function private.whatsapp_e2e_context_valid(jsonb) from public,anon,authenticated;
 grant execute on function private.whatsapp_e2e_context_valid(jsonb) to service_role;
end
$context_dependency$;

create table public.communication_whatsapp_order_test_windows (
 id uuid primary key default gen_random_uuid(),approval_ref uuid not null unique,
 approved_by uuid not null references public.admin_memberships(user_id),
 template_version_id uuid not null references public.communication_template_versions(id),
 recipient_phones text[] not null check(cardinality(recipient_phones) between 1 and 5),
 context jsonb not null,starts_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null,created_at timestamptz not null default clock_timestamp(),
 max_sends integer not null check(max_sends between 1 and 10),revoked_at timestamptz,
 check(expires_at>starts_at and expires_at<=starts_at+interval '30 minutes')
);
create table public.communication_whatsapp_order_test_attempts (
 delivery_id uuid primary key references public.message_deliveries(id),
 order_id uuid not null unique references public.orders(id),
 window_id uuid not null references public.communication_whatsapp_order_test_windows(id),
 binding jsonb not null,consumed_at timestamptz not null default clock_timestamp()
);
create index whatsapp_order_test_budget on public.communication_whatsapp_order_test_attempts(window_id);
create index whatsapp_order_test_fresh_intents on public.communication_whatsapp_workflow_intents(created_at,run_id)
 where workflow='ORDER_CONFIRMATION' and status='QUEUED';
alter table public.communication_whatsapp_order_test_windows enable row level security;
alter table public.communication_whatsapp_order_test_attempts enable row level security;
revoke all on public.communication_whatsapp_order_test_windows,public.communication_whatsapp_order_test_attempts from public,anon,authenticated,service_role;
grant select,insert,update on public.communication_whatsapp_order_test_windows to service_role;
grant select,insert on public.communication_whatsapp_order_test_attempts to service_role;

create function private.whatsapp_order_test_window_guard() returns trigger language plpgsql set search_path='' as $$
declare phone text;
begin
 if TG_OP in ('DELETE','TRUNCATE') then raise exception 'ORDER_TEST_WINDOW_IMMUTABLE';end if;
 if TG_OP='UPDATE' then
  if (to_jsonb(new)-'revoked_at') is distinct from (to_jsonb(old)-'revoked_at')
   or old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then raise exception 'ORDER_TEST_WINDOW_IMMUTABLE';end if;
  return new;
 end if;
 if not private.whatsapp_e2e_context_valid(new.context) or new.revoked_at is not null
  or not exists(select 1 from public.admin_memberships where user_id=new.approved_by and role='ADMIN' and active) then raise exception 'ORDER_TEST_WINDOW_INVALID';end if;
 foreach phone in array new.recipient_phones loop
  if phone is null or phone !~ '^\+[1-9][0-9]{9,14}$' then raise exception 'ORDER_TEST_PHONE_INVALID';end if;
 end loop;
 -- The window begins at issuance, never at an operator-supplied historical timestamp.
 new.starts_at:=clock_timestamp();new.created_at:=new.starts_at;
 return new;
end $$;
create trigger whatsapp_order_test_window_guard before insert or update or delete on public.communication_whatsapp_order_test_windows
 for each row execute function private.whatsapp_order_test_window_guard();
create trigger whatsapp_order_test_window_no_truncate before truncate on public.communication_whatsapp_order_test_windows
 for each statement execute function private.whatsapp_order_test_window_guard();

create function private.whatsapp_order_test_window_valid(w public.communication_whatsapp_order_test_windows,c jsonb)
returns boolean language sql volatile set search_path='' as $$
 select coalesce(private.whatsapp_e2e_context_valid(c) and w.context=c and w.revoked_at is null
  and clock_timestamp()>=w.starts_at and clock_timestamp()<w.expires_at
  and exists(select 1 from public.admin_memberships where user_id=w.approved_by and role='ADMIN' and active),false);
$$;

-- Bind authoritative rows; never trust a supplied order ID or message metadata alone.
create function private.whatsapp_order_test_snapshot(p_delivery uuid,p_window uuid,p_context jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare w public.communication_whatsapp_order_test_windows;d public.message_deliveries;m public.customer_messages;
 i public.communication_whatsapp_workflow_intents;run public.communication_runs;rr public.communication_run_recipients;
 r public.communication_rules;c public.customers;o public.orders;p public.payment_attempts;
 v public.communication_template_versions;a public.communication_template_provider_artifacts;e public.integration_outbox;
 phone text;amount text;
begin
 select * into w from public.communication_whatsapp_order_test_windows where id=p_window for share nowait;
 if not found or not private.whatsapp_order_test_window_valid(w,p_context) then return null;end if;
 perform 1 from public.admin_memberships where user_id=w.approved_by and role='ADMIN' and active for share nowait;
 if not found then return null;end if;
 select * into d from public.message_deliveries where id=p_delivery;
 if not found or d.channel<>'WHATSAPP' or d.provider<>'META_WHATSAPP' or d.template_version_id<>w.template_version_id
  or d.status<>'SENDING' or d.retry_count<>0 or d.provider_message_id is not null or d.dedupe_key is null
  or d.lease_until is null or d.lease_until<=clock_timestamp() or d.created_at<w.starts_at then return null;end if;
 select * into m from public.customer_messages where id=d.customer_message_id for share nowait;
 if not found or m.metadata->'communication_test'='true'::jsonb or m.metadata->'communication_engine' is distinct from 'true'::jsonb then return null;end if;
 select * into i from public.communication_whatsapp_workflow_intents where message_id=m.id for share nowait;
 if not found or i.workflow<>'ORDER_CONFIRMATION' or i.status<>'QUEUED' or i.subject_id is distinct from i.order_id
  or i.created_at<w.starts_at or i.source_at<w.starts_at or i.source_at>clock_timestamp() or i.source_outbox_id is null
  or i.customer_id is distinct from m.customer_id or i.order_id is distinct from m.order_id
  or i.shipment_id is not null or m.shipment_id is not null or i.payment_attempt_id is not null or m.payment_attempt_id is not null
  or m.metadata->>'whatsapp_workflow_intent_id' is distinct from i.id::text then return null;end if;
 select * into e from public.integration_outbox where id=i.source_outbox_id for share nowait;
 if not found or e.provider<>'COMMUNICATIONS' or e.operation<>'EVENT' or e.event_type<>'commerce.order.confirmed'
  or e.customer_id is distinct from i.customer_id or e.payload->>'order_id' is distinct from i.order_id::text
  or e.created_at<w.starts_at or e.created_at>clock_timestamp() or e.payload->'projection_only'='true'::jsonb then return null;end if;
 select * into run from public.communication_runs where id=i.run_id for share nowait;
 if not found or run.dry_run or run.created_at<w.starts_at
  or run.subject_customer_id is distinct from i.customer_id or run.source_message_id is distinct from m.id
  or run.event_context->>'staging_order_test_window' is distinct from w.id::text
  or run.event_context->>'whatsapp_workflow_intent_id' is distinct from i.id::text
  or run.event_context->>'order_id' is distinct from i.order_id::text
  or run.event_context->>'event_type' is distinct from 'commerce.order.confirmed' then return null;end if;
 select * into rr from public.communication_run_recipients where id=d.run_recipient_id for share nowait;
 if not found or rr.run_id<>run.id or rr.customer_id<>i.customer_id then return null;end if;
 select * into r from public.communication_rules where id=run.rule_id for share nowait;
 if not found or r.name<>'UPPERMOST_WHATSAPP_ORDER_CONFIRMATION_V1' or r.status<>'ACTIVE' or r.version<>run.rule_version
  or r.trigger_type<>'EVENT' or r.trigger_event_type<>'commerce.order.confirmed'
  or r.action_config->'templates' is distinct from jsonb_build_object('WHATSAPP',w.template_version_id)
  or r.channel_strategy is distinct from '["WHATSAPP"]'::jsonb
  or (run.rule_snapshot-array['next_run_at','last_scheduled_at','last_started_at','last_completed_at','last_status','last_error','updated_at'])
   is distinct from (to_jsonb(r)-array['next_run_at','last_scheduled_at','last_started_at','last_completed_at','last_status','last_error','updated_at']) then return null;end if;
 select * into c from public.customers where id=i.customer_id for share nowait;
 if not found or nullif(c.name,'') is null
  or c.name is distinct from btrim(c.name,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') then return null;end if;
 phone:='+'||regexp_replace(coalesce(c.phone,''),'[^0-9]','','g');
 if phone is distinct from c.normalized_phone or not(phone=any(w.recipient_phones))
  or exists(select 1 from public.communication_whatsapp_opt_outs where normalized_phone=phone) then return null;end if;
 perform 1 from public.communication_preferences where customer_id=c.id and channel='WHATSAPP' and purpose='TRANSACTIONAL' and allowed for share nowait;
 if not found then return null;end if;
 select * into o from public.orders where id=i.order_id and customer_id=c.id for share nowait;
 if not found or o.order_kind<>'INITIAL' or o.created_at<w.starts_at or o.created_at>clock_timestamp()
  or o.status<>'CONFIRMED' or o.paid_at is null or o.paid_at<o.created_at or o.currency<>'INR'
  or o.total_paise<0 or o.total_paise>9007199254740991 then return null;end if;
 perform 1 from public.payment_attempts where order_id=o.id for share nowait;
 if (select count(*) from public.payment_attempts where order_id=o.id and provider='RAZORPAY' and status='CAPTURED' and normalized_state='CONFIRMED')<>1 then return null;end if;
 select * into p from public.payment_attempts where order_id=o.id and provider='RAZORPAY' and status='CAPTURED' and normalized_state='CONFIRMED';
 if nullif(p.provider_payment_id,'') is null or nullif(p.provider_order_id,'') is null
  or p.amount_paise<>o.total_paise or p.currency<>o.currency or not private.whatsapp_order_paid(o.id) then return null;end if;
 select * into v from public.communication_template_versions where id=w.template_version_id for share nowait;
 if not found or v.status<>'ACTIVE' or v.channel<>'WHATSAPP' or v.category<>'TRANSACTIONAL'
  or v.parameter_schema->'body_parameters' is distinct from '["name","order_number","total_formatted"]'::jsonb
  or not exists(select 1 from public.communication_templates where id=v.template_id and logical_key='UPPERMOST_WHATSAPP_ORDER_CONFIRMATION_V1') then return null;end if;
 select * into a from public.communication_template_provider_artifacts where template_version_id=v.id for share nowait;
 if not found or a.provider<>'META_WHATSAPP' or a.sync_mode<>'PROVIDER_TEMPLATE' or a.provider_status<>'APPROVED'
  or a.provider_template_id is distinct from '1449102433837178' or a.provider_template_name is distinct from 'uppermost_order_confirmation_v1'
  or a.provider_language is distinct from 'en' then return null;end if;
 if public.comm_whatsapp_delivery_permission(d.id) is not null or exists(select 1 from public.communication_whatsapp_order_test_attempts where order_id=o.id)
  or (select count(*) from public.communication_whatsapp_order_test_attempts where window_id=w.id)>=w.max_sends then return null;end if;
 amount:=(o.total_paise/100)::text||case when o.total_paise%100=0 then '' else '.'||rtrim(lpad((o.total_paise%100)::text,2,'0'),'0') end;
 return jsonb_build_object('context',p_context,'window_id',w.id,'delivery_id',d.id,'version_id',v.id,'destination',phone,'expires_at',w.expires_at,
  'intent_id',i.id,'order_id',o.id,'customer_id',c.id,
  'template',jsonb_build_object('id',v.id,'channel',v.channel,'category',v.category,'structured_content',v.structured_content,'parameter_schema',v.parameter_schema),
  'artifact',jsonb_build_object('provider',a.provider,'sync_mode',a.sync_mode,'provider_status',a.provider_status,'provider_template_id',a.provider_template_id,'provider_template_name',a.provider_template_name,'provider_language',a.provider_language),
  'parameters',jsonb_build_array(c.name,o.order_number::text,amount));
end $$;

-- Dispatch remains bounded and dry for every other workflow. Only fresh, not-yet-snapshotted
-- runs are opted in within this transaction, before their existing QStash work can publish.
create function public.comm_dispatch_whatsapp_order_tests(p_limit integer,p_window uuid,p_context jsonb)
returns integer language plpgsql security invoker set search_path='' as $$
declare w public.communication_whatsapp_order_test_windows;candidate record;n integer;
begin
 n:=public.comm_dispatch_whatsapp_workflows(p_limit,true);
 select * into w from public.communication_whatsapp_order_test_windows where id=p_window for share nowait;
 if not found or not private.whatsapp_order_test_window_valid(w,p_context) then return n;end if;
 for candidate in select run.id from public.communication_runs run
  join public.communication_whatsapp_workflow_intents i on i.run_id=run.id
  join public.orders o on o.id=i.order_id and o.customer_id=i.customer_id
  join public.customers c on c.id=i.customer_id
  where i.workflow='ORDER_CONFIRMATION' and i.status='QUEUED' and i.source_outbox_id is not null
   and i.created_at>=w.starts_at and i.source_at>=w.starts_at and o.created_at>=w.starts_at and run.created_at>=w.starts_at
   and run.status='QUEUED' and run.dry_run and o.order_kind='INITIAL'
   and ('+'||regexp_replace(coalesce(c.phone,''),'[^0-9]','','g'))=any(w.recipient_phones)
   and run.rule_snapshot#>>'{action_config,templates,WHATSAPP}'=w.template_version_id::text
   and not exists(select 1 from public.communication_run_recipients where run_id=run.id)
   and public.comm_whatsapp_workflow_permission(i.id) is null
  order by run.created_at,run.id limit least(greatest(p_limit,1),50) for update of run skip locked loop
  update public.communication_runs set dry_run=false,event_context=event_context||jsonb_build_object('staging_order_test_window',w.id) where id=candidate.id;
 end loop;
 return n;
end $$;

create function public.comm_authorize_whatsapp_order_test(p_delivery uuid,p_window uuid,p_context jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
 return private.whatsapp_order_test_snapshot(p_delivery,p_window,p_context);
exception when lock_not_available then return null;
end $$;

create function private.whatsapp_order_test_attempt_guard() returns trigger language plpgsql set search_path='' as $$
declare w public.communication_whatsapp_order_test_windows;b jsonb;
begin
 if TG_OP<>'INSERT' then raise exception 'ORDER_TEST_ATTEMPT_IMMUTABLE';end if;
 select * into w from public.communication_whatsapp_order_test_windows where id=new.window_id for update nowait;
 b:=private.whatsapp_order_test_snapshot(new.delivery_id,new.window_id,new.binding->'context');
 if b is null or b is distinct from new.binding or new.order_id::text is distinct from b->>'order_id' then raise exception 'ORDER_TEST_BINDING_INVALID';end if;
 new.consumed_at:=clock_timestamp();return new;
end $$;
create trigger whatsapp_order_test_attempt_guard before insert or update or delete on public.communication_whatsapp_order_test_attempts
 for each row execute function private.whatsapp_order_test_attempt_guard();
create trigger whatsapp_order_test_attempt_no_truncate before truncate on public.communication_whatsapp_order_test_attempts
 for each statement execute function private.whatsapp_order_test_attempt_guard();

create function public.comm_reserve_whatsapp_order_test(p_delivery uuid,p_window uuid,p_context jsonb,p_binding jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare w public.communication_whatsapp_order_test_windows;b jsonb;
begin
 -- Same phone lock as STOP. All reservations for a window serialize its budget.
 perform pg_advisory_xact_lock(hashtextextended('phone:'||(p_binding->>'destination'),1826));
 select * into w from public.communication_whatsapp_order_test_windows where id=p_window for update nowait;
 if not found or not private.whatsapp_order_test_window_valid(w,p_context) then return false;end if;
 perform 1 from public.communication_whatsapp_workflow_intents where id::text=p_binding->>'intent_id' for share nowait;
 perform 1 from public.message_deliveries where id=p_delivery for update nowait;
 b:=private.whatsapp_order_test_snapshot(p_delivery,p_window,p_context);
 if b is null or b is distinct from p_binding or clock_timestamp()>=w.expires_at then return false;end if;
 insert into public.communication_whatsapp_order_test_attempts(delivery_id,order_id,window_id,binding)
 values(p_delivery,(b->>'order_id')::uuid,p_window,b);
 return true;
exception when lock_not_available or unique_violation then return false;
end $$;

do $$declare f record;begin
 for f in select oid::regprocedure signature from pg_proc where pronamespace in ('public'::regnamespace,'private'::regnamespace)
 and proname in ('whatsapp_order_test_window_guard','whatsapp_order_test_window_valid','whatsapp_order_test_snapshot','comm_dispatch_whatsapp_order_tests','comm_authorize_whatsapp_order_test','whatsapp_order_test_attempt_guard','comm_reserve_whatsapp_order_test') loop
 execute 'revoke all on function '||f.signature||' from public,anon,authenticated';
 execute 'grant execute on function '||f.signature||' to service_role';
 end loop;
end $$;

-- Forward correction only; the restricted-order migration is already applied to staging.
-- CREATE OR REPLACE preserves function identity, ownership and existing ACLs.
-- No window, attempt, customer, rule, template or RLS changes.
begin;

create or replace function private.whatsapp_order_test_snapshot(p_delivery uuid,p_window uuid,p_context jsonb)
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
 phone:=regexp_replace(coalesce(c.phone,''),'[^0-9]','','g');
 -- Match commerce normalization, then verify the authoritative saved identity.
 phone:=case when length(phone)=10 then '+91'||phone else '+'||phone end;
 if phone !~ '^\+[1-9][0-9]{9,14}$' or phone is distinct from c.normalized_phone or not(phone=any(w.recipient_phones))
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
create or replace function public.comm_dispatch_whatsapp_order_tests(p_limit integer,p_window uuid,p_context jsonb)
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
  cross join lateral (select regexp_replace(coalesce(c.phone,''),'[^0-9]','','g') digits) raw_phone
  cross join lateral (select case when length(raw_phone.digits)=10 then '+91'||raw_phone.digits else '+'||raw_phone.digits end phone) canonical
  where i.workflow='ORDER_CONFIRMATION' and i.status='QUEUED' and i.source_outbox_id is not null
   and i.created_at>=w.starts_at and i.source_at>=w.starts_at and o.created_at>=w.starts_at and run.created_at>=w.starts_at
   and run.status='QUEUED' and run.dry_run and o.order_kind='INITIAL'
   and canonical.phone ~ '^\+[1-9][0-9]{9,14}$' and canonical.phone=c.normalized_phone
   and canonical.phone=any(w.recipient_phones)
   and not exists(select 1 from public.communication_whatsapp_opt_outs where normalized_phone=canonical.phone)
   and run.rule_snapshot#>>'{action_config,templates,WHATSAPP}'=w.template_version_id::text
   and not exists(select 1 from public.communication_run_recipients where run_id=run.id)
   and public.comm_whatsapp_workflow_permission(i.id) is null
  order by run.created_at,run.id limit least(greatest(p_limit,1),50) for update of run skip locked loop
  update public.communication_runs set dry_run=false,event_context=event_context||jsonb_build_object('staging_order_test_window',w.id) where id=candidate.id;
 end loop;
 return n;
end $$;

commit;

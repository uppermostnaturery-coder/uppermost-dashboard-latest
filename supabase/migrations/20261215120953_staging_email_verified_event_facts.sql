-- Forward-only fix: carry verified event metadata into the renderer's trusted facts.
create or replace function public.comm_email_context(p_delivery uuid,p_context jsonb) returns jsonb language plpgsql set search_path='' as $$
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
 -- Project only the event and status that passed the ownership/finality checks above.
 -- resolveMessageVariables uses event_type plus status to select the public alias.
 facts:=facts||jsonb_build_object('event_type',e.event_type,'at',s.source_at,'status',
  case when s.workflow='PAYMENT_FAILED' then p.status
       when sh.id is not null then sh.status
       when s.workflow='ORDER_CONFIRMATION' then o.status else null end);
 return jsonb_build_object('delivery_id',d.id,'attempt',d.retry_count,'destination',lower(btrim(c.email)),'customer',jsonb_build_object('id',c.id,'name',c.name),
  'subject_id',s.id,'workflow',s.workflow,'source_event_id',e.event_id,'source_at',s.source_at,'cart_id',s.cart_id,'order_id',o.id,'reference',coalesce(o.order_number,s.subject_id::text),
  'version',to_jsonb(v),'rule',jsonb_build_object('id',r.id,'name',r.name,'status',r.status,'version',r.version,'condition_config',r.condition_config,'action_config',r.action_config,'frequency_cap',r.frequency_cap,'quiet_hours',r.quiet_hours,'timezone',r.timezone,'valid_from',r.valid_from,'valid_until',r.valid_until),
  'facts',facts,'origin',pol.customer_origin,'experience_token',cs.experience_token,'experience_token_hash',o.experience_token_hash,
  'epoch',greatest(pol.fresh_after,wf.fresh_after),'expires_at',s.expires_at,'company_address',pol.business_address);
end $$;

-- Preserve the service-only function boundary; this migration changes no delivery rows.
revoke all on function public.comm_email_context(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.comm_email_context(uuid,jsonb) to service_role;

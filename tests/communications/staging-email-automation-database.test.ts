import {PGlite} from '@electric-sql/pglite';
import {readFileSync,readdirSync} from 'node:fs';
import {beforeAll,afterAll,beforeEach,describe,it,expect} from 'vitest';
import {resolveMessageVariables} from '../../lib/communications/variables';
import {validateEmailVariables} from '../../lib/communications/stagingEmailAutomation';
import {compileEmail} from '../../lib/communications/email';
let db:PGlite;let serial=0;let version:string;let rule:string;
const context={environment:'preview',branch:'staging',project_ref:'jwsivyxapfnyaafdcdos',base_url:'https://staging.uppermost.store',dry_run:true,customer_origin:'https://shining-patterns-900607--uppermost-staging-q827fsqyv.framer.app'};
async function one<T=Record<string,any>>(sql:string,args:unknown[]=[]){return (await db.query<T>(sql,args)).rows[0];}
beforeAll(async()=>{
 db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select null::uuid$$;
 create table analytics_visitors(visitor_id text primary key,current_session_id text,last_seen_at timestamptz default now(),is_online boolean default true,device_type text,browser text,os text,time_zone text,country text,city text,region text,ip_timezone text,referrer text,utm_source text,utm_medium text,utm_campaign text);
 create table analytics_sessions(session_id text primary key,visitor_id text,last_seen_at timestamptz default now(),is_online boolean default true,is_active boolean default true,device_type text,browser text,os text,time_zone text,country text,city text,region text,ip_timezone text,referrer text,utm_source text,utm_medium text,utm_campaign text,source text,medium text,campaign text);
 create table analytics_events(id bigint generated always as identity primary key,visitor_id text,session_id text,event_name text,metadata jsonb,created_at timestamptz,page_url text,page_path text,page_title text,device_type text,time_zone text,country text,city text,region text,ip_timezone text);
 create table whatsapp_messages(id uuid primary key default gen_random_uuid(),status text check(status in ('queued','sent','delivered','read','failed')));
 create table um_leads(id uuid primary key default gen_random_uuid(),first_name text,last_name text,email text,phone text,status text default 'new',consent_email boolean default false,consent_whatsapp boolean default false,consent_recorded_at timestamptz,metadata jsonb default '{}');
 create table brevo_email_events(id uuid default gen_random_uuid(),email text,event text,message_id text,event_timestamp timestamptz default now());`);
 for(const f of readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql')).sort())await db.exec(readFileSync('supabase/migrations/'+f,'utf8').replace(/create extension if not exists pgcrypto;/gi,''));
 version=(await one("select comm_create_template_version($1,null) id",[JSON.stringify({logical_key:'UPPERMOST_ORDER_CONFIRMATION_V1',name:'Order',channel:'EMAIL',category:'TRANSACTIONAL',subject:'Order {{order_number}}',html_content:'<p>{{order_number}} {{name}} {{payment_status}} {{company_address}}</p>',structured_content:{},change_reason:'Staging test',parameter_schema:{required:['order_number','name','payment_status','company_address']}})])).id;
 await db.query('select comm_activate_template($1)',[version]);
 rule=(await one("insert into communication_rules(name,status,trigger_type,trigger_event_type,condition_config,action_config) values('UPPERMOST_ORDER_CONFIRMATION_V1','ACTIVE','EVENT','commerce.order.confirmed','{\"field\":\"order_count\",\"op\":\"gte\",\"value\":1}',$1) returning id",[JSON.stringify({templates:{EMAIL:version},variables:{company_address:'Fixture business address'}})])).id;
 for(const wf of (await db.query<{workflow:string;rule_name:string}>("select workflow,rule_name from communication_email_workflows where workflow<>'ORDER_CONFIRMATION'")).rows){
  const category=['PAYMENT_FAILED','SHIPPING_UPDATE','DELIVERY_CONFIRMATION'].includes(wf.workflow)?'TRANSACTIONAL':'MARKETING';
  const v=(await one('select comm_create_template_version($1,null) id',[JSON.stringify({logical_key:wf.rule_name,name:wf.rule_name,channel:'EMAIL',category,subject:'Test',html_content:'<p>{{name}}</p>',structured_content:{},parameter_schema:{required:['name']},change_reason:'Database fixture'})])).id;
  await db.query('select comm_activate_template($1)',[v]);await db.query("insert into communication_rules(name,status,trigger_type,condition_config,action_config,quiet_hours) values($1,'ACTIVE','SCHEDULE','{\"all\":[]}',$2,'{\"start\":0,\"end\":0}')",[wf.rule_name,JSON.stringify({templates:{EMAIL:v},variables:{}})]);
 }
},60000);
afterAll(async()=>{await db?.close();});
beforeEach(async()=>{
 await db.exec("update communication_email_policy set enabled=false;update communication_email_policy set enabled=true,stage='OPEN',receipt_confirmed_at=now(),daily_limit=50,recovery_ready=true;update communication_email_workflows set enabled=false;update communication_email_workflows set enabled=true where workflow='ORDER_CONFIRMATION';update communication_rules set status='ACTIVE' where name='UPPERMOST_ORDER_CONFIRMATION_V1';delete from communication_email_attempts;delete from communication_email_days;");
});
async function fixture(prepare=true){
 const n=++serial,c=(await one("insert into customers(name,email,normalized_email,normalized_phone) values('Email test',$1,$1,$2) returning id",[`test${n}@example.test`,`+9190000${String(n).padStart(5,'0')}`])).id;
 const o=(await one("insert into orders(customer_id,status,subtotal_paise,total_paise,address_snapshot,pricing_snapshot) values($1,'PAYMENT_PENDING',10000,10000,'{}','{}') returning id",[c])).id;
 const q=(await one("insert into commerce_quotes(public_id,token_hash,customer_id,cart_fingerprint,items,price_snapshot,pricing_version,promotion_version,valid_until) values($1,'fixture',$2,'fixture','[]','{}','1','1',now()+interval '1 hour') returning id",[`quote_email_${n}`,c])).id;
 const a=(await one("insert into customer_addresses(customer_id,name,phone,line1,city,state,postal_code) values($1,'Fixture','9000000000','Fixture','Fixture','Fixture','110001') returning id",[c])).id;
 const cs=(await one("insert into checkout_sessions(quote_id,customer_id,address_id,guest_session_id,payment_kind,purchase_shape,amount_paise,address_snapshot,pricing_snapshot,order_id,provider_order_id) values($1,$2,$3,'fixture','ONE_TIME','BUY_ONCE',10000,'{}','{}',$4,$5) returning id",[q,c,a,o,`order_${n}`])).id;
 await db.query('update orders set checkout_session_id=$1 where id=$2',[cs,o]);
 await db.query("insert into payment_attempts(order_id,checkout_session_id,provider,kind,status,normalized_state,amount_paise,currency,provider_order_id,provider_payment_id) values($1,$2,'RAZORPAY','ONE_TIME','CAPTURED','CONFIRMED',10000,'INR',$3,$4)",[o,cs,`order_${n}`,`pay_${n}`]);
 await db.query("update orders set status='CONFIRMED',paid_at=now() where id=$1",[o]);
 const e=await one("select id from integration_outbox where event_type='commerce.order.confirmed' and customer_id=$1",[c]);
 await db.query('select comm_apply_projection($1)',[e.id]);await db.query('select comm_email_capture($1,$2)',[e.id,context]);
 await db.query("update integration_outbox set status='completed' where id=$1",[e.id]);
 if(prepare)await db.query('select comm_email_dispatch($1)',[context]);
 const s=await one('select * from communication_email_subjects where customer_id=$1',[c]);
 if(!prepare)return {c,o,e:e.id,s:s.id,d:''};
 await db.query('select comm_snapshot_batch($1)',[s.run_id]);await db.query('select comm_prepare_recipients($1)',[s.run_id]);
 const d=await one('select d.id from message_deliveries d join communication_run_recipients r on r.id=d.run_recipient_id where r.run_id=$1',[s.run_id]);
 await db.query('select comm_claim_delivery($1)',[d.id]);return {c,o,e:e.id,s:s.id,d:d.id};
}
async function inspect(id:string){return (await one('select comm_email_inspect($1,$2) result',[id,context])).result;}
async function reserve(id:string,fingerprint:string){return (await one('select comm_email_reserve($1,$2,$3) result',[id,context,fingerprint])).result;}
async function prepareSubject(customer:string,w:string){
 await db.query('select comm_email_dispatch($1)',[context]);const s=await one('select * from communication_email_subjects where customer_id=$1 and workflow=$2',[customer,w]);
 await db.query('select comm_snapshot_batch($1)',[s.run_id]);await db.query('select comm_prepare_recipients($1)',[s.run_id]);const d=await one('select d.id from message_deliveries d join communication_run_recipients rec on rec.id=d.run_recipient_id where rec.run_id=$1',[s.run_id]);await db.query('select comm_claim_delivery($1)',[d.id]);return d.id as string;
}
async function captureEvent(customer:string,type:string){const e=await one('select id from integration_outbox where customer_id=$1 and event_type=$2 order by created_at desc,id desc limit 1',[customer,type]);await db.query('select comm_apply_projection($1)',[e.id]);await db.query('select comm_email_capture($1,$2)',[e.id,context]);}
describe('durable staging EMAIL authorization',()=>{
 it('renders payment_status from the actual verified SQL context for an order confirmation',async()=>{
  const f=await fixture();const {context:ctx}=await inspect(f.d);
  expect(ctx.reason).toBeUndefined();expect(ctx.facts.payment_status).toBe('CAPTURED');
  const variables=resolveMessageVariables(ctx.customer,{title:'Uppermost',body:''},ctx.facts,ctx.rule.action_config.variables,ctx.version.parameter_schema.required);
  expect(()=>validateEmailVariables(ctx.version,variables,ctx.origin)).not.toThrow();
  expect(compileEmail(ctx.version.html_content,variables).html).toContain('CAPTURED Fixture business address');
  expect(ctx.facts.event_type).toBe('commerce.order.confirmed');
  expect(variables.payment_status).toBe('CAPTURED');
  expect(variables.event_at).toBe(ctx.source_at);
  expect((await one('select count(*)::int n from communication_email_attempts where delivery_id=$1',[f.d])).n).toBe(0);
 });
 it.each([['PAYMENT_FAILED','FAILED','payment_status','commerce.payment.changed'],['SHIPPING_UPDATE','SHIPPED','shipment_status','commerce.shipment.changed'],['DELIVERY_CONFIRMATION','DELIVERED','shipment_status','commerce.shipment.changed']])('renders verified status for %s from SQL through the variable resolver',async(w,status,key,eventType)=>{
  const f=await fixture();await db.query('update communication_email_workflows set enabled=true where workflow=$1',[w]);
  if(w==='PAYMENT_FAILED'){
   await db.query("update orders set status='PAYMENT_PENDING',paid_at=null where id=$1",[f.o]);await db.query("update payment_attempts set status='FAILED',normalized_state='FAILED_RETRYABLE' where order_id=$1",[f.o]);
  }else{const shipment=(await one("insert into shipments(order_id,status) values($1,'PENDING') returning id",[f.o])).id;await db.query('update shipments set status=$1 where id=$2',[status,shipment]);}
  await captureEvent(f.c,eventType);const d=await prepareSubject(f.c,w);const {context:ctx}=await inspect(d);expect(ctx.reason).toBeUndefined();
  const variables=resolveMessageVariables(ctx.customer,{title:'Uppermost',body:''},ctx.facts,{[key]:'FORGED'},[key]);
  const template={html_content:`<p>{{${key}}}</p>`,parameter_schema:{required:[key]}};
  expect(()=>validateEmailVariables(template,variables,ctx.origin)).not.toThrow();
  expect(compileEmail(template.html_content,variables).html).toBe(`<p>${status}</p>`);
  expect(ctx.facts.event_type).toBe(eventType);expect(ctx.facts.status).toBe(status);
 });
 it('accepts a new owned captured order, reserves once and snapshots recipient',async()=>{const f=await fixture(),v=await inspect(f.d);expect(v.context.reason).toBeUndefined();expect(await reserve(f.d,v.fingerprint)).toEqual({reserved:true});expect((await reserve(f.d,v.fingerprint)).reason).toBe('EMAIL_ATTEMPT_ALREADY_RESERVED');expect((await one('select recipient_email from message_deliveries where id=$1',[f.d])).recipient_email).toMatch(/@example.test$/);});
 it('immediately honors the off switch at provider reservation',async()=>{const f=await fixture(),v=await inspect(f.d);await db.exec('update communication_email_policy set enabled=false');expect((await reserve(f.d,v.fingerprint)).reason).toBe('STAGING_EMAIL_DISABLED');});
 it('rejects production context',async()=>{const f=await fixture();expect((await one('select comm_email_context($1,$2) result',[f.d,{...context,environment:'production'}])).result.reason).toBe('STAGING_EMAIL_CONFIGURATION_INVALID');});
 it('rejects an order with missing captured evidence independently of placeholders',async()=>{const f=await fixture();await db.query("update payment_attempts set status='FAILED',normalized_state='FAILED_RETRYABLE' where order_id=$1",[f.o]);expect((await inspect(f.d)).context.reason).toBe('CAPTURED_PAYMENT_REQUIRED');});
 it('rejects customer/order mismatch',async()=>{const f=await fixture();const other=(await one("insert into customers(name,normalized_phone) values('Other','+918888888888') returning id")).id;await db.query('update orders set customer_id=$1 where id=$2',[other,f.o]);expect((await inspect(f.d)).context.reason).toBe('ORDER_OWNERSHIP_MISMATCH');});
 it('rejects paused current rules and modified recipient before HTTP',async()=>{const f=await fixture(),v=await inspect(f.d);await db.query("update customers set name='Changed' where id=$1",[f.c]);expect((await reserve(f.d,v.fingerprint)).reason).toBe('EMAIL_AUTHORIZATION_CHANGED');await db.query("update communication_rules set status='PAUSED' where id=$1",[rule]);expect((await inspect(f.d)).context.reason).toBe('ACTIVE_RULE_TEMPLATE_REQUIRED');});
 it('enforces the daily cap durably and uses the IST day',async()=>{const f=await fixture(),v=await inspect(f.d);await db.exec("insert into communication_email_days(day,attempts) values((now() at time zone 'Asia/Kolkata')::date,50)");expect((await reserve(f.d,v.fingerprint)).reason).toBe('STAGING_EMAIL_DAILY_CAP');expect((await one('select count(*)::int n from communication_email_attempts')).n).toBe(0);});
 it('deduplicates the same event independently of schedule invocation',async()=>{const f=await fixture();await db.query('select comm_email_capture($1,$2)',[f.e,context]);await db.query('select comm_email_dispatch($1)',[context]);expect((await one('select count(*)::int n from communication_email_subjects where customer_id=$1',[f.c])).n).toBe(1);});
 it('cannot revive old work by cycling the switch',async()=>{const f=await fixture();await db.exec('update communication_email_policy set enabled=false;update communication_email_policy set enabled=true');expect((await inspect(f.d)).context.reason).toBe('SOURCE_OUTSIDE_FRESH_WINDOW');});
 it('denies browser roles access to send functions and tables',async()=>{expect((await one("select has_function_privilege('anon','comm_email_reserve(uuid,jsonb,text)','execute') allowed")).allowed).toBe(false);expect((await one("select has_table_privilege('authenticated','communication_email_policy','select') allowed")).allowed).toBe(false);});
 it('serializes concurrent reservations at the last daily slot',async()=>{const a=await fixture(),b=await fixture();const ia=await inspect(a.d),ib=await inspect(b.d);await db.exec("insert into communication_email_days(day,attempts) values((now() at time zone 'Asia/Kolkata')::date,49)");const results=await Promise.all([reserve(a.d,ia.fingerprint),reserve(b.d,ib.fingerprint)]);expect(results.filter(r=>r.reserved)).toHaveLength(1);expect(results.filter(r=>r.reason==='STAGING_EMAIL_DAILY_CAP')).toHaveLength(1);});
 it('requires exact failed payment and suppresses successful retries',async()=>{const f=await fixture();await db.exec("update communication_email_workflows set enabled=true where workflow='PAYMENT_FAILED'");await db.query("update orders set status='PAYMENT_PENDING',paid_at=null where id=$1",[f.o]);await db.query("update payment_attempts set status='FAILED',normalized_state='FAILED_RETRYABLE' where order_id=$1",[f.o]);await captureEvent(f.c,'commerce.payment.changed');const d=await prepareSubject(f.c,'PAYMENT_FAILED');expect((await inspect(d)).context.reason).toBeUndefined();await db.query("update payment_attempts set status='CAPTURED',normalized_state='CONFIRMED' where order_id=$1",[f.o]);expect((await inspect(d)).context.reason).toBe('FAILED_ATTEMPT_STALE');});
 it.each([['SHIPPING_UPDATE','SHIPPED'],['DELIVERY_CONFIRMATION','DELIVERED']])('validates %s against the exact owned shipment and current state',async(w,status)=>{const f=await fixture();await db.query('update communication_email_workflows set enabled=true where workflow=$1',[w]);const s=(await one("insert into shipments(order_id,status) values($1,'PENDING') returning id",[f.o])).id;await db.query('update shipments set status=$1 where id=$2',[status,s]);await captureEvent(f.c,'commerce.shipment.changed');const d=await prepareSubject(f.c,w);expect((await inspect(d)).context.reason).toBeUndefined();await db.query("update shipments set status='CANCELLED' where id=$1",[s]);expect((await inspect(d)).context.reason).toBe('SHIPMENT_STATUS_MISMATCH');});
 it('rejects missing marketing consent and honors an opt-out after an eligible welcome',async()=>{
  await db.exec("update communication_email_workflows set enabled=true where workflow='WELCOME'");
  const lead=(await one("insert into um_leads(first_name,email,phone,consent_email,consent_recorded_at,metadata) values('Welcome','newwelcome@example.test','9111111111',true,now(),'{\"lead_stage\":\"completed\"}') returning id")).id;
  const connected=(await one('select comm_connect_lead_welcome($1) result',[lead])).result;await captureEvent(connected.customer_id,'lead.completed');const d=await prepareSubject(connected.customer_id,'WELCOME');expect((await inspect(d)).context.reason).toBeUndefined();await db.query("update communication_preferences set allowed=false where customer_id=$1 and channel='EMAIL' and purpose='MARKETING'",[connected.customer_id]);expect((await inspect(d)).context.reason).toBe('CONSENT_REQUIRED');
 });
 it.each(['PRODUCT_CARE','REPLENISHMENT'])('requires real due time for %s; clock-shifted fixtures are only local evidence',async w=>{
  const f=await fixture();await db.query('update communication_email_workflows set enabled=true where workflow=$1',[w]);await db.query("insert into communication_preferences(customer_id,channel,purpose,allowed,source) values($1,'EMAIL','MARKETING',true,'LOCAL_TEST')",[f.c]);
  const s=(await one("insert into shipments(order_id,status) values($1,'PENDING') returning id",[f.o])).id;await db.query("update shipments set status='DELIVERED' where id=$1",[s]);await captureEvent(f.c,'commerce.shipment.changed');
  expect((await one('select run_id from communication_email_subjects where customer_id=$1 and workflow=$2',[f.c,w])).run_id).toBeNull();
  // Only the disposable local database moves the due clock, never a staging commerce row.
  await db.query("update communication_email_subjects set due_at=now()-interval '1 second' where customer_id=$1 and workflow=$2",[f.c,w]);const d=await prepareSubject(f.c,w);expect((await inspect(d)).context.reason).toBeUndefined();
 });
 it('keeps recovery gated until external Framer publication is verified',async()=>{const f=await fixture();await db.exec("update communication_email_workflows set enabled=true where workflow='PAYMENT_FAILED'");await db.query("update orders set status='PAYMENT_PENDING',paid_at=null where id=$1",[f.o]);await db.query("update payment_attempts set status='FAILED',normalized_state='FAILED_RETRYABLE' where order_id=$1",[f.o]);await captureEvent(f.c,'commerce.payment.changed');const d=await prepareSubject(f.c,'PAYMENT_FAILED');await db.exec('update communication_email_policy set recovery_ready=false');expect((await inspect(d)).context.reason).toBe('RECOVERY_FRAMER_NOT_READY');});
 it('captures a consent-bound cart from safe SKU choices and suppresses purchase before send/resume',async()=>{
  const f=await fixture();await db.exec("update communication_email_workflows set enabled=true where workflow='CART_RECOVERY'");await db.query("insert into communication_preferences(customer_id,channel,purpose,allowed,source) values($1,'EMAIL','MARKETING',true,'LOCAL_TEST')",[f.c]);
  const hash='c'.repeat(64);await db.query("insert into communication_email_links(token_hash,customer_id,purpose,expires_at) values($1,$2,'CART_SESSION',now()+interval '1 day')",[hash,f.c]);
  const v=await one('select sku from product_variants where is_active limit 1');const items=[{line_id:'recovered',sku:v.sku,qty:1,purchase_mode:'BUY_ONCE'}];
  expect((await one('select comm_email_cart($1,$2,$3) result',[hash,items,context])).result).toEqual({saved:true});
  const s=await one("select * from communication_email_subjects where customer_id=$1 and workflow='CART_RECOVERY'",[f.c]);await db.query("update communication_email_subjects set due_at=now()-interval '1 second' where id=$1",[s.id]);
  const d=await prepareSubject(f.c,'CART_RECOVERY');expect((await inspect(d)).context.reason).toBeUndefined();
  const recoverHash='r'.repeat(64);await db.query("insert into communication_email_links(token_hash,customer_id,subject_id,purpose,expires_at) values($1,$2,$3,'RECOVERY',now()+interval '1 day')",[recoverHash,f.c,s.id]);
  const safe=(await one('select comm_email_recover($1,$2) result',[recoverHash,context])).result;expect(safe.requires_fresh_quote).toBe(true);expect(safe.items[0].sku).toBe(v.sku);expect(safe).not.toHaveProperty('email');expect(safe).not.toHaveProperty('quote_token');
  await db.query('update communication_customer_features set cart_converted=true where customer_id=$1',[f.c]);expect((await inspect(d)).context.reason).toBe('PURCHASE_SUPPRESSED');await expect(db.query('select comm_email_recover($1,$2)',[recoverHash,context])).rejects.toThrow('RECOVERY_PURCHASE_SUPPRESSED');
 });
 it('captures checkout recovery only from server-owned prepared lines',async()=>{
  await db.exec("update communication_email_workflows set enabled=true where workflow='CHECKOUT_RECOVERY'");const f=await fixture();await db.query("insert into communication_preferences(customer_id,channel,purpose,allowed,source) values($1,'EMAIL','MARKETING',true,'LOCAL_TEST')",[f.c]);
  await db.query("update orders set status='PAYMENT_PENDING',paid_at=null where id=$1",[f.o]);await db.query("update payment_attempts set status='FAILED',normalized_state='FAILED_RETRYABLE' where order_id=$1",[f.o]);
  await db.query("insert into order_items(order_id,product_id,product_variant_id,line_id,sku,product_name,variant_name,quantity,purchase_mode,unit_price_paise,line_subtotal_paise,line_total_paise,snapshot) select $1,p.id,v.id,'checkout',v.sku,p.name,v.name,1,'BUY_ONCE',10000,10000,10000,'{}' from product_variants v join products p on p.id=v.product_id limit 1",[f.o]);
  await db.query('update checkout_sessions set provider_order_id=provider_order_id where order_id=$1',[f.o]);
  const s=await one("select * from communication_email_subjects where customer_id=$1 and workflow='CHECKOUT_RECOVERY'",[f.c]);expect(s.run_id).toBeNull();await db.query("update communication_email_subjects set due_at=now()-interval '1 second' where id=$1",[s.id]);const d=await prepareSubject(f.c,'CHECKOUT_RECOVERY');expect((await inspect(d)).context.reason).toBeUndefined();
  await db.query("update checkout_sessions set state='ACTIVATION_PENDING' where order_id=$1",[f.o]);expect((await inspect(d)).context.reason).toBe('CHECKOUT_NOT_RECOVERABLE');
 });
 it('requires explicit controlled inbox receipt evidence to open the recipient scope',async()=>{const f=await fixture();await expect(db.query('select comm_email_open($1,$2,$3,$4)',[f.d,'unconfirmed',f.c,context])).rejects.toThrow('EMAIL_MODE_FORBIDDEN');expect((await one('select stage from communication_email_policy')).stage).toBe('OPEN');});
 it('permits a bound ADMIN-controlled DRAFT candidate, never an ordinary DRAFT send',async()=>{
  await db.query("update communication_email_policy set stage='CONTROLLED',controlled_email=$1",[`test${serial+1}@example.test`]);await db.query("update communication_rules set status='DRAFT' where id=$1",[rule]);
  const f=await fixture(false);const actor=(await one('insert into auth.users(id) values(gen_random_uuid()) returning id')).id;await db.query("insert into admin_memberships(user_id,role,active) values($1,'ADMIN',true)",[actor]);
  const d=(await one('select comm_email_candidate($1,$2,$3) id',[f.s,actor,context])).id;await db.query('select comm_claim_delivery($1)',[d]);expect((await inspect(d)).context.reason).toBeUndefined();
  // A later change to the approved candidate invalidates its exact snapshot.
  await db.query("update communication_rules set description='Changed candidate' where id=$1",[rule]);expect((await inspect(d)).context.reason).toBe('ACTIVE_RULE_TEMPLATE_REQUIRED');
 });
 it('does not consume a marketing cooldown when the daily provider cap denies the send',async()=>{
  await db.exec("update communication_email_workflows set enabled=true where workflow='WELCOME'");
  const lead=(await one("insert into um_leads(first_name,email,phone,consent_email,consent_recorded_at,metadata) values('Cap','capwelcome@example.test','9222222222',true,now(),'{\"lead_stage\":\"completed\"}') returning id")).id;
  const connected=(await one('select comm_connect_lead_welcome($1) result',[lead])).result;await captureEvent(connected.customer_id,'lead.completed');const d=await prepareSubject(connected.customer_id,'WELCOME');const checked=await inspect(d);
  await db.exec("insert into communication_email_days(day,attempts) values((now() at time zone 'Asia/Kolkata')::date,50)");expect((await reserve(d,checked.fingerprint)).reason).toBe('STAGING_EMAIL_DAILY_CAP');expect((await one('select count(*)::int n from communication_marketing_reservations where id=$1',[d])).n).toBe(0);
 });
});

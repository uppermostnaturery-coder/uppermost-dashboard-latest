import {PGlite} from '@electric-sql/pglite';
import {readFileSync,readdirSync} from 'node:fs';
import {beforeAll,afterAll,beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
let db:PGlite;let sequence=0;
const correctionName='20261208104210_restricted_whatsapp_order_phone_normalization.sql';
const correction=readFileSync('supabase/migrations/'+correctionName,'utf8');
const functionAttributes="select oid,proowner,proacl,prosecdef,proconfig,provolatile,prorettype,proargtypes::text,proargnames from pg_proc where oid in ('private.whatsapp_order_test_snapshot(uuid,uuid,jsonb)'::regprocedure,'public.comm_dispatch_whatsapp_order_tests(integer,uuid,jsonb)'::regprocedure) order by oid";
type GateRow={id:string;customer_id:string;checkout_session_id:string;run_id:string;message_id:string;action_config:{templates:{WHATSAPP:string}};[key:string]:unknown};
const one=async(sql:string,params:unknown[]=[]) => (await db.query<GateRow>(sql,params)).rows[0];
beforeAll(async()=>{
 vi.stubGlobal('fetch',vi.fn(()=>{throw new Error('REAL_NETWORK_FORBIDDEN');}));
 db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select null::uuid$$;
 create table analytics_visitors(visitor_id text primary key,current_session_id text,last_seen_at timestamptz default now(),is_online boolean default true,device_type text,browser text,os text,time_zone text,country text,city text,region text,ip_timezone text,referrer text,utm_source text,utm_medium text,utm_campaign text);
 create table analytics_sessions(session_id text primary key,visitor_id text,last_seen_at timestamptz default now(),is_online boolean default true,is_active boolean default true,device_type text,browser text,os text,time_zone text,country text,city text,region text,ip_timezone text,referrer text,utm_source text,utm_medium text,utm_campaign text,source text,medium text,campaign text);
 create table analytics_events(id bigint generated always as identity primary key,visitor_id text,session_id text,event_name text,metadata jsonb,created_at timestamptz,page_url text,page_path text,page_title text,device_type text,time_zone text,country text,city text,region text,ip_timezone text);
 create table um_leads(id uuid primary key default gen_random_uuid(),email text not null,phone text,first_name text,last_name text,status text default 'new',consent_email boolean default false,consent_whatsapp boolean default false,consent_recorded_at timestamptz,metadata jsonb default '{}');
 create table whatsapp_messages(id uuid primary key default gen_random_uuid(),lead_id uuid,email text,phone text,template_name text,template_language text,status text,meta_message_id text,created_at timestamptz default now(),sent_at timestamptz,delivered_at timestamptz,read_at timestamptz,failed_at timestamptz);
 grant select,update on um_leads to service_role;`);
 // Supabase installations may grant ALL to service_role by default.
 await db.exec('alter default privileges in schema public grant all on tables to service_role');
 for(const f of readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql')&&f!==correctionName).sort())await db.exec(readFileSync('supabase/migrations/'+f,'utf8').replace(/create extension if not exists pgcrypto;/gi,''));
 const before=(await db.query(functionAttributes)).rows;
 await db.exec(correction);expect((await db.query(functionAttributes)).rows).toEqual(before);
},60000);
afterAll(async()=>{await db?.close();vi.unstubAllGlobals();});
async function customer(){const n=++sequence;const c=await one("insert into customers(name,normalized_email,normalized_phone,phone) values('Fixture',$1,$2,$2) returning id",[`wf${n}@example.test`,`+9192000${String(n).padStart(5,'0')}`]);await db.query("insert into communication_preferences(customer_id,channel,purpose,allowed,source) values($1,'WHATSAPP','MARKETING',true,'TEST')",[c.id]);return c.id as string;}
// A verified payment fixture has the same exact provider evidence persisted by reconciliation.
async function payment(o:string,status='CAPTURED',valid=true){
 const n=++sequence,owner=await one('select customer_id,checkout_session_id from orders where id=$1',[o]);let session=owner.checkout_session_id;
 if(!session){
  const quote=await one("insert into commerce_quotes(public_id,token_hash,customer_id,cart_fingerprint,items,price_snapshot,pricing_version,promotion_version,valid_until) values($1,'fixture',$2,'fixture','[]','{}','1','1',now()+interval '1 hour') returning id",[`quote${n}`,owner.customer_id]);
  const address=await one("insert into customer_addresses(customer_id,name,phone,line1,city,state,postal_code) values($1,'Fixture','9000000000','Fixture','Fixture','Fixture','110001') returning id",[owner.customer_id]);
  session=(await one("insert into checkout_sessions(quote_id,customer_id,address_id,guest_session_id,payment_kind,purchase_shape,amount_paise,address_snapshot,pricing_snapshot,order_id) values($1,$2,$3,'fixture','ONE_TIME','BUY_ONCE',10000,'{}','{}',$4) returning id",[quote.id,owner.customer_id,address.id,o])).id;
  await db.query('update orders set checkout_session_id=$1 where id=$2',[session,o]);
 }
 return (await one("insert into payment_attempts(order_id,checkout_session_id,kind,status,amount_paise,provider_order_id,provider_payment_id,raw_metadata) values($1,$2,'ONE_TIME',$3,10000,$4,$5,$6) returning id",[o,session,status,`order_wf${n}`,`pay_wf${n}`,JSON.stringify({id:`pay_wf${n}`,order_id:`order_wf${n}`,status:status.toLowerCase(),amount:valid?10000:999,currency:'INR'})])).id as string;
}

beforeEach(async()=>{await db.exec('begin');});
afterEach(async()=>{await db.exec('rollback');});
const context={project_ref:'jwsivyxapfnyaafdcdos',base_url:'https://staging.uppermost.store',environment:'preview',branch:'staging',dry_run:true,build_sha:'a'.repeat(40),reviewed_build_sha:'a'.repeat(40),app_id:'111',waba_id:'222',sender_id:'333'};
async function fixture(phone:string|null='9000000000',canonical:string|null='+919000000000',recipients=['+919000000000'],expiry='5 minutes'){
 const v=(await one('select comm_create_template_version($1,null) id',[JSON.stringify({logical_key:'UPPERMOST_WHATSAPP_ORDER_CONFIRMATION_V1',name:'Fixture',channel:'WHATSAPP',category:'TRANSACTIONAL',text_content:'Fixture {{1}} {{2}} {{3}}',structured_content:{components:[{type:'BODY',text:'Fixture {{1}} {{2}} {{3}}'}]},parameter_schema:{required:['name','order_number','total_formatted'],body_parameters:['name','order_number','total_formatted']},change_reason:'Local regression fixture'})])).id;
 await db.query("update communication_template_provider_artifacts set provider_status='APPROVED',provider_template_id='1449102433837178',provider_template_name='uppermost_order_confirmation_v1',provider_language='en',sync_mode='PROVIDER_TEMPLATE' where template_version_id=$1",[v]);
 await db.query("update communication_template_versions set status='ACTIVE' where id=$1",[v]);
 const rule=(await one("insert into communication_rules(name,status,trigger_type,trigger_event_type,condition_config,action_config,channel_strategy,quiet_hours,approved_at,valid_from) values('UPPERMOST_WHATSAPP_ORDER_CONFIRMATION_V1','ACTIVE','EVENT','commerce.order.confirmed','{\"all\":[]}',$1,'[\"WHATSAPP\"]','{\"start\":0,\"end\":0}',now()-interval '1 day',now()-interval '1 day') returning id",[JSON.stringify({templates:{WHATSAPP:v},variables:{}})])).id;
 const actor=(await one('insert into auth.users(id) values(gen_random_uuid()) returning id')).id;
 await db.query("insert into admin_memberships(user_id,role) values($1,'ADMIN')",[actor]);
 const w=(await one("insert into communication_whatsapp_order_test_windows(approval_ref,approved_by,template_version_id,recipient_phones,context,expires_at,max_sends) values(gen_random_uuid(),$1,$2,$3,$4,clock_timestamp()+$5::interval,1) returning id",[actor,v,recipients,JSON.stringify(context),expiry])).id;
 const c=await customer();await db.query('update customers set phone=$1,normalized_phone=$2 where id=$3',[phone,canonical,c]);
 await db.query("insert into communication_preferences(customer_id,channel,purpose,allowed,source) values($1,'WHATSAPP','TRANSACTIONAL',true,'FIXTURE')",[c]);
 // Independent real transactions use fresh timestamps after window issuance.
 const o=(await one("insert into orders(customer_id,status,subtotal_paise,total_paise,address_snapshot,pricing_snapshot,created_at,paid_at) values($1,'CONFIRMED',10000,10000,'{}','{}',clock_timestamp(),clock_timestamp()) returning id",[c])).id;
 await payment(o);await db.query("update payment_attempts set normalized_state='CONFIRMED' where order_id=$1",[o]);
 const e=(await one("insert into integration_outbox(provider,operation,aggregate_id,idempotency_key,event_type,customer_id,payload,created_at) values('COMMUNICATIONS','EVENT',$2::text,$2::text,'commerce.order.confirmed',$1,jsonb_build_object('order_id',$2::text),clock_timestamp()) returning id",[c,o])).id;
 await db.query("select private.record_whatsapp_intent('ORDER_CONFIRMATION',$1,$2,$1,null,null,$3,clock_timestamp())",[o,c,e]);
 await db.exec('update communication_whatsapp_workflow_intents set created_at=clock_timestamp()');
 return {w,c,o,v,rule};
}
type Fixture=Awaited<ReturnType<typeof fixture>>;
async function dispatch(f:Fixture){
 await db.query('select comm_dispatch_whatsapp_workflows(50,true)');
 await db.exec('update communication_runs set created_at=clock_timestamp()');
 await db.query('select comm_dispatch_whatsapp_order_tests(50,$1,$2)',[f.w,JSON.stringify(context)]);
 return one('select r.* from communication_runs r join communication_whatsapp_workflow_intents i on i.run_id=r.id where i.order_id=$1',[f.o]);
}
async function delivery(f:Fixture){
 const run=await dispatch(f);expect(run.dry_run).toBe(false);
 await db.query('select comm_snapshot_batch($1)',[run.id]);await db.query('select comm_prepare_recipients($1)',[run.id]);
 const d=(await one("select id from message_deliveries where customer_message_id=(select message_id from communication_whatsapp_workflow_intents where order_id=$1) and channel='WHATSAPP'",[f.o])).id;
 await db.query('update message_deliveries set created_at=clock_timestamp() where id=$1',[d]);
 await db.query('select * from comm_claim_delivery($1)',[d]);return d;
}
const authorize=async(f:Fixture,d:string)=>(await one('select comm_authorize_whatsapp_order_test($1,$2,$3) b',[d,f.w,JSON.stringify(context)])).b;
const reserve=async(f:Fixture,d:string,b:unknown)=>(await one('select comm_reserve_whatsapp_order_test($1,$2,$3,$4) ok',[d,f.w,JSON.stringify(context),JSON.stringify(b)])).ok;
describe('restricted order phone normalization on in-memory Postgres',()=>{
 it('upgrades an already-applied snapshot in place and verifies raw/canonical binding independently of dispatch',async()=>{
  const f=await fixture(),d=await delivery(f);
  const historical=readFileSync('supabase/migrations/20261204083747_restricted_whatsapp_order_tests.sql','utf8');
  const oldSnapshot=historical.slice(historical.indexOf('create function private.whatsapp_order_test_snapshot('),historical.indexOf('-- Dispatch remains bounded')).replace('create function ','create or replace function ');
  await db.exec(oldSnapshot);expect(await authorize(f,d)).toBeNull();
  // Do not commit the enclosing test transaction when simulating an upgrade.
  await db.exec(correction.replace(/^begin;$/m,'').replace(/^commit;$/m,''));
  expect(await authorize(f,d)).toMatchObject({destination:'+919000000000'});
 });
 it.each([null,'','919000000000','+919111111111'])('does not dispatch against invalid or inconsistent saved identity %s',async saved=>{
  const f=await fixture('+919000000000',saved);expect((await dispatch(f))?.dry_run).not.toBe(false);
 });
 it('preserves service-only function permissions and RLS',async()=>{
  for(const role of ['anon','authenticated'])for(const signature of ['private.whatsapp_order_test_snapshot(uuid,uuid,jsonb)','public.comm_dispatch_whatsapp_order_tests(integer,uuid,jsonb)']){
   expect((await one('select has_function_privilege($1,$2,\'EXECUTE\') ok',[role,signature])).ok).toBe(false);
  }
  expect((await one("select bool_and(relrowsecurity) ok from pg_class where oid in ('communication_whatsapp_order_test_windows'::regclass,'communication_whatsapp_order_test_attempts'::regclass)")).ok).toBe(true);
  await db.exec('set local role service_role');
  expect((await one('select comm_dispatch_whatsapp_order_tests(1,gen_random_uuid(),$1) n',[JSON.stringify(context)])).n).toBe(0);
  await db.exec('reset role');
 });
 it.each([['9000000000','+919000000000'],['(900) 000-0000','+919000000000'],['+91 90000 00000','+919000000000'],['+44 7700 900123','+447700900123'],['447700900123','+447700900123']])('binds %s to %s throughout dispatch, authorization and reservation',async(raw,canonical)=>{
  const f=await fixture(raw,canonical,[canonical]),d=await delivery(f),b=await authorize(f,d);
  expect(b).toMatchObject({destination:canonical,customer_id:f.c,order_id:f.o});
  expect(await reserve(f,d,b)).toBe(true);expect(await reserve(f,d,b)).toBe(false);
  expect((await one('select binding from communication_whatsapp_order_test_attempts where delivery_id=$1',[d])).binding).toMatchObject({destination:canonical});expect(fetch).not.toHaveBeenCalled();
 });
 it.each(['',null,'abc','123','00000000000','1234567890123456','911111111111'])('keeps invalid or inconsistent raw %s dry',async raw=>{
  const f=await fixture(raw);expect((await dispatch(f))?.dry_run).not.toBe(false);
 });
 it('does not opt in a phone outside the window recipient list',async()=>{
  const f=await fixture('9000000000','+919000000000',['+919111111111']);expect((await dispatch(f)).dry_run).toBe(true);
 });
 it.each(['missing-raw','missing-canonical','invalid-canonical','mismatch','consent-missing','consent-denied','STOP','ownership','payment-status','payment-amount','payment-currency','event','template','context','wrong-window'])('denies %s at authorization and reservation',async change=>{
  const f=await fixture(),d=await delivery(f),b=await authorize(f,d);expect(b).not.toBeNull();
  if(change==='missing-raw')await db.query('update customers set phone=null where id=$1',[f.c]);
  if(change==='missing-canonical')await db.query('update customers set normalized_phone=null where id=$1',[f.c]);
  if(change==='invalid-canonical')await db.query("update customers set normalized_phone='919000000000' where id=$1",[f.c]);
  if(change==='mismatch')await db.query("update customers set phone='9111111111' where id=$1",[f.c]);
  if(change==='consent-missing')await db.query("delete from communication_preferences where customer_id=$1 and purpose='TRANSACTIONAL'",[f.c]);
  if(change==='consent-denied')await db.query("update communication_preferences set allowed=false where customer_id=$1",[f.c]);
  if(change==='STOP')await db.query("select comm_phone_opt_out('9000000000','WHATSAPP')");
  if(change==='ownership'){const other=await customer();await db.query('update orders set customer_id=$1 where id=$2',[other,f.o]);}
  if(change==='payment-status')await db.query("update payment_attempts set status='FAILED' where order_id=$1",[f.o]);
  if(change==='payment-amount')await db.query('update payment_attempts set amount_paise=999 where order_id=$1',[f.o]);
  if(change==='payment-currency')await db.query("update payment_attempts set raw_metadata=jsonb_set(raw_metadata,'{currency}','\"USD\"') where order_id=$1",[f.o]);
  if(change==='event')await db.query("update integration_outbox set payload='{}' where event_type='commerce.order.confirmed'");
  if(change==='template')await db.query("update communication_template_provider_artifacts set provider_status='PAUSED' where template_version_id=$1",[f.v]);
  if(change==='context')context.sender_id='999';
  if(change==='wrong-window')f.w='00000000-0000-4000-8000-000000000098';
  try{expect(await authorize(f,d)).toBeNull();expect(await reserve(f,d,b)).toBe(false);}
  finally{context.sender_id='333';}
  expect((await one('select count(*)::int n from communication_whatsapp_order_test_attempts')).n).toBe(0);
 });
 it('fails closed after absolute window expiry without spending an attempt',async()=>{
  const f=await fixture('9000000000','+919000000000',['+919000000000'],'5 seconds'),d=await delivery(f),b=await authorize(f,d);
  expect(b).not.toBeNull();const remaining=Number((await one('select greatest(0,extract(epoch from expires_at-clock_timestamp())*1000)::int ms from communication_whatsapp_order_test_windows where id=$1',[f.w])).ms);await new Promise(resolve=>setTimeout(resolve,remaining+30));expect(await authorize(f,d)).toBeNull();expect(await reserve(f,d,b)).toBe(false);
 },10000);
});

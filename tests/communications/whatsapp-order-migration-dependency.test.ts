import {PGlite} from '@electric-sql/pglite';
import {readFileSync,readdirSync} from 'node:fs';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';

const dormantName='20261030065048_dormant_whatsapp_e2e_gate.sql';
const restrictedName='20261204083747_restricted_whatsapp_order_tests.sql';
const correctionName='20261208104210_restricted_whatsapp_order_phone_normalization.sql';
const migration=readFileSync('supabase/migrations/'+restrictedName,'utf8');
const dormant=readFileSync('supabase/migrations/'+dormantName,'utf8');
const start=dormant.indexOf('create function private.whatsapp_e2e_context_valid(');
const end=dormant.indexOf('$$;',start)+3;
const original=dormant.slice(start,end);
const permissions=`revoke all on function private.whatsapp_e2e_context_valid(jsonb) from public,anon,authenticated;
grant execute on function private.whatsapp_e2e_context_valid(jsonb) to service_role;`;
const context={project_ref:'jwsivyxapfnyaafdcdos',base_url:'https://staging.uppermost.store',environment:'preview',branch:'staging',dry_run:true,build_sha:'a'.repeat(40),reviewed_build_sha:'a'.repeat(40),app_id:'111',waba_id:'222',sender_id:'333'};
let db:PGlite;
async function one(sql:string,params:unknown[]=[]){return (await db.query<Record<string,unknown>>(sql,params)).rows[0];}
async function validate(value:unknown){return (await one('select private.whatsapp_e2e_context_valid($1::jsonb) ok',[JSON.stringify(value)])).ok;}
beforeAll(async()=>{
 db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select null::uuid$$;
 create table analytics_visitors(visitor_id text primary key,current_session_id text,last_seen_at timestamptz default now(),is_online boolean default true,device_type text,browser text,os text,time_zone text,country text,city text,region text,ip_timezone text,referrer text,utm_source text,utm_medium text,utm_campaign text);
 create table analytics_sessions(session_id text primary key,visitor_id text,last_seen_at timestamptz default now(),is_online boolean default true,is_active boolean default true,device_type text,browser text,os text,time_zone text,country text,city text,region text,ip_timezone text,referrer text,utm_source text,utm_medium text,utm_campaign text,source text,medium text,campaign text);
 create table analytics_events(id bigint generated always as identity primary key,visitor_id text,session_id text,event_name text,metadata jsonb,created_at timestamptz,page_url text,page_path text,page_title text,device_type text,time_zone text,country text,city text,region text,ip_timezone text);
 create table um_leads(id uuid primary key default gen_random_uuid(),email text not null,phone text,first_name text,last_name text,status text default 'new',consent_email boolean default false,consent_whatsapp boolean default false,consent_recorded_at timestamptz,metadata jsonb default '{}');
 create table whatsapp_messages(id uuid primary key default gen_random_uuid(),lead_id uuid,email text,phone text,template_name text,template_language text,status text,meta_message_id text,created_at timestamptz default now(),sent_at timestamptz,delivered_at timestamptz,read_at timestamptz,failed_at timestamptz);
 grant select,update on um_leads to service_role;`);
 for(const file of readdirSync('supabase/migrations').filter(file=>file.endsWith('.sql')&&file!==dormantName&&file!==restrictedName&&file!==correctionName).sort()){
  await db.exec(readFileSync('supabase/migrations/'+file,'utf8').replace(/create extension if not exists pgcrypto;/gi,''));
 }
 expect((await one("select to_regprocedure('private.whatsapp_e2e_context_valid(jsonb)') missing")).missing).toBeNull();
},60000);
beforeEach(async()=>{await db.exec('begin');});
afterEach(async()=>{await db.exec('rollback');});
afterAll(async()=>{await db?.close();});

describe('restricted migration without dormant shipment migration',()=>{
 it('installs only the missing validator and restricted-order schema, with working service-only RPCs',async()=>{
  await db.exec(migration);
  await db.exec(readFileSync('supabase/migrations/'+correctionName,'utf8').replace(/^begin;$/m,'').replace(/^commit;$/m,''));
  expect(await validate(context)).toBe(true);
  expect((await one("select to_regclass('public.communication_whatsapp_e2e_authorizations') old_table,to_regprocedure('public.comm_reserve_whatsapp_e2e(uuid,jsonb)') old_rpc"))).toEqual({old_table:null,old_rpc:null});
  const actor=await one('insert into auth.users(id) values(gen_random_uuid()) returning id');
  await db.query("insert into admin_memberships(user_id,role) values($1,'ADMIN')",[actor.id]);
  const version=await one('select comm_create_template_version($1,null) id',[JSON.stringify({logical_key:'DEPENDENCY_FIXTURE',name:'Dependency fixture',channel:'WHATSAPP',category:'TRANSACTIONAL',structured_content:{},parameter_schema:{},change_reason:'In-memory dependency check'})]);
  await db.exec('set local role service_role');
  const window=await one("insert into communication_whatsapp_order_test_windows(approval_ref,approved_by,template_version_id,recipient_phones,context,expires_at,max_sends) values(gen_random_uuid(),$1,$2,array['+919000000000'],$3,clock_timestamp()+interval '5 minutes',2) returning id",[actor.id,version.id,JSON.stringify(context)]);
  expect((await one('select private.whatsapp_order_test_window_valid(w,$2) ok from communication_whatsapp_order_test_windows w where id=$1',[window.id,JSON.stringify(context)])).ok).toBe(true);
  expect((await one('select comm_dispatch_whatsapp_order_tests(1,$1,$2) n',[window.id,JSON.stringify(context)])).n).toBe(0);
  expect((await one('select comm_authorize_whatsapp_order_test(gen_random_uuid(),$1,$2) b',[window.id,JSON.stringify(context)])).b).toBeNull();
  expect((await one('select comm_reserve_whatsapp_order_test(gen_random_uuid(),$1,$2,\'{}\') ok',[window.id,JSON.stringify(context)])).ok).toBe(false);
  await db.exec('reset role');
  for(const role of ['anon','authenticated'])expect((await one("select has_function_privilege($1,'private.whatsapp_e2e_context_valid(jsonb)','EXECUTE') ok",[role])).ok).toBe(false);
  expect((await one("select has_function_privilege('service_role','private.whatsapp_e2e_context_valid(jsonb)','EXECUTE') ok")).ok).toBe(true);
 });
 it.each([false,true])('preserves the original definition and enforces its ACL, already restricted=%s',async restricted=>{
  await db.exec(original+(restricted?permissions:''));
  const before=await one("select oid,pg_get_functiondef(oid) definition from pg_proc where oid='private.whatsapp_e2e_context_valid(jsonb)'::regprocedure");
  await db.exec(migration);
  expect(await one("select oid,pg_get_functiondef(oid) definition from pg_proc where oid='private.whatsapp_e2e_context_valid(jsonb)'::regprocedure")).toEqual(before);
  for(const role of ['anon','authenticated'])expect((await one("select has_function_privilege($1,'private.whatsapp_e2e_context_valid(jsonb)','EXECUTE') ok",[role])).ok).toBe(false);
  expect((await one("select has_function_privilege('service_role','private.whatsapp_e2e_context_valid(jsonb)','EXECUTE') ok")).ok).toBe(true);
 });
 it('accepts Windows line endings without changing an existing function',async()=>{
  await db.exec(original.replace(/\r?\n/g,'\r\n')+permissions);
  const before=await one("select pg_get_functiondef('private.whatsapp_e2e_context_valid(jsonb)'::regprocedure) definition");
  await db.exec(migration.replace(/\r?\n/g,'\r\n'));
  expect(await one("select pg_get_functiondef('private.whatsapp_e2e_context_valid(jsonb)'::regprocedure) definition")).toEqual(before);
 });
 it.each(['body','literal-space','strict','security-definer','volatility','search-path','return-type','argument-default'])('rejects a different %s without replacing it or creating restricted tables',async change=>{
  let sql=original;
  if(change==='body')sql=sql.replace("c->>'environment'='preview'","c->>'environment'='production'");
  if(change==='literal-space')sql=sql.replace("c->>'environment'='preview'","c->>'environment'='preview '");
  if(change==='strict')sql=sql.replace('language sql immutable','language sql immutable strict');
  if(change==='security-definer')sql=sql.replace('language sql immutable','language sql immutable security definer');
  if(change==='volatility')sql=sql.replace('language sql immutable','language sql stable');
  if(change==='search-path')sql=sql.replace("search_path=''","search_path='public'");
  if(change==='return-type')sql="create function private.whatsapp_e2e_context_valid(c jsonb) returns integer language sql immutable set search_path='' as $$ select 1 $$;";
  if(change==='argument-default')sql=sql.replace('(c jsonb)','(c jsonb default null)');
  await db.exec(sql);
  const before=await one("select pg_get_functiondef('private.whatsapp_e2e_context_valid(jsonb)'::regprocedure) definition");
  await db.exec('savepoint incompatible_dependency');
  await expect(db.exec(migration)).rejects.toThrow('WHATSAPP_CONTEXT_VALIDATOR_CONFLICT');
  await db.exec('rollback to savepoint incompatible_dependency');
  expect(await one("select pg_get_functiondef('private.whatsapp_e2e_context_valid(jsonb)'::regprocedure) definition")).toEqual(before);
  expect((await one("select to_regclass('public.communication_whatsapp_order_test_windows') missing")).missing).toBeNull();
 });
 it('retains fail-closed original context behavior for every binding',async()=>{
  await db.exec(migration);
  expect(await validate(context)).toBe(true);
  for(const value of [null,{},[],true,'staging',{...context,dry_run:'true'},{...context,dry_run:false},{...context,reviewed_build_sha:'b'.repeat(40)}])expect(await validate(value)).toBe(false);
  for(const key of Object.keys(context)){
   const missing:Record<string,unknown>={...context};delete missing[key];expect(await validate(missing)).toBe(false);
   expect(await validate({...context,[key]:null})).toBe(false);
  }
  for(const key of ['project_ref','base_url','environment','branch','build_sha','app_id','waba_id','sender_id'])expect(await validate({...context,[key]:'invalid'})).toBe(false);
  expect((await one('select private.whatsapp_e2e_context_valid(null::jsonb) ok')).ok).toBe(false);
 });
});

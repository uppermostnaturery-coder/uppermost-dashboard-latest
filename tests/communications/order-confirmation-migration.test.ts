import {PGlite} from '@electric-sql/pglite';
import {readFileSync,readdirSync} from 'node:fs';
import {beforeAll,afterAll,describe,expect,it} from 'vitest';
import {compileEmail} from '../../lib/communications/email';

let db:PGlite;
const migrationFile=readdirSync('supabase/migrations').find(file=>file.endsWith('_staging_order_confirmation_content.sql'));
if(!migrationFile)throw new Error('Order confirmation migration missing');
const migration=readFileSync(`supabase/migrations/${migrationFile}`,'utf8');
const template=JSON.parse(readFileSync('docs/staging-order-confirmation-email.json','utf8'));
const address='B27, Mayfield Garden, Sector 50, Gurgaon, Haryana, 122018';
const oldId='10000000-0000-4000-8000-000000000001';
beforeAll(async()=>{
 db=new PGlite();
 const engine=readFileSync('supabase/migrations/20261007092407_communications_engine.sql','utf8');
 await db.exec('create schema private;'+engine.slice(engine.indexOf('create table public.communication_templates ('),engine.indexOf('create table public.communication_runs (')));
 await db.exec(engine.slice(engine.indexOf('create function private.guard_template_version()'),engine.indexOf('-- Durable bridge')));
 await db.exec(engine.slice(engine.indexOf('create function public.comm_create_template_version('),engine.indexOf('create function public.comm_queue_template_test(')));
 await db.exec(engine.slice(engine.indexOf('create function public.comm_activate_template('),engine.indexOf('-- All communication state')));
 await db.exec(`insert into communication_templates(id,logical_key,name,purpose,status) values('${oldId}','UPPERMOST_ORDER_CONFIRMATION_V1','Order','TRANSACTIONAL','ACTIVE');
 insert into communication_template_versions(id,template_id,version,status,channel,category,html_content) values('${oldId}','${oldId}',1,'ACTIVE','EMAIL','TRANSACTIONAL','<p>{{ order_url }}</p>');
 create table message_deliveries(id integer,status text,template_version_id uuid,retry_count integer);
 insert into message_deliveries values(1,'RECONCILIATION_PENDING','${oldId}',1);`);
 await db.query(`insert into communication_rules(name,status,version,trigger_type,trigger_event_type,action_config) values('UPPERMOST_ORDER_CONFIRMATION_V1','ACTIVE',4,'EVENT','commerce.order.confirmed',$1)`,[JSON.stringify({templates:{EMAIL:oldId},variables:{company_address:address},abandoned_cart:false})]);
},60000);
afterAll(async()=>{await db?.close();});
describe('staging-only immutable email rollout',()=>{
 it('is a no-op without staging opt-in, then preserves old delivery and address through an idempotent version switch',async()=>{
  await db.exec(migration);
  expect((await db.query('select * from communication_template_versions')).rows).toHaveLength(1);
  await db.exec("set uppermost.staging_project_ref='jwsivyxapfnyaafdcdos';");
  await db.exec(migration);await db.exec(migration);
  const versions=(await db.query<{id:string;status:string;html_content:string}>('select * from communication_template_versions order by version')).rows;
  expect(versions).toHaveLength(2);expect(versions[0]).toMatchObject({id:oldId,status:'SUPERSEDED',html_content:'<p>{{ order_url }}</p>'});
  expect(versions[1]).toMatchObject({status:'ACTIVE',html_content:template.html_content});
  const rule=(await db.query<{version:number;action_config:{variables:{company_address:string};templates:{EMAIL:string}}}>('select * from communication_rules')).rows[0];
  expect(rule.version).toBe(5);expect(rule.action_config.variables.company_address).toBe(address);expect(rule.action_config.templates.EMAIL).toBe(versions[1].id);
  expect((await db.query('select status,retry_count,template_version_id from message_deliveries')).rows[0]).toEqual({status:'RECONCILIATION_PENDING',retry_count:1,template_version_id:oldId});
  expect((await db.query('select sync_mode,provider_template_id from communication_template_provider_artifacts')).rows).toEqual([{sync_mode:'DIRECT_CONTENT',provider_template_id:null}]);
  expect(compileEmail(versions[1].html_content,{name:'Test',order_number:'TEST-ORDER',payment_status:'CAPTURED',company_address:address}).text).toContain(address);
 },60000);
 it('rejects a missing template binding instead of creating a replacement version',async()=>{
  await db.exec('begin;');
  try{
   await db.exec("update communication_rules set action_config=jsonb_set(action_config,'{templates,EMAIL}','\"20000000-0000-4000-8000-000000000001\"'::jsonb);");
   await expect(db.exec(migration)).rejects.toThrow();
  }finally{await db.exec('rollback;');}
 });
});

import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
type Row=Record<string,unknown>;
const state=vi.hoisted(()=>({rpc:vi.fn(),rows:{} as Record<string,Row[]>,updates:[] as Row[]}));
vi.mock('../../lib/communications/store',()=>({rpc:state.rpc,assertDb:(r:{error:unknown})=>{if(r.error)throw new Error('DATABASE_UNAVAILABLE');},db:{from(table:string){
 let rows=[...(state.rows[table]||[])];
 const q={select(){return q;},eq(k:string,v:unknown){rows=rows.filter(r=>r[k]===v);return q;},not(k:string,_op:string,v:unknown){rows=rows.filter(r=>r[k]!==v);return q;},limit(n:number){rows=rows.slice(0,n);return q;},update(value:Row){state.updates.push(value);return q;},single:async()=>({data:rows[0],error:null}),maybeSingle:async()=>({data:rows[0]||null,error:null}),then(resolve:(r:{data:Row[];error:null})=>unknown){return Promise.resolve({data:rows,error:null}).then(resolve);}};return q;
}}}));
import {verifiedStagingWhatsAppOrderPhone,authorizeStagingWhatsAppOrder,isAuthorizedStagingWhatsAppOrder,reserveStagingWhatsAppOrder,stagingWhatsAppOrderConfig} from '../../lib/communications/stagingWhatsAppOrder';
import {communicationSendSuppressionReason} from '../../lib/communications/sendSafety';
import {sendProvider} from '../../lib/communications/providers/send';
import {sendDelivery} from '../../lib/communications/delivery';
import {dispatchWhatsAppWorkflows} from '../../lib/communications/whatsappWorkflows';

const id='00000000-0000-4000-8000-000000000001',version='d3ca6319-853b-4c82-850a-9a359c1f6735';
const context={project_ref:'jwsivyxapfnyaafdcdos',base_url:'https://staging.uppermost.store',environment:'preview',branch:'staging',dry_run:true,build_sha:'a'.repeat(40),reviewed_build_sha:'a'.repeat(40),app_id:'111',waba_id:'222',sender_id:'333'};
const message={id:version,channel:'WHATSAPP',category:'TRANSACTIONAL',structured_content:{components:[{type:'BODY',text:'Fixture {{1}} {{2}} {{3}}'}]},parameter_schema:{required:['name','order_number','total_formatted'],body_parameters:['name','order_number','total_formatted']}};
const artifact={provider:'META_WHATSAPP',sync_mode:'PROVIDER_TEMPLATE',provider_status:'APPROVED',provider_template_id:'1449102433837178',provider_template_name:'uppermost_order_confirmation_v1',provider_language:'en'};
const variables={name:'Fixture',order_number:'UM-FIXTURE',total_formatted:'7500.01'};
function binding(){return {context,window_id:id,delivery_id:id,intent_id:id,order_id:id,customer_id:id,version_id:version,destination:'+919000000000',expires_at:new Date(Date.now()+600000).toISOString(),template:message,artifact,parameters:['Fixture','UM-FIXTURE','7500.01']};}
beforeEach(()=>{
 for(const [key,value] of Object.entries({VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',NEXT_PUBLIC_SUPABASE_URL:'https://jwsivyxapfnyaafdcdos.supabase.co',COMMUNICATION_BASE_URL:'https://staging.uppermost.store',COMMUNICATION_DRY_RUN:'true',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),COMMUNICATION_E2E_REVIEWED_BUILD_SHA:'a'.repeat(40),WHATSAPP_APP_ID:'111',WHATSAPP_BUSINESS_ACCOUNT_ID:'222',WHATSAPP_PHONE_NUMBER_ID:'333',COMMUNICATION_ALLOWED_TEST_PHONES:'919000000000',COMMUNICATION_STAGING_WHATSAPP_ORDER_ENABLED:'true',COMMUNICATION_STAGING_WHATSAPP_ORDER_WINDOW_ID:id}))vi.stubEnv(key,value);
 state.rpc.mockReset().mockResolvedValue(binding());state.rows={};state.updates=[];
 vi.stubGlobal('fetch',vi.fn(()=>{throw new Error('REAL_NETWORK_FORBIDDEN');}));
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
describe('restricted staging WhatsApp order capability',()=>{
 it.each([
  ['9000000000','+919000000000','+919000000000'],['(900) 000-0000','+919000000000','+919000000000'],
  ['+44 7700 900123','+447700900123','+447700900123'],['447700900123','+447700900123','+447700900123'],
  [null,'+919000000000',null],['','+919000000000',null],['abc','+919000000000',null],
  ['123','+123',null],['00000000000','+00000000000',null],['1234567890123456','+1234567890123456',null],
  ['9000000000',null,null],['9000000000','',null],['9000000000','919000000000',null],['9000000000','+919111111111',null],
 ])('verifies raw %s against saved %s without database initialization', (raw,saved,expected)=>{
  expect(verifiedStagingWhatsAppOrderPhone(raw,saved)).toBe(expected);
 });
 it.each(['919000000000','+91 90000 00000','letters919000000000'])('rejects a noncanonical RPC destination %s even if digits are allowlisted',async destination=>{
  state.rpc.mockResolvedValue({...binding(),destination});expect(await authorizeStagingWhatsAppOrder(id)).toBeNull();expect(fetch).not.toHaveBeenCalled();
 });
 it('allows only the database-bound delivery, template, phone and channel',async()=>{
  const auth=await authorizeStagingWhatsAppOrder(id);expect(auth).not.toBeNull();
  expect(isAuthorizedStagingWhatsAppOrder(auth,'WHATSAPP',version,'919000000000')).toBe(true);
  expect(isAuthorizedStagingWhatsAppOrder({...auth!},'WHATSAPP',version,'919000000000')).toBe(false);
  expect(isAuthorizedStagingWhatsAppOrder(auth,'EMAIL',version,'919000000000')).toBe(false);
  expect(isAuthorizedStagingWhatsAppOrder(auth,'WHATSAPP',id,'919000000000')).toBe(false);
  expect(isAuthorizedStagingWhatsAppOrder(auth,'WHATSAPP',version,'919111111111')).toBe(false);
  expect(communicationSendSuppressionReason({channel:'WHATSAPP',versionId:version,destination:'919000000000',whatsappAuthorization:auth})).toBeNull();
  expect(communicationSendSuppressionReason({channel:'SMS',versionId:version,destination:'919000000000',whatsappAuthorization:auth})).toBe('COMMUNICATION_DRY_RUN');
 });
 it.each(['VERCEL_ENV','VERCEL_GIT_COMMIT_REF','NEXT_PUBLIC_SUPABASE_URL','COMMUNICATION_BASE_URL','COMMUNICATION_DRY_RUN','VERCEL_GIT_COMMIT_SHA','COMMUNICATION_E2E_REVIEWED_BUILD_SHA','WHATSAPP_APP_ID','WHATSAPP_BUSINESS_ACCOUNT_ID','WHATSAPP_PHONE_NUMBER_ID','COMMUNICATION_STAGING_WHATSAPP_ORDER_ENABLED','COMMUNICATION_STAGING_WHATSAPP_ORDER_WINDOW_ID'])('fails closed with missing %s before any RPC',async key=>{
  vi.stubEnv(key,'');expect(stagingWhatsAppOrderConfig()).toBeNull();expect(await authorizeStagingWhatsAppOrder(id)).toBeNull();expect(state.rpc).not.toHaveBeenCalled();
 });
 it.each(['phone','expired','context','delivery','template'])('rejects an invalid %s database binding',async kind=>{
  const b=binding();
  if(kind==='phone')b.destination='+919111111111';
  if(kind==='expired')b.expires_at=new Date(0).toISOString();
  if(kind==='context')b.context={...context,build_sha:'b'.repeat(40)};
  if(kind==='delivery')b.delivery_id=version;
  if(kind==='template')b.artifact={...artifact,provider_status:'PENDING'};
  state.rpc.mockResolvedValue(b);expect(await authorizeStagingWhatsAppOrder(id)).toBeNull();
 });
 it('consumes durable allowance once and prevents capability reuse or concurrent reuse',async()=>{
  const auth=await authorizeStagingWhatsAppOrder(id);state.rpc.mockResolvedValue(true);
  const results=await Promise.allSettled([reserveStagingWhatsAppOrder(auth,message,artifact,'919000000000',variables),reserveStagingWhatsAppOrder(auth,message,artifact,'919000000000',variables)]);
  expect(results.map(r=>r.status).sort()).toEqual(['fulfilled','rejected']);expect(state.rpc).toHaveBeenCalledTimes(2);
  expect(isAuthorizedStagingWhatsAppOrder(auth,'WHATSAPP',version,'919000000000')).toBe(false);expect(fetch).not.toHaveBeenCalled();
 });
 it.each(['phone','parameters','body','approval','window','allowlist'])('rechecks %s at the provider boundary without spending on mismatched content',async change=>{
  const auth=await authorizeStagingWhatsAppOrder(id);state.rpc.mockClear();
  const m=structuredClone(message),a={...artifact},v={...variables};let phone='919000000000';
  if(change==='phone')phone='919111111111';
  if(change==='parameters')v.total_formatted='1';
  if(change==='body')m.structured_content.components[0].text='Changed';
  if(change==='approval')a.provider_status='PENDING';
  if(change==='window')vi.stubEnv('COMMUNICATION_STAGING_WHATSAPP_ORDER_WINDOW_ID',version);
  if(change==='allowlist')vi.stubEnv('COMMUNICATION_ALLOWED_TEST_PHONES','');
  await expect(reserveStagingWhatsAppOrder(auth,m,a,phone,v)).rejects.toThrow();expect(state.rpc).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();
 });
 it('quarantines a lost reservation response, never retries it, and cannot reuse the capability',async()=>{
  const auth=await authorizeStagingWhatsAppOrder(id);state.rpc.mockRejectedValue(new Error('private details'));
  await expect(reserveStagingWhatsAppOrder(auth,message,artifact,'919000000000',variables)).rejects.toMatchObject({state:'RECONCILIATION_PENDING',code:'STAGING_WHATSAPP_RESERVATION_AMBIGUOUS'});
  await expect(reserveStagingWhatsAppOrder(auth,message,artifact,'919000000000',variables)).rejects.toThrow();expect(state.rpc).toHaveBeenCalledTimes(2);expect(fetch).not.toHaveBeenCalled();
 });
 it('fails closed when the proposed RPC is unavailable',async()=>{
  state.rpc.mockRejectedValue(new Error('function not installed'));await expect(authorizeStagingWhatsAppOrder(id)).rejects.toThrow('STAGING_WHATSAPP_AUTHORIZATION_UNAVAILABLE');expect(fetch).not.toHaveBeenCalled();
 });
 it('opts in through the restricted dispatcher while leaving the global dry-run flag true',async()=>{
  await dispatchWhatsAppWorkflows();
  expect(state.rpc.mock.calls).toEqual([['comm_capture_whatsapp_workflows',{p_limit:50}],['comm_dispatch_whatsapp_order_tests',{p_limit:50,p_window:id,p_context:context}]]);
  expect(process.env.COMMUNICATION_DRY_RUN).toBe('true');expect(fetch).not.toHaveBeenCalled();
 });
 it.each([['9000000000','+919000000000',true],['(900) 000-0000','+919000000000',true],['+91 90000 00000','+919000000000',true],['+44 7700 900123','+447700900123',true],['9111111111','+919000000000',false],['','+919000000000',false],[null,'+919000000000',false],['9000000000','+919111111111',false]])('verifies %s against %s through delivery and provider boundaries; permitted=%s',async(phone,canonical,allowed)=>{
  vi.stubEnv('WHATSAPP_ACCESS_TOKEN','fixture-only');vi.stubEnv('COMMUNICATION_ALLOWED_TEST_PHONES',String(canonical)+',+919000000000');let claimed=false;
  state.rows={
   customer_messages:[{id,customer_id:id,order_id:id,title:'Order',body:'Confirmed',metadata:{communication_engine:true,whatsapp_workflow_intent_id:id}}],
   customers:[{id,name:'Fixture',phone,normalized_phone:canonical}],communication_template_versions:[message],
   communication_template_provider_artifacts:[{...artifact,template_version_id:version}],communication_run_recipients:[{id,run_id:id}],
   communication_runs:[{id,dry_run:false,event_context:{event_type:'commerce.order.confirmed',order_id:id},rule_snapshot:{action_config:{}}}],
   orders:[{id,customer_id:id,order_number:'UM-FIXTURE',status:'CONFIRMED',paid_at:new Date().toISOString(),total_paise:750001,discount_paise:0,currency:'INR'}],
   payment_attempts:[{order_id:id,provider:'RAZORPAY',status:'CAPTURED',normalized_state:'CONFIRMED',provider_payment_id:'pay_fixture',provider_order_id:'order_fixture',amount_paise:750001,currency:'INR'}],
   communication_preferences:[{customer_id:id,channel:'WHATSAPP',purpose:'TRANSACTIONAL',allowed:true}],
  };
  state.rpc.mockImplementation(async(name:string)=>{
   if(name==='comm_claim_delivery'){if(claimed)return [];claimed=true;return [{channel:'WHATSAPP',customer_message_id:id,run_recipient_id:id,template_version_id:version,retry_count:0}];}
   if(name==='comm_authorize_whatsapp_order_test')return {...binding(),destination:allowed?canonical:'+919000000000'};
   if(name==='comm_reserve_whatsapp_order_test')return true;
   if(name==='comm_accept_delivery')state.updates.push({status:'ACCEPTED'});
   return null;
  });
  const http=vi.fn(async(_url:unknown,request?:RequestInit)=>{expect(JSON.parse(String(request?.body)).to).toBe(String(canonical).slice(1));expect(state.rpc).toHaveBeenLastCalledWith('comm_reserve_whatsapp_order_test',expect.objectContaining({p_binding:expect.objectContaining({destination:canonical})}));return Response.json({messages:[{id:'fixture-message'}]});});vi.stubGlobal('fetch',http);
  await sendDelivery(id);await sendDelivery(id);
  if(!allowed){expect(http).not.toHaveBeenCalled();expect(state.rpc.mock.calls.some(([name])=>name==='comm_reserve_whatsapp_order_test')).toBe(false);expect(state.updates).toContainEqual(expect.objectContaining({status:'FAILED_PERMANENT',suppression_reason:'INVALID_DESTINATION'}));return;}
  expect(state.updates).toContainEqual({status:'ACCEPTED'});expect(http).toHaveBeenCalledOnce();
  expect(state.rpc.mock.calls.filter(([name])=>name==='comm_reserve_whatsapp_order_test')).toHaveLength(1);
  expect(process.env.COMMUNICATION_DRY_RUN).toBe('true');
 });
 it('passes the bound third parameter to mocked Meta HTTP only after durable reservation',async()=>{
  vi.stubEnv('WHATSAPP_ACCESS_TOKEN','fixture-only');
  const auth=await authorizeStagingWhatsAppOrder(id);state.rpc.mockResolvedValue(true);
  const http=vi.fn(async(_url:unknown,request?:RequestInit)=>{
   expect(state.rpc).toHaveBeenLastCalledWith('comm_reserve_whatsapp_order_test',expect.objectContaining({p_delivery:id,p_window:id}));
   expect(JSON.parse(String(request?.body)).template.components).toEqual([{type:'body',parameters:[{type:'text',text:'Fixture'},{type:'text',text:'UM-FIXTURE'},{type:'text',text:'7500.01'}]}]);
   return Response.json({messages:[{id:'fixture-message'}]});
  });
  expect(await sendProvider(message,artifact,'919000000000',variables,http,null,null,auth)).toBe('fixture-message');
  await expect(sendProvider(message,artifact,'919000000000',variables,http,null,null,auth)).rejects.toThrow('COMMUNICATION_DRY_RUN');
  expect(http).toHaveBeenCalledOnce();expect(fetch).not.toHaveBeenCalled();
 });
 it.each([false,'true',null])('never reaches provider HTTP without an exact durable allowance: %s',async result=>{
  vi.stubEnv('WHATSAPP_ACCESS_TOKEN','fixture-only');
  const auth=await authorizeStagingWhatsAppOrder(id);state.rpc.mockResolvedValue(result);const http=vi.fn();
  await expect(sendProvider(message,artifact,'919000000000',variables,http,null,null,auth)).rejects.toThrow('STAGING_WHATSAPP_ALLOWANCE_UNAVAILABLE');expect(http).not.toHaveBeenCalled();
 });
 it('quarantines provider failures after allowance consumption and never retries the send',async()=>{
  vi.stubEnv('WHATSAPP_ACCESS_TOKEN','fixture-only');
  const auth=await authorizeStagingWhatsAppOrder(id);state.rpc.mockResolvedValue(true);const http=vi.fn(async()=>new Response('',{status:500}));
  await expect(sendProvider(message,artifact,'919000000000',variables,http,null,null,auth)).rejects.toMatchObject({state:'RECONCILIATION_PENDING',code:'STAGING_WHATSAPP_SEND_RECONCILE'});
  await expect(sendProvider(message,artifact,'919000000000',variables,http,null,null,auth)).rejects.toThrow();expect(http).toHaveBeenCalledOnce();
 });
});

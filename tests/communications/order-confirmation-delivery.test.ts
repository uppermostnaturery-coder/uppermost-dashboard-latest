import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';

type Row=Record<string,unknown>;
const state=vi.hoisted(()=>({
 rows:{} as Record<string,Row[]>,channel:'WHATSAPP',updates:[] as Row[],reads:[] as string[],
 send:vi.fn<(...args:unknown[])=>Promise<string>>(async()=> 'fixture-message'),suppression:null as string|null,
}));
vi.mock('../../lib/communications/store',()=>({
 db:{from(table:string){
  state.reads.push(table);
  let rows=[...(state.rows[table]||[])];
  const query={
   select(){return query;},
   eq(key:string,value:unknown){rows=rows.filter(row=>row[key]===value);return query;},
   not(key:string,_operator:string,value:unknown){rows=rows.filter(row=>row[key]!==value);return query;},
   limit(count:number){rows=rows.slice(0,count);return query;},
   update(value:Row){state.updates.push(value);return query;},
   async single(){return {data:rows.length===1?rows[0]:null,error:null};},
   async maybeSingle(){return {data:rows[0]||null,error:null};},
   then(resolve:(value:{data:Row[];error:null})=>unknown){return Promise.resolve({data:rows,error:null}).then(resolve);},
  };return query;
 }},
 rpc:async(name:string)=>name==='comm_claim_delivery'?[{channel:state.channel,customer_message_id:'message',template_version_id:'version',run_recipient_id:'recipient'}]:null,
 assertDb(result:{error:{message:string}|null}){if(result.error)throw new Error(result.error.message);},
}));
vi.mock('../../lib/communications/providers/send',()=>({sendProvider:state.send}));
// Isolate content resolution from operational gates without changing any environment variables.
vi.mock('../../lib/communications/sendSafety',()=>({communicationSendSuppressionReason:()=>state.suppression}));
vi.mock('../../lib/communications/stagingEmailSafety',()=>({stagingEmailSuppressionReason:()=>null}));
vi.mock('../../lib/communications/whatsappWorkflows',()=>({stagingWhatsAppWorkflowsEnabled:()=>false}));
vi.mock('../../lib/communications/preferences',()=>({deliveryPermission:async()=>null,isAllowedTestDestination:()=>true}));
import {sendDelivery} from '../../lib/communications/delivery';

beforeEach(()=>{
 state.channel='WHATSAPP';state.updates=[];state.reads=[];state.send.mockClear();state.suppression=null;
 state.rows={
  customer_messages:[{id:'message',customer_id:'customer',order_id:'order',title:'Order',body:'Confirmed',metadata:{}}],
  customers:[{id:'customer',name:'Customer',email:'fixture@example.test',phone:'919000000000'}],
  communication_template_versions:[{id:'version',channel:'WHATSAPP',category:'TRANSACTIONAL',parameter_schema:{required:['name','order_number','total_formatted'],body_parameters:['name','order_number','total_formatted']}}],
  communication_template_provider_artifacts:[{template_version_id:'version',provider_status:'APPROVED'}],
  communication_run_recipients:[{id:'recipient',run_id:'run'}],
  communication_runs:[{id:'run',dry_run:true,event_context:{event_type:'commerce.order.confirmed',order_id:'order',total_paise:1},rule_snapshot:{action_config:{variables:{total_formatted:'FORGED',total_paise:1}}}}],
  orders:[{id:'order',customer_id:'customer',order_number:'UM-FIXTURE',status:'CONFIRMED',paid_at:'2026-12-01T00:00:00Z',total_paise:750000,discount_paise:0,currency:'INR'}],
  payment_attempts:[{order_id:'order',provider:'RAZORPAY',status:'CAPTURED',normalized_state:'CONFIRMED',provider_payment_id:'pay_fixture',provider_order_id:'order_fixture',amount_paise:750000,currency:'INR'}],
 };
});
afterEach(()=>vi.restoreAllMocks());
const version=()=>state.rows.communication_template_versions[0];
const context=()=>state.rows.communication_runs[0].event_context as Row;
const schema=(required:string[],body_parameters:string[]=required)=>{version().parameter_schema={required,body_parameters};};

describe('owned order confirmation delivery content',()=>{
 it('resolves the owned stored total for the third body parameter instead of stale events or constants',async()=>{
  await sendDelivery('delivery');
  expect(state.send).toHaveBeenCalledOnce();
  expect(state.send.mock.calls[0]?.[3]).toMatchObject({total_paise:750000,total_formatted:'7500',order_number:'UM-FIXTURE',payment_status:'CAPTURED'});
 });
 it('loads an amount declared only in body_parameters',async()=>{
  schema(['name'],['name','order_number','total_formatted']);await sendDelivery('delivery');
  expect(state.send.mock.calls[0]?.[3]).toMatchObject({total_formatted:'7500'});
 });
 it('loads customer-owned amounts for other correlated order events',async()=>{
  context().event_type='commerce.payment.changed';schema(['total_formatted']);await sendDelivery('delivery');
  expect(state.send.mock.calls[0]?.[3]).toMatchObject({total_formatted:'7500'});
 });
 it.each(['foreign-owner','missing-order','unconfirmed','unpaid','missing-payment','failed','unverified','missing-payment-id','missing-provider-order','wrong-amount','wrong-currency','foreign-payment','duplicate-capture','order-binding','missing-event-order','missing-binding','missing-total','invalid-total'])('blocks %s before the provider boundary',async kind=>{
  const order=state.rows.orders[0],payment=state.rows.payment_attempts[0];
  if(kind==='foreign-owner')order.customer_id='foreign';
  if(kind==='missing-order')state.rows.orders=[];
  if(kind==='unconfirmed')order.status='PAYMENT_PENDING';
  if(kind==='unpaid')order.paid_at=null;
  if(kind==='missing-payment')state.rows.payment_attempts=[];
  if(kind==='failed')payment.status='FAILED';
  if(kind==='unverified')payment.normalized_state='VERIFYING';
  if(kind==='missing-payment-id')payment.provider_payment_id=null;
  if(kind==='missing-provider-order')payment.provider_order_id=null;
  if(kind==='wrong-amount')payment.amount_paise=1;
  if(kind==='wrong-currency')payment.currency='USD';
  if(kind==='foreign-payment')payment.order_id='other-order';
  if(kind==='duplicate-capture')state.rows.payment_attempts.push({...payment,provider_payment_id:'pay_duplicate'});
  if(kind==='order-binding')context().order_id='other-order';
  if(kind==='missing-event-order')delete context().order_id;
  if(kind==='missing-binding'){state.rows.customer_messages[0].order_id=null;delete context().order_id;}
  if(kind==='missing-total'){delete order.total_paise;delete payment.amount_paise;}
  if(kind==='invalid-total'){order.total_paise=0.5;payment.amount_paise=0.5;}
  await sendDelivery('delivery');
  expect(state.send).not.toHaveBeenCalled();
  expect(state.updates.at(-1)).toMatchObject({status:'FAILED_PERMANENT'});
 });
 it.each([[[]],[['name']],[['order_number']]])('cannot skip WhatsApp payment validation with required=%j',async required=>{
  schema(required);state.rows.payment_attempts=[];await sendDelivery('delivery');
  expect(state.send).not.toHaveBeenCalled();
  expect(state.updates.at(-1)).toMatchObject({suppression_reason:'CONTENT_VERIFIED_PAYMENT_REQUIRED'});
 });
 it('does not use event money without a customer-owned order',async()=>{
  context().event_type='commerce.payment.changed';delete context().order_id;state.rows.customer_messages[0].order_id=null;
  await sendDelivery('delivery');expect(state.send).not.toHaveBeenCalled();
 });
 it.each(['EMAIL','SMS'])('preserves legacy %s order content without new variables or payment queries',async channel=>{
  state.channel=channel;version().channel=channel;schema(['order_number','total_paise']);state.rows.payment_attempts=[];
  await sendDelivery('delivery');
  expect(state.send).toHaveBeenCalledOnce();
  expect(state.send.mock.calls[0]?.[3]).toMatchObject({order_number:'UM-FIXTURE',total_paise:750000});
  expect(state.send.mock.calls[0]?.[3]).not.toHaveProperty('total_formatted');
  expect(state.reads).not.toContain('payment_attempts');
 });
 it.each(['EMAIL','SMS'])('retains existing explicit payment validation for %s',async channel=>{
  state.channel=channel;schema(['payment_status']);state.rows.payment_attempts=[];
  await sendDelivery('delivery');expect(state.send).not.toHaveBeenCalled();
 });
 it('stops at the dry-run gate before looking up order content',async()=>{
  state.suppression='COMMUNICATION_DRY_RUN';await sendDelivery('delivery');
  expect(state.send).not.toHaveBeenCalled();expect(state.reads).not.toContain('orders');
  expect(state.updates.at(-1)).toMatchObject({status:'DRY_RUN',suppression_reason:'COMMUNICATION_DRY_RUN'});
 });
});

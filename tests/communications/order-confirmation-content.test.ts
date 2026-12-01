import {beforeEach,describe,expect,it,vi} from 'vitest';

type Row=Record<string,unknown>;
const state=vi.hoisted(()=>({orders:[] as Row[],payment_attempts:[] as Row[]}));
vi.mock('../../lib/communications/store',()=>({
 db:{from(table:keyof typeof state){
  let rows=[...state[table]];
  const query={
   select(){return query;},
   eq(key:string,value:unknown){rows=rows.filter(row=>row[key]===value);return query;},
   not(key:string,_operator:string,value:unknown){rows=rows.filter(row=>row[key]!==value);return query;},
   limit(count:number){rows=rows.slice(0,count);return query;},
   async single(){return {data:rows.length===1?rows[0]:null,error:null};},
   then(resolve:(value:{data:Row[];error:null})=>unknown){return Promise.resolve({data:rows,error:null}).then(resolve);},
  };return query;
 }},
 assertDb(result:{error:{message:string}|null}){if(result.error)throw new Error(result.error.message);},
}));
import {loadOrderConfirmationFacts} from '../../lib/communications/orderConfirmation';
import {resolveMessageVariables} from '../../lib/communications/variables';

beforeEach(()=>{
 state.orders=[{id:'order',customer_id:'customer',status:'CONFIRMED',paid_at:'2026-12-01T00:00:00Z',order_number:'TEST-ORDER',total_paise:42000,discount_paise:0,currency:'INR'}];
 state.payment_attempts=[{order_id:'order',status:'CAPTURED',normalized_state:'CONFIRMED',provider:'RAZORPAY',provider_payment_id:'pay_captured',provider_order_id:'order_provider',amount_paise:42000,currency:'INR'}];
});
describe('order confirmation payment content',()=>{
 it('uses the captured settlement despite newer failed attempts and ignores other orders',async()=>{
  state.payment_attempts.push({...state.payment_attempts[0],status:'FAILED',normalized_state:'FAILED_RETRYABLE',provider_payment_id:'pay_failed'}, {...state.payment_attempts[0],order_id:'other-order'});
  const facts=await loadOrderConfirmationFacts('order','customer');
  const variables=resolveMessageVariables({name:'Test'},{title:'Order',body:'Confirmed'},{event_type:'commerce.order.confirmed',...facts},{payment_status:'FAILED'});
  expect(variables).toMatchObject({order_number:'TEST-ORDER',payment_status:'CAPTURED'});
  expect(variables).not.toHaveProperty('provider_payment_id');
 });
 it.each(['missing-order','foreign-owner','unpaid-order','missing-payment','failed-only','unverified','missing-id','wrong-amount','wrong-currency','duplicate-capture'])('fails closed for %s',async kind=>{
  if(kind==='missing-order')state.orders=[];
  if(kind==='foreign-owner')state.orders[0].customer_id='other';
  if(kind==='unpaid-order')state.orders[0].paid_at=null;
  if(kind==='missing-payment')state.payment_attempts=[];
  if(kind==='failed-only')state.payment_attempts[0].status='FAILED';
  if(kind==='unverified')state.payment_attempts[0].normalized_state='VERIFYING';
  if(kind==='missing-id')state.payment_attempts[0].provider_payment_id=null;
  if(kind==='wrong-amount')state.payment_attempts[0].amount_paise=1;
  if(kind==='wrong-currency')state.payment_attempts[0].currency='USD';
  if(kind==='duplicate-capture')state.payment_attempts.push({...state.payment_attempts[0],provider_payment_id:'pay_duplicate'});
  await expect(loadOrderConfirmationFacts('order','customer')).rejects.toThrow();
 });
});

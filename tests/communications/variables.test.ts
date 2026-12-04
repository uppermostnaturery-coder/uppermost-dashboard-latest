import { describe,expect,it } from 'vitest';
import { resolveMessageVariables } from '../../lib/communications/variables';
describe('transactional variable resolution',()=>{
 it('uses authoritative subject facts ahead of campaign constants without exposing contact data',()=>{
  const variables=resolveMessageVariables({name:'Customer',email:'private@example.test'}, {title:'Order confirmed',body:'Payment received'}, {event_type:'commerce.payment.changed',order_id:'order',order_number:'UM-123',total_paise:42000,status:'CAPTURED',at:'2026-10-07T00:00:00Z'}, {order_number:'forged',campaign_name:'Launch'});
  expect(variables).toMatchObject({name:'Customer',order_number:'UM-123',total_paise:42000,payment_status:'CAPTURED',campaign_name:'Launch',message_body:'Payment received'});expect(variables).not.toHaveProperty('email');expect(variables).not.toHaveProperty('status');
 });
 it('does not invent order values for a scheduled campaign',()=>{expect(resolveMessageVariables({name:'Customer'}, {title:'Editorial',body:'Weekly'}, {}, {campaign_name:'Editorial'})).not.toHaveProperty('order_number');});
 it.each([[750000,'7500'],[750001,'7500.01'],[750010,'7500.1'],[0,'0'],[1,'0.01'],[99,'0.99'],[Number.MAX_SAFE_INTEGER,'90071992547409.91']])('converts %s integer paise to exact rupees', (amount,want)=>{
  const variables=resolveMessageVariables({name:'Customer'},{title:'Order',body:'Confirmed'},{total_paise:amount,total_formatted:'forged event'},{total_paise:1,total_formatted:'forged constant'},['total_formatted']);
  expect(variables.total_formatted).toBe(want);
  expect(variables.total_paise).toBe(amount);
 });
 it.each([undefined,null,-1,0.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,'750000'])('rejects missing or invalid requested order amount %s',amount=>{
  expect(()=>resolveMessageVariables({name:'Customer'},{title:'Order',body:'Confirmed'},{total_paise:amount},{total_formatted:'forged'},['total_formatted'])).toThrow('CONTENT_ORDER_TOTAL_INVALID');
 });
 it('never treats a campaign amount as an authoritative order total',()=>{
  expect(()=>resolveMessageVariables({name:'Customer'},{title:'Order',body:'Confirmed'},{},{total_paise:750000,total_formatted:'7500'},['total_formatted'])).toThrow('CONTENT_ORDER_TOTAL_INVALID');
 });
 it('reserves the new key without adding unrequested parameters to legacy channels',()=>{
  const variables=resolveMessageVariables({name:'Customer'},{title:'Order',body:'Confirmed'},{total_paise:750000},{total_formatted:'forged'});
  expect(variables).not.toHaveProperty('total_formatted');
  expect(variables.total_paise).toBe(750000);
 });
});

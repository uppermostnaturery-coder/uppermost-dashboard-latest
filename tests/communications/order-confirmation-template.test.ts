import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {compileEmail} from '../../lib/communications/email';
import {resolveMessageVariables} from '../../lib/communications/variables';

const template=JSON.parse(readFileSync('docs/staging-order-confirmation-email.json','utf8'));
const address='B27, Mayfield Garden, Sector 50, Gurgaon, Haryana, 122018';
describe('staging link-free order confirmation',()=>{
 it('compiles the complete canonical email with captured payment and the approved address',()=>{
  const values=resolveMessageVariables({name:'Compilation test'},{title:'Order',body:'Confirmed'},
   {event_type:'commerce.order.confirmed',order_number:'TEST-ORDER',payment_status:'CAPTURED'}, {company_address:address});
  const result=compileEmail(template.html_content,values);
  expect(result.text).toContain(address);expect(result.text).toContain('Payment status: CAPTURED');
  expect(result.html).toContain('mailto:info@uppermost.store');
  expect(result.html).not.toMatch(/{{|order_url|View your order|\/experience|[?&]t=/);
  expect(template.parameter_schema.required).not.toContain('order_url');
 });
 it.each(['company_address','payment_status','order_number'])('rejects missing %s instead of sending incomplete content',key=>{
  const values:Record<string,unknown>={name:'Test',order_number:'TEST-ORDER',payment_status:'CAPTURED',company_address:address};
  delete values[key];expect(()=>compileEmail(template.html_content,values)).toThrow('UNRESOLVED_TEMPLATE_VARIABLES');
 });
});

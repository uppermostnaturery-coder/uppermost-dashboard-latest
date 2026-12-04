// Event facts remain server-owned. Campaign constants cannot override purchase facts.
export const resolvedVariableKeys=new Set(['name','message_title','message_body','order_id','order_number','total_paise','total_formatted','discount_paise','event_at','payment_status','shipment_status','subscription_status','interval_days','next_charge_at']);
function orderTotalInRupees(totalPaise:unknown):string{
 if(typeof totalPaise!=='number'||!Number.isSafeInteger(totalPaise)||totalPaise<0)throw new Error('CONTENT_ORDER_TOTAL_INVALID');
 // Split integer paise before rendering: division into a fractional Number can lose cents.
 const rupees=Math.floor(totalPaise/100);
 const remainder=totalPaise%100;
 return String(rupees)+(remainder?'.'+String(remainder).padStart(2,'0').replace(/0$/,''):'');
}
export function resolveMessageVariables(customer:{name:string;email?:string},message:{title:string;body:string},facts:Record<string,unknown>,constants:Record<string,unknown>,parameters:readonly string[]=[]){
 const values:Record<string,unknown>=Object.fromEntries(Object.entries(constants).filter(([key])=>!resolvedVariableKeys.has(key)));
 Object.assign(values,{name:customer.name?.trim()||'Uppermost Customer',message_title:message.title,message_body:message.body});
 for(const key of ['order_id','order_number','total_paise','discount_paise','interval_days','next_charge_at'])if(facts[key]!==undefined&&facts[key]!==null)values[key]=facts[key];
 // Opt in through the template schema so existing channel payloads retain their shape.
 if(parameters.includes('total_formatted'))values.total_formatted=orderTotalInRupees(facts.total_paise);
 if(facts.at)values.event_at=facts.at;
 const statusKey={'commerce.payment.changed':'payment_status','commerce.shipment.changed':'shipment_status','commerce.subscription.changed':'subscription_status'}[String(facts.event_type)];
 if(statusKey&&facts.status)values[statusKey]=facts.status;
 if(facts.event_type==='commerce.order.confirmed'&&facts.payment_status==='CAPTURED')values.payment_status=facts.payment_status;
 return values;
}

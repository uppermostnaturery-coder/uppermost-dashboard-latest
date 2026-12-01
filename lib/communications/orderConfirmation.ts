import {db,assertDb} from './store';
import {ProviderError} from './providers/http';

// Persisted CAPTURED + CONFIRMED is written only by verified payment reconciliation.
// Bound reads are per order, never a customer-wide latest-payment lookup.
export async function loadOrderConfirmationFacts(orderId:string,customerId:string):Promise<Record<string,unknown>> {
 const order=await db.from('orders').select('id,customer_id,order_number,status,paid_at,total_paise,discount_paise,currency')
  .eq('id',orderId).eq('customer_id',customerId).single();assertDb(order);
 if(!order.data||order.data.status!=='CONFIRMED'||!order.data.paid_at)throw new ProviderError('FAILED_PERMANENT',0,'CONTENT_CONFIRMED_ORDER_REQUIRED');
 const payments=await db.from('payment_attempts').select('status,amount_paise,currency,provider_order_id,provider_payment_id')
  .eq('order_id',orderId).eq('provider','RAZORPAY').eq('status','CAPTURED').eq('normalized_state','CONFIRMED')
  .not('provider_payment_id','is',null).limit(2);assertDb(payments);
 const payment=payments.data?.[0];
 if(payments.data?.length!==1||!payment?.provider_payment_id||!payment.provider_order_id
  ||payment.amount_paise!==order.data.total_paise||payment.currency!==order.data.currency){
  throw new ProviderError('FAILED_PERMANENT',0,'CONTENT_VERIFIED_PAYMENT_REQUIRED');
 }
 return {order_id:order.data.id,order_number:order.data.order_number,total_paise:order.data.total_paise,
  discount_paise:order.data.discount_paise,payment_status:payment.status};
}

import { db,rpc,assertDb } from './store';
import { deliveryPermission,isAllowedTestDestination } from './preferences';
import { sendProvider,type ProviderMessage } from './providers/send';
import { ProviderError,retryDelay } from './providers/http';
import { resolveMessageVariables } from './variables';
import {loadOrderConfirmationFacts} from './orderConfirmation';
import {stagingEmailConfigured,deliverStagingEmail} from './stagingEmailAutomation';
import {communicationSendSuppressionReason} from './sendSafety';
import {authorizeStagingWhatsAppOrder,verifiedStagingWhatsAppOrderPhone} from './stagingWhatsAppOrder';
import {stagingWhatsAppWorkflowsEnabled} from './whatsappWorkflows';
import { stagingEmailSuppressionReason,authorizeStagingTemplateTest,authorizeStagingOrderConfirmation,type StagingTemplateTestAuthorization,type StagingOrderConfirmationAuthorization } from './stagingEmailSafety';
export async function sendDelivery(id:string){
 const claimed=await rpc<Record<string,unknown>[]>('comm_claim_delivery',{p_id:id});if(!claimed.length)return;
 const delivery=claimed[0];const started=Date.now();let providerAttempted=false;
 const deliveryFetch:typeof fetch=(...args)=>{providerAttempted=true;return fetch(...args);};
 try{
  if(delivery.channel==='EMAIL'&&stagingEmailConfigured()){
   await deliverStagingEmail(delivery,id,deliveryFetch);return;
  }
  if(delivery.channel==='WHATSAPP'&&stagingWhatsAppWorkflowsEnabled()){
   const reason=await rpc<string|null>('comm_whatsapp_delivery_permission',{p_delivery_id:id});
   if(typeof reason==='string'&&reason){assertDb(await db.from('message_deliveries').update({status:'SUPPRESSED',lease_until:null,suppression_reason:reason}).eq('id',id));return;}
  }
  let orderAuthorization:StagingOrderConfirmationAuthorization|null=null;
  // Load trusted bindings before the first dry-run gate, only for the explicitly armed staging lane.
  if(delivery.channel==='EMAIL'&&stagingEmailSuppressionReason()==='STAGING_EMAIL_DRY_RUN'&&process.env.COMMUNICATION_STAGING_ORDER_CONFIRMATION_ENABLED==='true'){
   const message=await db.from('customer_messages').select('customer_id,order_id,metadata').eq('id',delivery.customer_message_id).single();assertDb(message);
   if(message.data?.customer_id&&message.data.metadata?.communication_test!==true){
    const customer=await db.from('customers').select('id,email').eq('id',message.data.customer_id).single();assertDb(customer);
    const version=await db.from('communication_template_versions').select('id,template_id,status,category').eq('id',delivery.template_version_id).single();assertDb(version);
    if(!version.data)throw new Error('TEMPLATE_VERSION_MISSING');
    const template=await db.from('communication_templates').select('logical_key').eq('id',version.data.template_id).single();assertDb(template);
    const recipient=await db.from('communication_run_recipients').select('run_id').eq('id',delivery.run_recipient_id).maybeSingle();assertDb(recipient);
    const run=recipient.data?await db.from('communication_runs').select('event_context').eq('id',recipient.data.run_id).single():{data:null,error:null};assertDb(run);
    const event=run.data?.event_context;
    const order=event?.order_id?await db.from('orders').select('id,customer_id,status,paid_at').eq('id',event.order_id).eq('customer_id',message.data.customer_id).single():{data:null,error:null};assertDb(order);
    orderAuthorization=authorizeStagingOrderConfirmation({channel:delivery.channel,versionId:version.data.id,destination:customer.data?.email,templateKey:template.data?.logical_key,versionStatus:version.data.status,category:version.data.category,customerId:message.data.customer_id,communicationTest:message.data.metadata?.communication_test,eventType:event?.event_type,eventOrderId:event?.order_id,messageOrderId:message.data.order_id,order:order.data});
   }
  }
  const whatsappAuthorization=delivery.channel==='WHATSAPP'?await authorizeStagingWhatsAppOrder(id):null;
  const sendSuppression=communicationSendSuppressionReason({authorization:orderAuthorization,whatsappAuthorization,channel:delivery.channel,versionId:delivery.template_version_id,destination:whatsappAuthorization?.destination||orderAuthorization?.destination});
  if(sendSuppression){assertDb(await db.from('message_deliveries').update({status:'DRY_RUN',lease_until:null,next_attempt_at:null,suppression_reason:sendSuppression,latency_ms:Date.now()-started}).eq('id',id));return;}
  const emailSuppression=delivery.channel==='EMAIL'||delivery.channel==='LEMLIST'?stagingEmailSuppressionReason():null;
  const suppress=async()=>{assertDb(await db.from('message_deliveries').update({status:'DRY_RUN',lease_until:null,suppression_reason:emailSuppression,latency_ms:Date.now()-started}).eq('id',id));};
  if(emailSuppression&&!orderAuthorization&&!(delivery.channel==='EMAIL'&&emailSuppression==='STAGING_EMAIL_DRY_RUN'&&process.env.COMMUNICATION_STAGING_TEST_ENABLED==='true')){await suppress();return;}
  const m=await db.from('customer_messages').select('customer_id,order_id,title,body,metadata').eq('id',delivery.customer_message_id).single();assertDb(m);
  if(!m.data)throw new Error('MESSAGE_MISSING');
  if(m.data.metadata?.communication_test===true){
   const version=await db.from('communication_template_versions').select('*').eq('id',delivery.template_version_id).single();assertDb(version);
   const artifact=await db.from('communication_template_provider_artifacts').select('*').eq('template_version_id',delivery.template_version_id).maybeSingle();assertDb(artifact);
   const destination=String(m.data.metadata.test_destination||'');
   if(delivery.channel==='WHATSAPP'&&version.data.category==='MARKETING'&&!await rpc<boolean>('comm_whatsapp_phone_allowed',{p_phone:destination})){
    assertDb(await db.from('message_deliveries').update({status:'SUPPRESSED',lease_until:null,suppression_reason:'CONSENT_REQUIRED'}).eq('id',id));return;
   }
   let authorization:StagingTemplateTestAuthorization|null=null;
   if(emailSuppression){
    const template=await db.from('communication_templates').select('logical_key').eq('id',version.data.template_id).single();assertDb(template);
    authorization=authorizeStagingTemplateTest({customerId:m.data.customer_id,channel:delivery.channel,versionId:version.data.id,templateKey:template.data?.logical_key,metadata:m.data.metadata});
    if(!authorization||version.data.status!=='ACTIVE'||artifact.data?.sync_mode!=='DIRECT_CONTENT'){await suppress();return;}
   }
   if(!isAllowedTestDestination(String(delivery.channel),destination)){assertDb(await db.from('message_deliveries').update({status:'DRY_RUN',lease_until:null,suppression_reason:'TEST_DESTINATION_NOT_ALLOWLISTED'}).eq('id',id));return;}
   const variables=Object.fromEntries((version.data.parameter_schema.required||[]).map((key:string)=>[key,`TEST_${key}`]));
   const providerId=await sendProvider(version.data,artifact.data,destination,variables,deliveryFetch,authorization);
   await rpc('comm_accept_delivery',{p_id:id,p_provider_id:providerId,p_latency:Date.now()-started});return;
  }
  if(emailSuppression&&!orderAuthorization){await suppress();return;}
  const customer=await db.from('customers').select('id,email,phone,normalized_phone,name').eq('id',m.data.customer_id).single();assertDb(customer);
  if(!customer.data)throw new Error('CUSTOMER_MISSING');
  const version=await db.from('communication_template_versions').select('*').eq('id',delivery.template_version_id).single();assertDb(version);
  const a=await db.from('communication_template_provider_artifacts').select('*').eq('template_version_id',delivery.template_version_id).maybeSingle();assertDb(a);
  const r=await db.from('communication_run_recipients').select('run_id').eq('id',delivery.run_recipient_id).maybeSingle();assertDb(r);
  const run=r.data?await db.from('communication_runs').select('rule_snapshot,dry_run,event_context').eq('id',r.data.run_id).single():{data:null,error:null};assertDb(run);
  const rule=run.data?.rule_snapshot||{};const action=rule.action_config||{};
  const destination=whatsappAuthorization?verifiedStagingWhatsAppOrderPhone(customer.data.phone,customer.data.normalized_phone):delivery.channel==='EMAIL'||delivery.channel==='LEMLIST'?customer.data.email:customer.data.phone;
  if(whatsappAuthorization&&destination!==whatsappAuthorization.destination)throw new ProviderError('FAILED_PERMANENT',0,'INVALID_DESTINATION');
  if(!destination)throw new ProviderError('FAILED_PERMANENT',0,'INVALID_DESTINATION');
  const dry=process.env.COMMUNICATION_DRY_RUN!=='false'||run.data?.dry_run===true;
  if(dry&&!isAllowedTestDestination(String(delivery.channel),destination,orderAuthorization,version.data.id,whatsappAuthorization)){
   assertDb(await db.from('message_deliveries').update({status:'DRY_RUN',lease_until:null,suppression_reason:'RECIPIENT_NOT_ALLOWLISTED',latency_ms:Date.now()-started}).eq('id',id));return;
  }
  const reason=await deliveryPermission({deliveryId:id,customerId:customer.data.id,channel:String(delivery.channel),category:version.data.category,rule,abandoned:action.abandoned_cart===true});
  if(reason){assertDb(await db.from('message_deliveries').update({status:'SUPPRESSED',suppression_reason:reason,lease_until:null}).eq('id',id));return;}
  const facts={...run.data?.event_context};const orderId=m.data.order_id||facts.order_id;
  const required:string[]=version.data.parameter_schema?.required||[];
  const parameters:string[]=[...required,...version.data.parameter_schema?.body_parameters||[]];
  const needsFormattedTotal=parameters.includes('total_formatted');
  if(needsFormattedTotal&&(!orderId||facts.order_id&&orderId!==facts.order_id))throw new ProviderError('FAILED_PERMANENT',0,'CONTENT_ORDER_BINDING_INVALID');
  // A single owned order lookup for content is bounded; audience rules never join orders.
  // WhatsApp order confirmation always requires settlement evidence, regardless of placeholders.
  if(facts.event_type==='commerce.order.confirmed'&&(delivery.channel==='WHATSAPP'||required.includes('payment_status')||needsFormattedTotal)){
   if(!orderId||!facts.order_id||orderId!==facts.order_id)throw new ProviderError('FAILED_PERMANENT',0,'CONTENT_ORDER_BINDING_INVALID');
   Object.assign(facts,await loadOrderConfirmationFacts(String(orderId),customer.data.id));
  }else if(orderId&&(needsFormattedTotal||required.some(k=>['order_number','total_paise','discount_paise'].includes(k)))){
   const order=await db.from('orders').select('id,order_number,total_paise,discount_paise').eq('id',orderId).eq('customer_id',customer.data.id).single();assertDb(order);
   if(!order.data)throw new ProviderError('FAILED_PERMANENT',0,'CONTENT_ORDER_NOT_FOUND');Object.assign(facts,{...order.data,order_id:order.data.id});
  }
  const variables=resolveMessageVariables(customer.data,m.data,facts,action.variables||{},parameters);
  const providerId=await sendProvider(version.data as ProviderMessage,a.data,destination,variables,deliveryFetch,null,orderAuthorization,whatsappAuthorization);
  await rpc('comm_accept_delivery',{p_id:id,p_provider_id:providerId,p_latency:Date.now()-started});
 }catch(error){
  const failure=error instanceof ProviderError?error:new ProviderError(providerAttempted?'RECONCILIATION_PENDING':'FAILED_PERMANENT',0,providerAttempted?'AMBIGUOUS_SEND_OR_PERSISTENCE':'CONTENT_OR_CONFIGURATION_INVALID');
  const attempt=Number(delivery.retry_count||0)+1;const state=attempt>=5&&failure.state==='FAILED_RETRYABLE'?'FAILED_PERMANENT':failure.state;
  assertDb(await db.from('message_deliveries').update({status:state,retry_count:attempt,lease_until:null,next_attempt_at:state==='FAILED_RETRYABLE'?new Date(Date.now()+retryDelay(attempt,failure.retryAfter)).toISOString():null,suppression_reason:failure.code,latency_ms:Date.now()-started}).eq('id',id).eq('status','SENDING'));
 }
}

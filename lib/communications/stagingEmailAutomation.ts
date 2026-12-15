import {createHash,randomBytes} from 'node:crypto';
import {tokenHash,safeEqual} from '../commerce/crypto';
import {compileEmail} from './email';
import {resolveMessageVariables} from './variables';
import {ProviderError} from './providers/http';
import type {ProviderMessage} from './providers/send';

const customerOrigin='https://shining-patterns-900607--uppermost-staging-q827fsqyv.framer.app';
export function stagingEmailContext(){
 if(process.env.COMMUNICATION_STAGING_EMAIL_ENABLED!=='true'||process.env.VERCEL_ENV!=='preview'||process.env.VERCEL_GIT_COMMIT_REF!=='staging'
 ||process.env.NEXT_PUBLIC_SUPABASE_URL!=='https://jwsivyxapfnyaafdcdos.supabase.co'||process.env.COMMUNICATION_BASE_URL!=='https://staging.uppermost.store'
 ||process.env.COMMUNICATION_DRY_RUN!=='true'||process.env.COMMUNICATION_STAGING_CUSTOMER_ORIGIN!==customerOrigin)throw new Error('STAGING_EMAIL_CONFIGURATION_INVALID');
 return {environment:'preview',branch:'staging',project_ref:'jwsivyxapfnyaafdcdos',base_url:'https://staging.uppermost.store',dry_run:true,customer_origin:customerOrigin};
}
export const stagingEmailConfigured=()=>process.env.COMMUNICATION_STAGING_EMAIL_ENABLED!==undefined;
const names=new Set(['UPPERMOST_WELCOME_V1','UPPERMOST_CART_RECOVERY_V1','UPPERMOST_CHECKOUT_RECOVERY_V1','UPPERMOST_ORDER_CONFIRMATION_V1','UPPERMOST_PAYMENT_FAILED_V1','UPPERMOST_SHIPPING_UPDATE_V1','UPPERMOST_DELIVERY_CONFIRMATION_V1','UPPERMOST_PRODUCT_CARE_V1','UPPERMOST_REPLENISHMENT_REMINDER_V1']);
export const isManagedStagingEmailRule=(name:string)=>stagingEmailConfigured()&&names.has(name);
type Version=ProviderMessage&{id:string;parameter_schema?:{required?:string[]}};
type Context={reason?:string;delivery_id:string;destination:string;customer:{id:string;name:string};subject_id:string;workflow:string;order_id:string|null;reference:string;version:Version;rule:{action_config?:{variables?:Record<string,unknown>}};facts:Record<string,unknown>;origin:string;experience_token:string|null;experience_token_hash:string|null;expires_at:string;company_address?:string|null};
export function validateEmailVariables(version:Pick<ProviderMessage,'parameter_schema'|'html_content'|'text_content'>,variables:Record<string,unknown>,origin:string){
 const required=[...new Set([...(Array.isArray(version.parameter_schema?.required)?version.parameter_schema.required as string[]:[]),...Array.from(((version.html_content||'')+(version.text_content||'')).matchAll(/{{\s*(\w+)\s*}}/g),m=>m[1])])];
 for(const key of required){if(variables[key]===undefined||variables[key]===null||String(variables[key]).trim()==='')throw new Error(`REQUIRED_VARIABLE_MISSING:${key}`);}
 for(const [key,value] of Object.entries(variables))if(key.endsWith('_url')){
  try{const url=new URL(String(value));const unsubscribe=key==='unsubscribe_url'&&url.origin==='https://staging.uppermost.store'&&url.pathname==='/api/communications/email/unsubscribe';if((url.origin!==origin&&!unsubscribe)||url.protocol!=='https:'||url.username||url.password)throw new Error();}
  catch{throw new Error(`LINK_ORIGIN_INVALID:${key}`);}
 }
 compileEmail(version.html_content||version.text_content||'',variables);
}
const contentHash=(message:ProviderMessage,destination:string,variables:Record<string,unknown>)=>createHash('sha256').update(JSON.stringify({message,destination,variables})).digest('hex');
const issued=new WeakMap<object,{delivery:string;fingerprint:string;content:string}>();
export type EmailAutomationAuthorization=Readonly<{deliveryId:string}>;
export function isEmailAutomationAuthorization(auth:EmailAutomationAuthorization|null|undefined,message:ProviderMessage,destination:string,variables:Record<string,unknown>){
 const saved=auth&&issued.get(auth);return !!saved&&saved.content===contentHash(message,destination,variables)&&message.channel==='EMAIL';
}
export async function reserveEmailAutomation(auth:EmailAutomationAuthorization,message:ProviderMessage,destination:string,variables:Record<string,unknown>){
 if(!isEmailAutomationAuthorization(auth,message,destination,variables))throw new ProviderError('FAILED_PERMANENT',0,'EMAIL_AUTHORIZATION_INVALID');
 const saved=issued.get(auth)!;const {rpc}=await import('./store');
 const result=await rpc<{reserved?:boolean;reason?:string}>('comm_email_reserve',{p_delivery:saved.delivery,p_context:stagingEmailContext(),p_fingerprint:saved.fingerprint});
 if(!result.reserved)throw new ProviderError(result.reason==='EMAIL_ATTEMPT_ALREADY_RESERVED'?'RECONCILIATION_PENDING':'FAILED_PERMANENT',0,result.reason||'EMAIL_RESERVATION_FAILED');
}
async function issueLink(ctx:Context,purpose:'RECOVERY'|'UNSUBSCRIBE'){
 const pepper=process.env.COMMERCE_TOKEN_PEPPER;if(!pepper)throw new Error('EMAIL_TOKEN_CONFIGURATION_REQUIRED');
 const token=randomBytes(32).toString('base64url');const {db,assertDb}=await import('./store');
 const expires=new Date(Math.min(Date.parse(ctx.expires_at),Date.now()+86400000)).toISOString();
 assertDb(await db.from('communication_email_links').insert({token_hash:tokenHash(token,pepper),customer_id:ctx.customer.id,subject_id:ctx.subject_id,purpose,expires_at:expires}));
 return purpose==='RECOVERY'?`${ctx.origin}/ghee?uppermost_resume=${token}`:`https://staging.uppermost.store/api/communications/email/unsubscribe?token=${token}`;
}
async function variablesFor(ctx:Context){
 const required=ctx.version.parameter_schema?.required||[];
 const constants={...ctx.rule.action_config?.variables};
 if(ctx.company_address)constants.company_address=ctx.company_address;
 for(const key of Object.keys(constants))if(key.endsWith('_url'))delete constants[key];
 const variables=resolveMessageVariables(ctx.customer,{title:'Uppermost',body:''},ctx.facts,constants,required);
 for(const key of ['order_url','tracking_url'])if(required.includes(key)){
  const pepper=process.env.COMMERCE_TOKEN_PEPPER;
  if(!pepper||!ctx.experience_token||!ctx.experience_token_hash||!safeEqual(tokenHash(ctx.experience_token,pepper),ctx.experience_token_hash))throw new Error('EXPERIENCE_LINK_UNAVAILABLE');
  variables[key]=`${ctx.origin}/experience?t=${encodeURIComponent(ctx.experience_token)}`;
 }
 for(const key of ['cart_url','checkout_url','payment_url'])if(required.includes(key))variables[key]=await issueLink(ctx,'RECOVERY');
 if(required.includes('shop_url'))variables.shop_url=`${ctx.origin}/ghee`;
 if(required.includes('care_url')){
  const care=process.env.COMMUNICATION_STAGING_CARE_URL;if(!care)throw new Error('CARE_LINK_UNAVAILABLE');variables.care_url=care;
 }
 // Every MARKETING email carries a real opt-out, even if old schema omitted it.
 if(ctx.version.category==='MARKETING')variables.unsubscribe_url=await issueLink(ctx,'UNSUBSCRIBE');
 // The only cross-origin link is our fixed backend opt-out endpoint.
 validateEmailVariables(ctx.version,variables,ctx.origin);
 return variables;
}
export async function deliverStagingEmail(delivery:{id?:unknown;retry_count?:unknown},deliveryId:string,fetcher:typeof fetch){
 const {db,rpc,assertDb}=await import('./store');
 const finish=async(status:string,reason:string)=>assertDb(await db.from('message_deliveries').update({status,suppression_reason:reason,lease_until:null,next_attempt_at:null}).eq('id',deliveryId).eq('status','SENDING'));
 let attempted=false;
 const network:typeof fetch=(...args)=>{attempted=true;return fetcher(...args);};
 try{
  const inspected=await rpc<{context:Context;fingerprint:string}>('comm_email_inspect',{p_delivery:deliveryId,p_context:stagingEmailContext()});
  const ctx=inspected.context;if(ctx.reason){await finish(['STAGING_EMAIL_DISABLED','CONTROLLED_RECIPIENT_REQUIRED'].includes(ctx.reason)?'DRY_RUN':'SUPPRESSED',ctx.reason);return;}
  const variables=await variablesFor(ctx);
  const message:Version={...ctx.version};
  // Append only a fixed, validated opt-out URL; the provider receives rendered direct content.
  if(message.category==='MARKETING')message.html_content=(message.html_content||'')+'<p><a href="{{unsubscribe_url}}">Unsubscribe</a></p>';
  const auth=Object.freeze({deliveryId});issued.set(auth,{delivery:deliveryId,fingerprint:inspected.fingerprint,content:contentHash(message,ctx.destination,variables)});
  const {sendProvider}=await import('./providers/send');
  const providerId=await sendProvider(message,{sync_mode:'DIRECT_CONTENT'},ctx.destination,variables,network,null,null,null,auth);
  await rpc('comm_accept_delivery',{p_id:deliveryId,p_provider_id:providerId,p_latency:0});
 }catch(error){
  const failure=error instanceof ProviderError?error:new ProviderError(attempted?'RECONCILIATION_PENDING':'FAILED_PERMANENT',0,attempted?'AMBIGUOUS_SEND_OR_PERSISTENCE':error instanceof Error&&/^[A-Z_]+(?::[a-z_]+)?$/.test(error.message)?error.message:'EMAIL_CONTENT_OR_CONFIGURATION_INVALID');
  // Never replay an unknown outcome. A confirmed throttle is the only automatic retry.
  const attempt=Number(delivery.retry_count||0)+1;const status=attempt>=5&&failure.state==='FAILED_RETRYABLE'?'FAILED_PERMANENT':failure.state;
  assertDb(await db.from('message_deliveries').update({status,retry_count:attempt,lease_until:null,
   next_attempt_at:status==='FAILED_RETRYABLE'?new Date(Date.now()+Math.max(60000,failure.retryAfter*1000)).toISOString():null,suppression_reason:failure.code}).eq('id',deliveryId).eq('status','SENDING'));
 }
}
export async function captureStagingEmail(outboxId:string){
 if(process.env.COMMUNICATION_STAGING_EMAIL_ENABLED!=='true')return;
 const {rpc}=await import('./store');await rpc('comm_email_capture',{p_outbox:outboxId,p_context:stagingEmailContext()});
 await rpc('comm_email_dispatch',{p_context:stagingEmailContext()});
}
export async function dispatchStagingEmail(){if(process.env.COMMUNICATION_STAGING_EMAIL_ENABLED!=='true')return;const {rpc}=await import('./store');await rpc('comm_email_dispatch',{p_context:stagingEmailContext()});}

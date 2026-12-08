import {isDeepStrictEqual} from 'node:util';
import {isConfiguredTestPhone,stagingWhatsAppServerContext} from './stagingEmailSafety';
import {ProviderError} from './providers/http';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const bodyKeys=['name','order_number','total_formatted'];
type Row=Record<string,unknown>;
type Config={windowId:string;context:ReturnType<typeof stagingWhatsAppServerContext>};
export type StagingWhatsAppOrderAuthorization=Readonly<{versionId:string;destination:string;expiresAt:number}>;
type Binding={context:Config['context'];window_id:string;delivery_id:string;version_id:string;destination:string;expires_at:string;template:Row;artifact:Row;parameters:string[]};
const issued=new WeakMap<StagingWhatsAppOrderAuthorization,{config:Config;binding:Binding}>();
export function stagingWhatsAppOrderConfig():Config|null {
 if(process.env.COMMUNICATION_STAGING_WHATSAPP_ORDER_ENABLED!=='true')return null;
 const windowId=process.env.COMMUNICATION_STAGING_WHATSAPP_ORDER_WINDOW_ID;
 if(!windowId||!uuid.test(windowId))return null;
 try{return {windowId,context:stagingWhatsAppServerContext()};}catch{return null;}
}
// Keep the existing commerce digits policy pure: customers.ts initializes the database.
// The restricted lane additionally requires a valid, exactly matching saved canonical identity.
export function verifiedStagingWhatsAppOrderPhone(raw:unknown,saved:unknown):string|null{
 if(typeof raw!=='string'||typeof saved!=='string')return null;
 const digits=raw.replace(/\D/g,''),canonical=digits.length===10?'+91'+digits:'+'+digits;
 return /^\+[1-9][0-9]{9,14}$/.test(canonical)&&canonical===saved?canonical:null;
}
export async function authorizeStagingWhatsAppOrder(deliveryId:string):Promise<StagingWhatsAppOrderAuthorization|null>{
 const config=stagingWhatsAppOrderConfig();if(!config||!uuid.test(deliveryId))return null;
 let result:unknown;
 try{const {rpc}=await import('./store');result=await rpc('comm_authorize_whatsapp_order_test',{p_delivery:deliveryId,p_window:config.windowId,p_context:config.context});}
 catch{throw new ProviderError('FAILED_PERMANENT',0,'STAGING_WHATSAPP_AUTHORIZATION_UNAVAILABLE');}
 if(!result||typeof result!=='object')return null;
 const b=result as Binding,expiry=Date.parse(b.expires_at);
 if(b.window_id!==config.windowId||b.delivery_id!==deliveryId||!uuid.test(b.version_id||'')
  ||!isDeepStrictEqual(b.context,config.context)||typeof b.destination!=='string'||!/^\+[1-9][0-9]{9,14}$/.test(b.destination)||!isConfiguredTestPhone(b.destination)
  ||!Number.isFinite(expiry)||expiry<=Date.now()||expiry>Date.now()+30*60000
  ||b.template?.id!==b.version_id||b.template?.channel!=='WHATSAPP'||b.template?.category!=='TRANSACTIONAL'
  ||!isDeepStrictEqual((b.template.parameter_schema as Row)?.body_parameters,bodyKeys)
  ||b.artifact?.provider!=='META_WHATSAPP'||b.artifact?.sync_mode!=='PROVIDER_TEMPLATE'||b.artifact?.provider_status!=='APPROVED'
  ||b.artifact?.provider_template_id!=='1449102433837178'||b.artifact?.provider_template_name!=='uppermost_order_confirmation_v1'||b.artifact?.provider_language!=='en'
  ||!Array.isArray(b.parameters)||b.parameters.length!==3||b.parameters.some(v=>typeof v!=='string'))return null;
 const auth=Object.freeze({versionId:b.version_id,destination:b.destination,expiresAt:expiry});
 issued.set(auth,{config,binding:structuredClone(b)});return auth;
}
export function isAuthorizedStagingWhatsAppOrder(auth:StagingWhatsAppOrderAuthorization|null|undefined,channel:unknown,versionId:unknown,destination:unknown):boolean{
 const record=auth&&issued.get(auth),config=stagingWhatsAppOrderConfig();
 return !!record&&!!config&&channel==='WHATSAPP'&&auth!.versionId===versionId&&Date.now()<auth!.expiresAt
  &&typeof destination==='string'&&auth!.destination.replace(/\D/g,'')===destination.replace(/\D/g,'')&&isConfiguredTestPhone(destination)
  &&isDeepStrictEqual(record.config,config);
}
export async function reserveStagingWhatsAppOrder(auth:StagingWhatsAppOrderAuthorization|null|undefined,message:Row,artifact:Row|null,destination:string,variables:Row):Promise<void>{
 if(!isAuthorizedStagingWhatsAppOrder(auth,message.channel,message.id,destination))throw new ProviderError('FAILED_PERMANENT',0,'STAGING_WHATSAPP_AUTHORIZATION_INVALID');
 const {config,binding}=issued.get(auth!)!;
 const template={id:message.id,channel:message.channel,category:message.category,structured_content:message.structured_content,parameter_schema:message.parameter_schema};
 const provider=artifact&&Object.fromEntries(['provider','sync_mode','provider_status','provider_template_id','provider_template_name','provider_language'].map(k=>[k,artifact[k]]));
 if(!isDeepStrictEqual(template,binding.template)||!isDeepStrictEqual(provider,binding.artifact)
  ||!isDeepStrictEqual(bodyKeys.map(k=>String(variables[k])),binding.parameters))throw new ProviderError('FAILED_PERMANENT',0,'STAGING_WHATSAPP_CONTENT_CHANGED');
 // Irreversible before awaiting: concurrent calls and ambiguous RPC responses cannot reuse this capability.
 issued.delete(auth!);
 let reserved:unknown;
 try{const {rpc}=await import('./store');reserved=await rpc('comm_reserve_whatsapp_order_test',{p_delivery:binding.delivery_id,p_window:config.windowId,p_context:config.context,p_binding:binding});}
 catch{throw new ProviderError('RECONCILIATION_PENDING',0,'STAGING_WHATSAPP_RESERVATION_AMBIGUOUS');}
 if(reserved!==true||Date.now()>=auth!.expiresAt||!isDeepStrictEqual(stagingWhatsAppOrderConfig(),config)||!isConfiguredTestPhone(destination))throw new ProviderError('FAILED_PERMANENT',0,'STAGING_WHATSAPP_ALLOWANCE_UNAVAILABLE');
}

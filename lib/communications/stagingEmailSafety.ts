// Staging targets fail closed unless every deployment binding matches.
export function stagingEmailSuppressionReason(): string | null {
  const branch = process.env.VERCEL_GIT_COMMIT_REF;
  const database = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '');
  const base = process.env.COMMUNICATION_BASE_URL?.replace(/\/$/, '');
  const stagingDatabase = 'https://jwsivyxapfnyaafdcdos.supabase.co';
  const stagingBase = 'https://staging.uppermost.store';
  const staging = branch === 'staging' || database === stagingDatabase || base === stagingBase;
  if (!staging) return null;

  if (process.env.VERCEL_ENV !== 'preview' || branch !== 'staging'
      || database !== stagingDatabase || base !== stagingBase
      || process.env.COMMUNICATION_DRY_RUN !== 'true') {
    return 'STAGING_EMAIL_CONFIGURATION_INVALID';
  }
  return 'STAGING_EMAIL_DRY_RUN';
}

const testAuthorization = Symbol('staging-template-test');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export type StagingTemplateTestAuthorization = Readonly<{[testAuthorization]:true;versionId:string;destination:string;window:string}>;
const email=(v:unknown)=>typeof v==='string'?v.trim().toLowerCase():'';
export function isConfiguredTestPhone(destination:unknown):boolean {
 if(typeof destination!=='string')return false;
 const phone=destination.replace(/\D/g,'');
 return /^[1-9][0-9]{9,14}$/.test(phone)&&(process.env.COMMUNICATION_ALLOWED_TEST_PHONES||'').split(',').map(v=>v.replace(/\D/g,'')).includes(phone);
}
// Shared with the dormant E2E adapter; pure configuration checks must not initialize a DB client.
export function stagingWhatsAppServerContext(){
 if(stagingEmailSuppressionReason()!=='STAGING_EMAIL_DRY_RUN')throw new Error('E2E_CONTEXT_INVALID');
 const build=process.env.VERCEL_GIT_COMMIT_SHA,reviewed=process.env.COMMUNICATION_E2E_REVIEWED_BUILD_SHA;
 const app=process.env.WHATSAPP_APP_ID,waba=process.env.WHATSAPP_BUSINESS_ACCOUNT_ID,sender=process.env.WHATSAPP_PHONE_NUMBER_ID;
 if(!build||!/^[0-9a-f]{40}$/.test(build)||reviewed!==build||![app,waba,sender].every(v=>typeof v==='string'&&/^[0-9]+$/.test(v)))throw new Error('E2E_CONTEXT_INVALID');
 return {project_ref:'jwsivyxapfnyaafdcdos',base_url:'https://staging.uppermost.store',environment:'preview',branch:'staging',dry_run:true,
  build_sha:build,reviewed_build_sha:reviewed,app_id:app,waba_id:waba,sender_id:sender};
}
export function stagingTemplateTestWindow(versionId:unknown,destination:unknown):string|null {
  if(stagingEmailSuppressionReason()!=='STAGING_EMAIL_DRY_RUN'||process.env.COMMUNICATION_STAGING_TEST_ENABLED!=='true')return null;
  const approved=email(process.env.COMMUNICATION_STAGING_TEST_EMAIL),recipient=email(destination);
  if(!/^[^\s,@]+@[^\s,@]+\.[^\s,@]+$/.test(approved)||recipient!==approved)return null;
  if(!(process.env.COMMUNICATION_ALLOWED_TEST_EMAILS||'').split(',').map(email).includes(approved))return null;
  if(typeof versionId!=='string'||!uuid.test(versionId)||versionId!==process.env.COMMUNICATION_STAGING_TEST_VERSION_ID)return null;
  const window=process.env.COMMUNICATION_STAGING_TEST_EXPIRES_AT||'',remaining=Date.parse(window)-Date.now();
  return Number.isFinite(remaining)&&remaining>0&&remaining<=30*60000?window:null;
}
export function authorizeStagingTemplateTest(input:{customerId:unknown;channel:unknown;versionId:unknown;templateKey:unknown;metadata:Record<string,unknown>}):StagingTemplateTestAuthorization|null {
  const m=input.metadata;
  if(input.customerId!==null||input.channel!=='EMAIL'||input.templateKey!=='EMAIL_QSTASH_INTEGRATION_TEST'||m.communication_test!==true)return null;
  if(typeof m.test_actor_id!=='string'||!uuid.test(m.test_actor_id)||typeof m.test_request_key!=='string'||!uuid.test(m.test_request_key))return null;
  const window=stagingTemplateTestWindow(input.versionId,m.test_destination);
  if(!window||m.staging_test_window!==window)return null;
  return Object.freeze({[testAuthorization]:true as const,versionId:input.versionId as string,destination:email(m.test_destination),window});
}
export function isAuthorizedStagingTemplateTest(authorization:StagingTemplateTestAuthorization|null|undefined,versionId:unknown,destination:unknown):boolean {
  return !!authorization&&authorization[testAuthorization]===true&&authorization.versionId===versionId&&authorization.destination===email(destination)
    &&stagingTemplateTestWindow(versionId,destination)===authorization.window;
}

const orderAuthorizations=new WeakSet<object>();
export type StagingOrderConfirmationAuthorization=Readonly<{versionId:string;destination:string;window:string}>;
function orderConfirmationWindow(versionId:unknown,destination:unknown):string|null {
  if(stagingEmailSuppressionReason()!=='STAGING_EMAIL_DRY_RUN'||process.env.COMMUNICATION_STAGING_ORDER_CONFIRMATION_ENABLED!=='true')return null;
  const approved=email(process.env.COMMUNICATION_STAGING_ORDER_CONFIRMATION_EMAIL);
  if(!/^[^\s,@]+@[^\s,@]+\.[^\s,@]+$/.test(approved)||email(destination)!==approved)return null;
  if(!(process.env.COMMUNICATION_ALLOWED_TEST_EMAILS||'').split(',').map(email).includes(approved))return null;
  if(typeof versionId!=='string'||!uuid.test(versionId)||versionId!==process.env.COMMUNICATION_STAGING_ORDER_CONFIRMATION_VERSION_ID)return null;
  const window=process.env.COMMUNICATION_STAGING_ORDER_CONFIRMATION_EXPIRES_AT||'',remaining=Date.parse(window)-Date.now();
  return Number.isFinite(remaining)&&remaining>0&&remaining<=30*60000?window:null;
}
// Inputs are server-loaded message, version, run and owned order facts, never request metadata.
export function authorizeStagingOrderConfirmation(input:{channel:unknown;versionId:unknown;destination:unknown;templateKey:unknown;versionStatus:unknown;category:unknown;customerId:unknown;communicationTest:unknown;eventType:unknown;eventOrderId:unknown;messageOrderId:unknown;order:{id:unknown;customer_id:unknown;status:unknown;paid_at:unknown}|null}):StagingOrderConfirmationAuthorization|null {
  const o=input.order;
  if(input.channel!=='EMAIL'||input.templateKey!=='UPPERMOST_ORDER_CONFIRMATION_V1'||input.versionStatus!=='ACTIVE'||input.category!=='TRANSACTIONAL'
    ||!input.customerId||input.communicationTest===true||input.eventType!=='commerce.order.confirmed'||!o||o.status!=='CONFIRMED'||!o.paid_at
    ||o.customer_id!==input.customerId||o.id!==input.eventOrderId||(input.messageOrderId!=null&&o.id!==input.messageOrderId))return null;
  const window=orderConfirmationWindow(input.versionId,input.destination);if(!window)return null;
  const authorization=Object.freeze({versionId:input.versionId as string,destination:email(input.destination),window});
  orderAuthorizations.add(authorization);return authorization;
}
export function isAuthorizedStagingOrderConfirmation(authorization:StagingOrderConfirmationAuthorization|null|undefined,channel:unknown,versionId:unknown,destination:unknown):boolean {
  return !!authorization&&orderAuthorizations.has(authorization)&&channel==='EMAIL'&&authorization.versionId===versionId&&authorization.destination===email(destination)
    &&orderConfirmationWindow(versionId,destination)===authorization.window;
}

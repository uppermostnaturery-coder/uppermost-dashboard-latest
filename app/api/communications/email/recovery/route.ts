import {rpc} from '@/lib/communications/store';
import {recoveryRequestContext,emailCapabilityHash,emailRecoveryError} from '@/lib/communications/emailRecovery';
import {commerceCorsHeaders,commerceJson,errorResponse,enforceRateLimit} from '@/lib/commerce/http';
export const dynamic='force-dynamic';
export async function OPTIONS(request:Request){return new Response(null,{status:204,headers:commerceCorsHeaders(request.headers.get('origin'),'GET, OPTIONS')});}
export async function GET(request:Request){const origin=request.headers.get('origin');try{
 const ctx=recoveryRequestContext(request);enforceRateLimit(request,'email-recovery',20);
 const result=await rpc<Record<string,unknown>>('comm_email_recover',{p_hash:emailCapabilityHash(new URL(request.url).searchParams.get('token')||''),p_context:ctx});
 return commerceJson(result,200,origin,'GET, OPTIONS');
}catch(error){return errorResponse(emailRecoveryError(error),origin);}}

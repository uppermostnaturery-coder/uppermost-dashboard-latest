import {z} from 'zod';
import {cartLinesSchema} from '@/lib/commerce/schemas';
import {rpc} from '@/lib/communications/store';
import {recoveryRequestContext,emailCapabilityHash,emailRecoveryError} from '@/lib/communications/emailRecovery';
import {commerceCorsHeaders,commerceJson,errorResponse,readJsonBody,enforceRateLimit} from '@/lib/commerce/http';
const input=z.object({items:cartLinesSchema}).strict();
export async function OPTIONS(request:Request){return new Response(null,{status:204,headers:commerceCorsHeaders(request.headers.get('origin'))});}
export async function POST(request:Request){const origin=request.headers.get('origin');try{
 const ctx=recoveryRequestContext(request);enforceRateLimit(request,'email-cart',10);
 const value=input.parse(await readJsonBody(request));
 const result=await rpc<Record<string,unknown>>('comm_email_cart',{p_hash:emailCapabilityHash(request.headers.get('authorization')?.replace(/^Bearer /,'')||''),p_lines:value.items,p_context:ctx});
 return commerceJson(result,202,origin);
}catch(error){return errorResponse(emailRecoveryError(error),origin);}}

import {rpc} from '@/lib/communications/store';
import {emailCapabilityHash} from '@/lib/communications/emailRecovery';
import {stagingEmailContext} from '@/lib/communications/stagingEmailAutomation';
import {enforceRateLimit} from '@/lib/commerce/http';
export const dynamic='force-dynamic';
// GET displays confirmation only: mail scanners must never change consent.
export async function GET(request:Request){try{
 stagingEmailContext();enforceRateLimit(request,'email-unsubscribe-form',20);
 emailCapabilityHash(new URL(request.url).searchParams.get('token')||'');
 return new Response('<!doctype html><title>Uppermost email preferences</title><form method="POST"><p>Stop Uppermost marketing emails?</p><button type="submit">Unsubscribe</button></form>',{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'"}});
}catch{return new Response('This preference link is invalid.',{status:400});}}
export async function POST(request:Request){try{
 stagingEmailContext();enforceRateLimit(request,'email-unsubscribe',20);
 if(request.headers.get('origin')!=='https://staging.uppermost.store')return new Response('Origin is not allowed.',{status:403});
 const ok=await rpc<boolean>('comm_email_unsubscribe',{p_hash:emailCapabilityHash(new URL(request.url).searchParams.get('token')||'')});
 return new Response(ok?'You have unsubscribed from Uppermost marketing emails.':'This preference link is invalid.',{status:ok?200:400,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
}catch{return new Response('Could not update preferences. Please try again.',{status:503});}}

/** EXTERNAL FRAMER INTEGRATION — repository file alone does not publish it.
 * Import into the existing cart/drawer component and call install with that
 * component's real line setter and drawer opener. No new cart page is created.
 */
export type EmailCartLine={line_id:string;sku:string;qty:number;purchase_mode:'BUY_ONCE'|'SUBSCRIPTION';interval_days?:15|30|60};
const api='https://staging.uppermost.store';
const approvedOrigin='https://shining-patterns-900607--uppermost-staging-q827fsqyv.framer.app';
let cartSession:string|null=null;
export function rememberStagingSignup(response:{integrations?:{welcomeEmail?:{cart_session_token?:string}}}){
 if(location.origin!==approvedOrigin)return;
 // Capability stays in memory; never analytics/localStorage/email/phone identity.
 cartSession=response.integrations?.welcomeEmail?.cart_session_token||null;
}
export async function recordStagingEmailCart(items:EmailCartLine[]){
 if(location.origin!==approvedOrigin||!cartSession)return;
 const result=await fetch(api+'/api/communications/email/cart',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+cartSession},body:JSON.stringify({items})});
 if(!result.ok)throw new Error('Cart recovery is unavailable. Your checkout can continue.');
}
export async function installStagingEmailRecovery(adapter:{replaceLines:(lines:EmailCartLine[])=>void;openDrawer:()=>void;showMessage:(message:string)=>void}){
 if(location.origin!==approvedOrigin)return {revalidate:async()=>{}};
 const page=new URL(location.href),token=page.searchParams.get('uppermost_resume');
 if(!token)return {revalidate:async()=>{}};
 // Scrub before analytics can collect the URL. Also configure the page's tracker
 // to omit query strings, per the existing analytics contract.
 page.searchParams.delete('uppermost_resume');history.replaceState(null,'',page.pathname+page.search+page.hash);
 const resolve=async()=>{
  const result=await fetch(api+'/api/communications/email/recovery?token='+encodeURIComponent(token),{headers:{Accept:'application/json'},cache:'no-store'});
  if(!result.ok)throw new Error('This order can no longer be resumed. Please start a fresh order.');
  const body=await result.json();if(body.requires_fresh_quote!==true||!Array.isArray(body.items))throw new Error('Invalid recovery response.');
  return body.items.map((line:EmailCartLine&{interval_days?:15|30|60|null})=>({line_id:line.line_id,sku:line.sku,qty:line.qty,purchase_mode:line.purchase_mode,...(line.purchase_mode==='SUBSCRIPTION'?{interval_days:line.interval_days!}:{})}));
 };
 try{adapter.replaceLines(await resolve());adapter.openDrawer();adapter.showMessage('Review current pricing and delivery details before continuing.');}
 catch(error){adapter.showMessage((error as Error).message);throw error;}
 // Call immediately before the existing quote/prepare sequence and again before
 // launching Razorpay. The existing server quote/prepare/verify remain authority.
 // A pending/captured old checkout rejects recovery; never retry its payment.
 return {revalidate:async()=>{await resolve();}};
}

import {describe,it,expect,vi,beforeEach,afterEach} from 'vitest';
const state=vi.hoisted(()=>({rpc:vi.fn()}));
vi.mock('../../lib/communications/store',()=>({rpc:state.rpc}));
import {GET as recover} from '../../app/api/communications/email/recovery/route';
import {POST as cart} from '../../app/api/communications/email/cart/route';
const origin='https://shining-patterns-900607--uppermost-staging-q827fsqyv.framer.app';
beforeEach(()=>{state.rpc.mockReset();for(const [k,v] of Object.entries({VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',NEXT_PUBLIC_SUPABASE_URL:'https://jwsivyxapfnyaafdcdos.supabase.co',COMMUNICATION_BASE_URL:'https://staging.uppermost.store',COMMUNICATION_DRY_RUN:'true',COMMUNICATION_STAGING_EMAIL_ENABLED:'true',COMMUNICATION_STAGING_CUSTOMER_ORIGIN:origin,COMMERCE_ALLOWED_ORIGINS:origin,COMMERCE_TOKEN_PEPPER:'unit-test-pepper'}))vi.stubEnv(k,v);});
afterEach(()=>vi.unstubAllEnvs());
describe('public recovery capability contract',()=>{
 it('rejects a missing/short token without a database call',async()=>{expect((await recover(new Request('https://staging.uppermost.store/api/communications/email/recovery?token=bad',{headers:{origin}}))).status).toBe(400);expect(state.rpc).not.toHaveBeenCalled();});
 it('returns safe choices from a hashed capability, never an email or old quote',async()=>{state.rpc.mockResolvedValue({items:[{sku:'GIR-1000',qty:1,purchase_mode:'BUY_ONCE',line_id:'one'}],requires_fresh_quote:true});const r=await recover(new Request('https://staging.uppermost.store/api/communications/email/recovery?token='+'a'.repeat(43),{headers:{origin}}));expect(r.status).toBe(200);expect(state.rpc.mock.calls[0][1].p_hash).not.toContain('a'.repeat(43));expect(await r.json()).toMatchObject({requires_fresh_quote:true});});
 it('fails closed when a cart was purchased or capability expired',async()=>{state.rpc.mockRejectedValue(new Error('RECOVERY_PURCHASE_SUPPRESSED'));const r=await recover(new Request('https://staging.uppermost.store/api/communications/email/recovery?token='+'a'.repeat(43),{headers:{origin}}));expect(r.status).toBe(409);expect(await r.json()).toMatchObject({error:{code:'RECOVERY_PURCHASE_SUPPRESSED'}});});
 it('rejects caller-supplied email/customer/status/prices on cart capture',async()=>{const r=await cart(new Request('https://staging.uppermost.store/api/communications/email/cart',{method:'POST',headers:{origin,'content-type':'application/json',Authorization:'Bearer '+'a'.repeat(43)},body:JSON.stringify({email:'forged@example.test',items:[]})}));expect(r.status).toBe(400);expect(state.rpc).not.toHaveBeenCalled();});
});

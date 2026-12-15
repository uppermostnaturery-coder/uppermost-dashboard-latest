import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {stagingEmailContext,validateEmailVariables} from '../../lib/communications/stagingEmailAutomation';
const origin='https://shining-patterns-900607--uppermost-staging-q827fsqyv.framer.app';
beforeEach(()=>{for(const [k,v] of Object.entries({VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',NEXT_PUBLIC_SUPABASE_URL:'https://jwsivyxapfnyaafdcdos.supabase.co',COMMUNICATION_BASE_URL:'https://staging.uppermost.store',COMMUNICATION_DRY_RUN:'true',COMMUNICATION_STAGING_EMAIL_ENABLED:'true',COMMUNICATION_STAGING_CUSTOMER_ORIGIN:origin}))vi.stubEnv(k,v);});
afterEach(()=>vi.unstubAllEnvs());
describe('permanent staging EMAIL boundary',()=>{
 it('binds the approved context without a destination allowlist or expiry',()=>{expect(stagingEmailContext()).toMatchObject({environment:'preview',branch:'staging',project_ref:'jwsivyxapfnyaafdcdos',customer_origin:origin});});
 it.each(['VERCEL_ENV','VERCEL_GIT_COMMIT_REF','NEXT_PUBLIC_SUPABASE_URL','COMMUNICATION_BASE_URL','COMMUNICATION_DRY_RUN','COMMUNICATION_STAGING_EMAIL_ENABLED','COMMUNICATION_STAGING_CUSTOMER_ORIGIN'])('rejects invalid %s',key=>{vi.stubEnv(key,'wrong');expect(()=>stagingEmailContext()).toThrow('STAGING_EMAIL_CONFIGURATION_INVALID');});
 it('validates all required parameters, including unused declarations',()=>{expect(()=>validateEmailVariables({parameter_schema:{required:['payment_url']}},{name:'A'},origin)).toThrow('REQUIRED_VARIABLE_MISSING:payment_url');});
 it.each(['http','http://example.test','https://evil.test/checkout','https://user:pass@evil.test','javascript:alert(1)'])('rejects untrusted link %s',value=>{expect(()=>validateEmailVariables({parameter_schema:{required:['payment_url']}},{payment_url:value},origin)).toThrow('LINK_ORIGIN_INVALID:payment_url');});
 it('accepts a server-bound HTTPS customer link',()=>{expect(()=>validateEmailVariables({parameter_schema:{required:['tracking_url']}},{tracking_url:origin+'/experience?t=controlled-token'},origin)).not.toThrow();});
});

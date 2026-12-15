import {z} from 'zod';
import {tokenHash} from '../commerce/crypto';
import {CommerceError} from '../commerce/http';
import {stagingEmailContext} from './stagingEmailAutomation';
export const emailCapability=z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export function recoveryRequestContext(request:Request){
 const ctx=stagingEmailContext();
 if(request.headers.get('origin')!==ctx.customer_origin)throw new CommerceError('ORIGIN_NOT_ALLOWED','Origin is not allowed.',403);
 return ctx;
}
export function emailCapabilityHash(value:string){
 const token=emailCapability.parse(value);const pepper=process.env.COMMERCE_TOKEN_PEPPER;
 if(!pepper)throw new Error('EMAIL_TOKEN_CONFIGURATION_REQUIRED');return tokenHash(token,pepper);
}
export function emailRecoveryError(error:unknown){
 if(error instanceof Error&&/^(RECOVERY_[A-Z_]+|CART_SESSION_[A-Z_]+|CONSENT_REQUIRED|INVALID_CART_LINES)$/.test(error.message))return new CommerceError(error.message,'This link or cart is no longer eligible. Start a fresh order.',409);
 return error;
}

import {stagingEmailSuppressionReason,isAuthorizedStagingOrderConfirmation,type StagingOrderConfirmationAuthorization} from './stagingEmailSafety';
import {isAuthorizedStagingWhatsAppOrder,type StagingWhatsAppOrderAuthorization} from './stagingWhatsAppOrder';
export type StagingSendContext={authorization?:StagingOrderConfirmationAuthorization|null;whatsappAuthorization?:StagingWhatsAppOrderAuthorization|null;channel:unknown;versionId:unknown;destination:unknown};

export function isCommunicationDryRun():boolean {
 return process.env.COMMUNICATION_DRY_RUN?.trim().toLowerCase()==='true';
}

// Only a verified, still-valid order-confirmation permission may override staging dry-run.
export function communicationSendSuppressionReason(context?:StagingSendContext):string|null {
 if(context&&isAuthorizedStagingOrderConfirmation(context.authorization,context.channel,context.versionId,context.destination))return null;
 if(context&&isAuthorizedStagingWhatsAppOrder(context.whatsappAuthorization,context.channel,context.versionId,context.destination))return null;
 if(isCommunicationDryRun())return 'COMMUNICATION_DRY_RUN';
 return stagingEmailSuppressionReason();
}

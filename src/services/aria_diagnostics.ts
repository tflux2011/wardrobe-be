import { ApiError } from '../utils/errors';
export type Diagnostic={code:string;title:string;message:string;nextStep:string;retryable:boolean;saved:false};
const catalog:Record<string,Omit<Diagnostic,'code'|'saved'>>={
 PROVIDER_UNAVAILABLE:{title:'Provider unavailable',message:'The model service did not complete the request.',nextStep:'Retry this run when the provider is available.',retryable:true},
 PROVIDER_TIMEOUT:{title:'Provider took too long',message:'The model request reached its time limit.',nextStep:'Retry this run. If it repeats, contact the application owner.',retryable:true},
 PROVIDER_AUTH:{title:'Provider access needs attention',message:'The configured model credentials or access were rejected.',nextStep:'Ask the application owner to check provider configuration.',retryable:false},
 PROVIDER_RATE_LIMIT:{title:'Provider is busy',message:'The provider temporarily limited requests.',nextStep:'Wait briefly before retrying this run.',retryable:true},
 INVALID_PROPOSAL:{title:'Proposal failed validation',message:'The returned proposal did not match the permitted format or selected resources.',nextStep:'Retry for a new proposal. Approval remains unavailable until validation passes.',retryable:true},
 INPUTS_CHANGED:{title:'Selected resources changed',message:'Some selected garments are no longer available in your account.',nextStep:'Start a new run using your current wardrobe.',retryable:false},
 USAGE_LIMIT:{title:'Allowance reached',message:'Your styling allowance is currently used up.',nextStep:'Wait for the allowance to reset before generating another proposal.',retryable:false},
 PLATFORM_CAPACITY:{title:'Application capacity reached',message:'The application has reached its current provider budget.',nextStep:'Try again after capacity resets, or contact the application owner.',retryable:false},
 CHECKPOINT_FAILED:{title:'Result could not be recorded',message:'The workflow could not confirm its durable proposal checkpoint.',nextStep:'Refresh the run to check its latest state before retrying.',retryable:true},
 WORKSPACE_PAUSED:{title:'Workspace paused',message:'Your workspace policy blocks new inference.',nextStep:'Resume the workspace in Policies before retrying.',retryable:false},
 CLOUD_DISABLED:{title:'Cloud inference disabled',message:'Your workspace policy prohibits new cloud inference.',nextStep:'Enable cloud inference in Policies if you want to use the provider.',retryable:false},
 LOW_CONFIDENCE:{title:'Proposal needs a fresh selection',message:'The proposal is below the required confidence threshold.',nextStep:'Start a new selection. This proposal cannot be approved.',retryable:false},
};
export class AriaFailure extends Error{constructor(public readonly code:string){super(code);}}
export function diagnostic(code:string):Diagnostic{return {code,...(catalog[code]||catalog.CHECKPOINT_FAILED),saved:false};}
export function failureDiagnostic(error:unknown,stage:'inputs'|'provider'|'validation'|'checkpoint'):Diagnostic{
 if(error instanceof AriaFailure)return diagnostic(error.code);
 if(error instanceof ApiError){
  if(error.statusCode===429)return diagnostic('USAGE_LIMIT');
  if(error.statusCode===503)return diagnostic('PLATFORM_CAPACITY');
 }
 if(stage==='validation')return diagnostic('INVALID_PROPOSAL');
 if(stage==='inputs')return diagnostic('INPUTS_CHANGED');
 if(stage==='provider')return diagnostic(error instanceof Error&&['TimeoutError','AbortError'].includes(error.name)?'PROVIDER_TIMEOUT':'PROVIDER_UNAVAILABLE');
 return diagnostic('CHECKPOINT_FAILED');
}
export function runDiagnostic(row:{status:string},events:any[]):Diagnostic|null{
 if(!['deferred','needs_investigation'].includes(row.status))return null;
 const last=events.at(-1);
 if(last?.code)return diagnostic(last.code);
 if(row.status==='needs_investigation')return diagnostic('LOW_CONFIDENCE');
 if(last?.kind==='policy_deferred')return diagnostic(last.detail.includes('paused')?'WORKSPACE_PAUSED':'CLOUD_DISABLED');
 // Legacy records remain visibly unclassified rather than inventing a cause.
 return {code:'LEGACY_UNCLASSIFIED',title:'Earlier run needs review',message:last?.detail||'This run did not complete.',nextStep:'Review its history and retry if appropriate.',retryable:true,saved:false};
}

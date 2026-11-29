import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AriaFailure,failureDiagnostic,runDiagnostic} from '../src/services/aria_diagnostics';
import {ApiError} from '../src/utils/errors';
test('diagnostics distinguish provider, format, resources, quota and checkpoint failures without echoing exceptions',()=>{
 const cases:[unknown,'provider'|'inputs'|'validation'|'checkpoint',string][]=[
  [new Error('secret provider body'),'provider','PROVIDER_UNAVAILABLE'],
  [new AriaFailure('PROVIDER_AUTH'),'provider','PROVIDER_AUTH'],
  [new DOMException('secret','TimeoutError'),'provider','PROVIDER_TIMEOUT'],
  [new Error('private garment'),'validation','INVALID_PROPOSAL'],
  [new Error('private ID'),'inputs','INPUTS_CHANGED'],
  [new ApiError(429,'private account'),'provider','USAGE_LIMIT'],
  [new ApiError(503,'provider budget'),'provider','PLATFORM_CAPACITY'],
  [new Error('private SQL'),'checkpoint','CHECKPOINT_FAILED']];
 for(const [error,stage,code] of cases){const d=failureDiagnostic(error,stage);assert.equal(d.code,code);assert.equal(d.saved,false);assert.ok(d.nextStep);assert.doesNotMatch(JSON.stringify(d),/secret|private/);}
});
test('legacy records stay unclassified and completed runs do not show historical failures',()=>{
 assert.equal(runDiagnostic({status:'saved'},[{code:'PROVIDER_AUTH'}]),null);
 assert.equal(runDiagnostic({status:'deferred'},[{detail:'Older message'}])?.code,'LEGACY_UNCLASSIFIED');
 assert.equal(runDiagnostic({status:'deferred'},[{kind:'policy_deferred',detail:'Workspace is paused.'}])?.code,'WORKSPACE_PAUSED');
 assert.equal(runDiagnostic({status:'needs_investigation'},[])?.retryable,false);
});

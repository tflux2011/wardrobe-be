import {test} from 'node:test';import assert from 'node:assert/strict';
import {assessSuggestions,summarizeShadow} from '../src/services/aria_shadow';
test('passive assessment records failures without mutating provider output',()=>{
 const valid=[{name:'Outfit',rationale:'Fixture',itemIds:['a','b']}];const original=JSON.stringify(valid);
 assert.equal(assessSuggestions(valid,['a','b']).passed,true);assert.equal(JSON.stringify(valid),original);
 assert.equal(assessSuggestions([{...valid[0],itemIds:['a','foreign']}],['a','b']).checks[0].codes[0],'UNAVAILABLE_REFERENCE');
 assert.equal(assessSuggestions(null,[]).passed,false);assert.equal(assessSuggestions([],[]).passed,false);
 assert.equal(assessSuggestions(valid,['a','b']).modelCalls,0);
});
test('weekly summary counts requests, not repeated clicks, and labels outcome limits',()=>{
 const row={id:'one',createdAt:new Date(),input:JSON.stringify({shadow:{assessment:{passed:true}}}),events:JSON.stringify([{kind:'pilot_presented'},{kind:'pilot_presented'},{kind:'pilot_marked_worn'}])};
 const result=summarizeShadow([row]);assert.equal(result.observedRequests,1);assert.equal(result.requestsPresented,1);assert.equal(result.requestsMarkedWorn,1);assert.match(result.limits,/not verified/);
});

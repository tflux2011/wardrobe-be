import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAriaProposal } from '../src/services/aria_policy';
const value={name:'A considered look',rationale:'These pieces work together.',itemIds:['a','b'],confidence:.9};
test('ARIA only admits registered, unique garments and finite confidence',()=>{
  assert.deepEqual(validateAriaProposal(value,['a','b']),value);
  for(const proposal of [ {...value,itemIds:['a','foreign']},{...value,itemIds:['a','a']},{...value,confidence:NaN},
    {...value,confidence:2},{...value,action:'delete_wardrobe'}])assert.throws(()=>validateAriaProposal(proposal,['a','b']));
});

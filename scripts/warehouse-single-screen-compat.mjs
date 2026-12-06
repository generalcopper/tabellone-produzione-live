import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const sha = value => createHash('sha256').update(value).digest('hex');
const patches = JSON.parse(readFileSync(new URL('./warehouse-single-screen-patches.json', import.meta.url), 'utf8'));
export const SINGLE_SCREEN_BASELINE = 'bf1e2164edc8579d82fb50ee13f104f5b2519040812899cd05d74e086133b39b';
export const SINGLE_SCREEN_ILP = 'e2b964420d96eaf631ac8df1f5554aff7e6010cae3de14eef06d7b647a21b4e7';
export const PREVIOUS_ILP = '626f7b4ea2533d84c5f33b4ccbea559106c5609c88672dd2fa62ae61a36bd6b9';
// Exact inverse of the user-supplied December 6 presentation and resume hooks.
// All previous behavioral checks still inspect the byte-identical prior program.
export function restoreSingleScreen(bundle) {
  if (!bundle.includes('__createResumeHold')) return bundle;
  for (const {before, after} of [...patches].reverse()) {
    assert.equal(bundle.split(after).length, 2, 'Reviewed screen/resume change missing or duplicated');
    bundle = bundle.replace(after, before);
  }
  assert.equal(sha(bundle), SINGLE_SCREEN_BASELINE, 'Unrelated application logic changed');
  return bundle;
}

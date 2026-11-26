import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roundAt, roundTime } from '../src/index.js';

// drand evmnet: round 1 at genesis 1727521075, one round every 3 s (https://api.drand.sh/v2/beacons/evmnet/info).
test('round schedule matches drand', () => {
  assert.equal(roundAt(1727521075), 1);
  assert.equal(roundAt(1727521077), 1);
  assert.equal(roundAt(1727521078), 2);
  assert.equal(roundTime(22731359), 1727521075 + 22731358 * 3);
  assert.equal(roundAt(roundTime(22731359)), 22731359);
});

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createReceiptHandoff}=require('../.test-build/src/domain/receipt-handoff.js');
const scope={user:'u1',workspace:'w1',account:'a1'};
test('a captured receipt is handed to the same account once',()=>{
  const handoff=createReceiptHandoff();handoff.put(scope,'file');
  assert.equal(handoff.take({...scope,account:'a2'}),null);
  assert.equal(handoff.take({...scope,user:'u2'}),null);
  assert.equal(handoff.take(scope),'file');
  assert.equal(handoff.take(scope),null);
});
test('a newer capture replaces an unopened one',()=>{
  const handoff=createReceiptHandoff();handoff.put(scope,'old');handoff.put(scope,'new');
  assert.equal(handoff.take(scope),'new');
});

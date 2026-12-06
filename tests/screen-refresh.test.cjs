const test=require('node:test');
const assert=require('node:assert/strict');
const {createScreenRefresh,coalesceRead}=require('../.test-build/src/domain/screen-refresh.js');

test('swipe waits for active screen reads and coalesces repeated swipes',async()=>{
  const scope=createScreenRefresh(),other=createScreenRefresh();
  let done,reads=0,offscreen=0;
  scope.subscribe(()=>{reads++;return new Promise(resolve=>{done=resolve;});});
  other.subscribe(async()=>{offscreen++;});
  const removed=scope.subscribe(()=>{assert.fail('unmounted reader fired');});
  removed();
  const first=scope.run();
  assert.strictEqual(scope.run(),first);
  await Promise.resolve();
  assert.equal(reads,1);
  assert.equal(offscreen,0);
  done();
  await first;
});

test('a failed read does not end other reads early or block retry',async()=>{
  const scope=createScreenRefresh();
  let failed=0,success=0;
  scope.subscribe(async()=>{failed++;throw new Error('offline');});
  scope.subscribe(async()=>{await Promise.resolve();success++;});
  await scope.run();
  await scope.run();
  assert.deepEqual([failed,success],[2,2]);
});

test('manual and foreground refresh share a pending request',async()=>{
  let done,reads=0;
  const read=coalesceRead(()=>{reads++;return new Promise(resolve=>{done=resolve;});});
  const first=read();
  assert.strictEqual(read(),first);
  done();await first;
  const retry=read();
  assert.equal(reads,2);
  done();await retry;
});

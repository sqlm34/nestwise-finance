const {test}=require('node:test');const assert=require('node:assert/strict');
const {Buffer}=require('node:buffer');const {readFileSync,readdirSync}=require('node:fs');const {randomUUID,createHash}=require('node:crypto');
const r=require('../.test-build/src/domain/simple-receipt.js');
const {businessView,withCrmDefaults}=require('../.test-build/src/domain/simple-finance.js');
const {parseReport,reportTotals,reportHTML,reportCSV}=require('../.test-build/src/domain/accountant-report.js');
const data=(over={})=>({supplier:'Shell',date:'2026-09-14',currency:'USD',items:[{description:'Regular',cents:'5230'}],tax_cents:'0',tip_cents:'0',shipping_cents:'0',discount_cents:'0',total_cents:'5230',...over});
const B={workspace:'bw',account:'ba'},P={workspace:'pw',account:'pa'},Q={workspace:'pw',account:'pb'};
const plan=over=>r.planReceipt({categories:['tax_06'],route:null,match:null,business:B,personal:P,isPersonal:x=>x.workspace==='pw',...over});
const match={...Q,row:{id:'bank1',pending:false}};
test('the payment decides where a receipt is saved',()=>{
 assert.deepEqual(plan({}),{target:B,mode:'business',bank:null});
 assert.deepEqual(plan({match}),{target:Q,mode:'personal',bank:'bank1'});
 // A hold names the account, but only a settled withdrawal can be linked.
 assert.deepEqual(plan({match:{...Q,row:{id:'hold',pending:true}}}),{target:Q,mode:'personal',bank:null});
 assert.deepEqual(plan({route:P,match}),{target:P,mode:'personal',bank:null});
 assert.deepEqual(plan({route:Q,match}),{target:Q,mode:'personal',bank:'bank1'});
 assert.deepEqual(plan({route:B,match}),{target:B,mode:'business',bank:null});
 assert.deepEqual(plan({categories:['groceries']}),{target:P,mode:'personal',bank:null});
 assert.deepEqual(plan({categories:['groceries','tax_06']}),{target:P,mode:'personal',bank:null});
 assert.throws(()=>plan({route:B,categories:['groceries']}),/receipt_business_card/);
 assert.throws(()=>plan({categories:['groceries'],personal:null}),/receipt_personal_account_missing/);
 assert.throws(()=>plan({business:null}),/receipt_category_required/);
});
test('a withdrawal is matched only when it is unambiguous',()=>{
 const row=(id,paid_on,name='SHELL OIL',over={})=>({id,paid_on,name,cents:'-5230',pending:false,category:'',currency:'USD',...over});
 const find=(rows,used=[])=>r.bankMatch(data(),[{...P,rows}],new Set(used))?.row.id??null;
 assert.equal(find([row('1','2026-09-15')]),'1');assert.equal(find([row('1','2026-09-15'),row('2','2026-09-14','Other')]),'1');
 assert.equal(find([row('1','2026-09-15'),row('2','2026-09-15')]),null);assert.equal(find([row('1','2026-09-15')],['1']),null);
 assert.equal(find([row('1','2026-09-25')]),null);assert.equal(find([row('1','2026-09-15','SHELL',{pending:true})]),'1');
 assert.equal(find([row('1','2026-09-14','SHELL',{pending:true}),row('2','2026-09-16')]),'2');
});
test('corrected facts keep printed items when they add up and never lose their names',()=>{
 const two=data({items:[{description:'Valve',cents:'4000'},{description:'Hose',cents:'1230'}],tax_cents:null});
 assert.equal(r.applyFacts(two,{supplier:'Shell',date:'2026-09-14',total:'5230'}).items.length,2);
 const fixed=r.applyFacts(two,{supplier:' Marcone ',date:'2026-09-15',total:'6000'});
 assert.deepEqual(fixed.items,[{description:'Valve, Hose',cents:'6000'}]);assert.equal(fixed.supplier,'Marcone');
 assert.deepEqual(r.applyFacts(data({items:[],total_cents:null}),{supplier:'Shop',date:'2026-09-15',total:'100'}).items,[{description:'Shop',cents:'100'}]);
 assert.throws(()=>r.applyFacts(data({items:[]}),{supplier:'Shop',date:'',total:'100'}));
});
test('copies of one photo appear once, preferring the saved expense',()=>{
 const row=(over)=>({hash:'h',mime:'image/jpeg',archived:true,created_at:'2026-01-01',operation_id:null,review:null,...B,kind:'business',posted:false,business:true,...over});
 assert.equal(r.mergeInbox([row({}),row({...P,posted:true,created_at:'2025-01-01'})])[0].account,'pa');
 assert.equal(r.mergeInbox([row({}),row({...P,review:{id:'x'}})])[0].account,'pa');assert.equal(r.mergeInbox([row({}),row({hash:'g'})]).length,2);
});
async function fixture(){
 const f=await require('../scripts/auth-fixture.cjs').createAuthFixture();
 for(const file of readdirSync('db/migrations').sort().filter(n=>n.slice(0,4)>='0026'))await f.db.exec(readFileSync('db/migrations/'+file,'utf8'));
 const bucket=()=>{const m=new Map();return {async put(k,v){if(!m.has(k))m.set(k,v);},async get(k){const v=m.get(k);return v?{size:v.length,arrayBuffer:async()=>Uint8Array.from(v).buffer}:null;}};};
 f.env.STATEMENTS=bucket();f.env.STATEMENTS_BACKUP=bucket();
 const login=await f.fetch(new Request('http://localhost:8083/api/auth/sign-in/email',{method:'POST',headers:{origin:'http://localhost:8081','Content-Type':'application/json'},body:JSON.stringify({email:f.email,password:f.password})}));
 const cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
 const call=async(path,init={})=>{const x=await f.fetch(new Request('http://localhost:8083'+path,{...init,headers:{cookie,origin:'http://localhost:8081',accept:'application/vnd.nestwise.receipt-v2+json',...init.headers}}));if(!x.ok)throw new Error((await x.json()).error);return x;};
 const t={get:async p=>(await call(p)).json(),post:async(p,b)=>(await call(p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)})).json(),
  bytes:async p=>new Uint8Array(await (await call(p)).arrayBuffer()),upload:async(p,b)=>(await call(p,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:b})).json()};
 const user=(await f.db.query('SELECT id FROM nestwise.users')).rows[0].id,workspace=randomUUID(),account=randomUUID();
 await f.db.query("INSERT INTO nestwise.workspaces VALUES($1,'Personal','personal')",[workspace]);
 await f.db.query("INSERT INTO nestwise.financial_accounts(id,workspace_id,name) VALUES($1,$2,'Chase · 1234')",[account,workspace]);
 await f.db.query("INSERT INTO nestwise.memberships VALUES($1,$2,'owner',true)",[workspace,user]);
 return {f,t,business:{workspace:f.workspace,account:f.account},personal:{workspace,account}};
}
const photo=n=>{const bytes=Buffer.concat([Buffer.from([255,216,255]),Buffer.from('synthetic receipt '+n)]);return {bytes,hash:createHash('sha256').update(bytes).digest('hex')};};
const ids=()=>({review:randomUUID(),posting:randomUUID(),classification:randomUUID()});
test('a late receipt enters the business month printed on it and survives retries',async()=>{
 const {f,t,business}=await fixture();
 try{
  const {bytes,hash}=photo(1),input={hash,home:business,plan:{target:business,mode:'business',bank:null},data:data(),categories:['tax_06'],business,ids:ids()};
  await t.upload(`${r.accountPath(business)}/receipts/${hash}/original`,bytes);
  assert.equal(await r.saveReceipt(t,input),'saved');assert.equal(await r.saveReceipt(t,input),'saved');
  assert.equal(await r.saveReceipt(t,{...input,ids:ids()}),'already');
  const read=async(from,to)=>parseReport(await t.get(`${r.accountPath(business)}/reports?from=${from}&to=${to}`));
  const september=businessView(await read('2026-09-01','2026-09-30'));
  assert.equal(september.expense,5230n);assert.deepEqual(september.buckets,[{id:'tax_06',cents:5230n}]);
  assert.equal(businessView(await read('2026-12-01','2026-12-31')).expense,0n);
  assert.equal(businessView(await read('2026-01-01','2026-12-31')).expense,5230n);
  assert.equal((await f.db.query('SELECT count(*)::int n FROM nestwise.journal_transactions')).rows[0].n,1);
 }finally{await f.db.close();}
});
test('a business purchase from a personal card is stored there once and reaches the tax report',async()=>{
 const {f,t,business,personal}=await fixture();
 try{
  const feed=randomUUID();await f.db.query("INSERT INTO nestwise.bank_feeds(id,workspace_id,account_id,institution,label,mask) VALUES($1,$2,$3,'Chase','Checking','1234')",[feed,personal.workspace,personal.account]);
  await f.db.query("INSERT INTO nestwise.bank_feed_rows VALUES($1,'bank-one','2026-09-15','SHELL OIL',-5230,false,'TRANSPORTATION','USD')",[feed]);
  const {bytes,hash}=photo(2),categories=['tax_06','groceries'],split=data({items:[{description:'Regular',cents:'4000'},{description:'Snack',cents:'1230'}]});
  await t.upload(`${r.accountPath(business)}/receipts/${hash}/original`,bytes);
  const input={hash,home:business,plan:{target:personal,mode:'personal',bank:'bank-one'},data:split,categories,business,ids:ids()};
  // The connection drops after the category is stored but before the payment is.
  let broken=true;const flaky={...t,post:async(p,b)=>{if(broken&&p.includes('personal-expenses')){broken=false;throw new Error('offline');}return t.post(p,b);}};
  await assert.rejects(r.saveReceipt(flaky,input),/offline/);
  assert.equal(await r.saveReceipt(flaky,input),'saved');assert.equal(await r.saveReceipt(t,input),'saved');
  const report=parseReport(await t.get(`${r.accountPath(business)}/reports?from=2026-09-01&to=2026-09-30`)),view=businessView(report);
  assert.equal(view.expense,4000n);assert.equal(view.rows[0].date,'2026-09-14');
  assert.equal((await f.db.query('SELECT count(*)::int n FROM nestwise.journal_transactions')).rows[0].n,0);
  // Category can still be corrected after saving, without another payment.
  const saved=(await t.get(`${r.accountPath(personal)}/receipts/${hash}`))[0];
  await r.classify(t,personal,hash,saved.review.id,['tax_37','groceries'],business,randomUUID());
  assert.deepEqual(businessView(parseReport(await t.get(`${r.accountPath(business)}/reports?from=2026-09-01&to=2026-09-30`))).buckets,[{id:'tax_37',cents:4000n}]);
 }finally{await f.db.close();}
});
test('a card purchase the bank has not delivered yet is counted for the business at once',async()=>{
 const {f,t,business,personal}=await fixture();
 try{
  const {bytes,hash}=photo(3);await t.upload(`${r.accountPath(personal)}/receipts/${hash}/original`,bytes);
  assert.equal(await r.saveReceipt(t,{hash,home:personal,plan:{target:personal,mode:'personal',bank:null},data:data(),categories:['tax_06'],business,ids:ids()}),'saved');
  const report=parseReport(await t.get(`${r.accountPath(business)}/reports?from=2026-01-01&to=2026-12-31`));
  assert.equal(businessView(report).expense,5230n);assert.equal(businessView(report).pendingReceipts,0);
  const totals=reportTotals(withCrmDefaults(report));assert.equal(totals.totals.tax_06,5230n);
  assert.match(reportHTML(withCrmDefaults(report)),/FINANCIAL STATEMENT/);assert.match(reportCSV(withCrmDefaults(report)),/tax_06/);
 }finally{await f.db.close();}
});

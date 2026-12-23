const {test}=require('node:test');
const assert=require('node:assert/strict');
const {balanceView,parseBalance,pendingOut}=require('../.test-build/src/domain/bank-balance.js');
const {requestBalance,readBalance,saveBalance}=require('../.test-build/worker/personal-banks.js');
const env={PLAID_ENVIRONMENT:'sandbox',PLAID_CLIENT_ID:'synthetic',PLAID_SECRET:'synthetic'};
const feedA='11111111-1111-4111-8111-111111111111',feedB='22222222-2222-4222-8222-222222222222';
const connection={feed:feedA,access_token:'synthetic',account_id:'checking'};
const saved=(patch={})=>({mask:'5599',type:'depository',current_cents:'120000',available_cents:'115050',limit_cents:null,bank_updated_at:'2026-12-23T14:10:00.000Z',checked_at:'2026-12-23T14:15:00.000Z',...patch});
function plaid(routes){
 const calls=[];
 return {calls,fetcher:async(url,init)=>{const path=new URL(url).pathname;calls.push({path,body:JSON.parse(init.body)});if(init.redirect!=='manual')throw Error('unsafe redirect');
  const route=routes[path];if(!route)return Response.json({error_code:'NOT_FOUND'},{status:400});return typeof route==='function'?route():Response.json(route);}};
}
const store=(objects={})=>({objects,puts:[],async get(key){return key in this.objects?{text:async()=>this.objects[key]}:null;},async put(key,value){this.puts.push(key);this.objects[key]=value;}});

test('a bank account shows the money available now and the balance when they differ',()=>{
 const now=Date.parse('2026-12-23T15:00:00Z');
 assert.deepEqual(balanceView(saved(),now),{kind:'money',main:115050n,mainLabel:'available',other:{label:'onAccount',cents:120000n},asOf:'2026-12-23T14:10:00.000Z',stale:false,failing:false});
 assert.deepEqual(balanceView(saved({available_cents:'120000'})).other,null);
 const noAvailable=balanceView(saved({available_cents:null,bank_updated_at:null}));
 assert.equal(noAvailable.mainLabel,'balance');assert.equal(noAvailable.main,120000n);assert.equal(noAvailable.asOf,'2026-12-23T14:15:00.000Z');
 assert.equal(balanceView(saved({current_cents:'-2500',available_cents:'-2500'})).main,-2500n,'an overdraft stays negative');
});
test('a credit card shows what is owed, not a negative balance',()=>{
 const card=balanceView(saved({type:'credit',current_cents:'45000',available_cents:'455000',limit_cents:'500000'}));
 assert.equal(card.kind,'card');assert.equal(card.mainLabel,'owed');assert.equal(card.main,45000n);assert.deepEqual(card.other,{label:'cardAvailable',cents:455000n});
});
test('saved balances that are malformed are ignored',()=>{
 assert.equal(parseBalance(saved({current_cents:'1.5'})),null);
 assert.equal(parseBalance(saved({current_cents:null,available_cents:null})),null);
 assert.equal(parseBalance(saved({checked_at:'never'})),null);
 assert.equal(parseBalance(saved({mask:''})),null);
 assert.deepEqual(parseBalance(saved()),{...saved(),bank_failed_at:null,pending_out_cents:null});
 assert.equal(parseBalance(saved({pending_out_cents:'531'})).pending_out_cents,null,'held payments are never positive');
});
test('the balance comes from the free cached Plaid read with exact cents and the last bank update time',async()=>{
 const {calls,fetcher}=plaid({'/accounts/get':{accounts:[{account_id:'other',mask:'1111',type:'depository',balances:{current:1,available:1,iso_currency_code:'USD'}},
  {account_id:'checking',mask:'5599',type:'depository',balances:{current:1200,available:1150.5,limit:null,iso_currency_code:'USD'}}]},
  '/item/get':{status:{transactions:{last_successful_update:'2026-12-23T14:10:00Z'}}}});
 const balance=await requestBalance(env,connection,fetcher,()=>new Date('2026-12-23T14:15:00Z'));
 assert.deepEqual(balance,{...saved(),bank_failed_at:null});
 assert.deepEqual(calls.map(c=>c.path),['/accounts/get','/item/get'],'never the paid real-time balance endpoint');
 assert.deepEqual(calls[0].body.options,{account_ids:['checking']});
});
test('a missing bank update time keeps the balance; a broken balance throws',async()=>{
 const ok=plaid({'/accounts/get':{accounts:[{account_id:'checking',mask:'5599',type:'depository',balances:{current:10.1,available:null,iso_currency_code:'USD'}}]}});
 const balance=await requestBalance(env,connection,ok.fetcher,()=>new Date('2026-12-23T14:15:00Z'));
 assert.equal(balance.current_cents,'1010');assert.equal(balance.available_cents,null);assert.equal(balance.bank_updated_at,null);
 for(const accounts of [[],[{account_id:'checking',mask:'5599',balances:{current:1,iso_currency_code:'CAD'}}],[{account_id:'checking',mask:'5599',balances:{current:1.001,iso_currency_code:'USD'}}]]){
  await assert.rejects(requestBalance(env,connection,plaid({'/accounts/get':{accounts}}).fetcher));
 }
});
test('saving a balance never throws, and a failed read keeps the last saved one',async()=>{
 const bucket=store({[`bank-balances/v1/${feedA}.json`]:JSON.stringify(saved())});
 assert.equal(await saveBalance({...env,STATEMENTS:bucket},connection,plaid({}).fetcher),false);
 assert.deepEqual(JSON.parse(bucket.objects[`bank-balances/v1/${feedA}.json`]),saved());
 assert.equal(await saveBalance(env,connection,plaid({}).fetcher),false,'no bucket');
 const ok=plaid({'/accounts/get':{accounts:[{account_id:'checking',mask:'5599',type:'depository',balances:{current:5,available:5,iso_currency_code:'USD'}}]}});
 assert.equal(await saveBalance({...env,STATEMENTS:bucket},connection,ok.fetcher),true);
 assert.equal(JSON.parse(bucket.objects[`bank-balances/v1/${feedA}.json`]).current_cents,'500');
});
test('a balance is shown only when exactly one saved account has those last digits',async()=>{
 const connections=JSON.stringify([{feed:feedA,access_token:'a',account_id:'a'},{feed:feedB,access_token:'b',account_id:'b'}]);
 const both=store({[`bank-balances/v1/${feedA}.json`]:JSON.stringify(saved()),[`bank-balances/v1/${feedB}.json`]:JSON.stringify(saved({mask:'0280',current_cents:'1'}))});
 assert.equal((await readBalance({PLAID_PERSONAL_CONNECTIONS:connections},both,'5599')).current_cents,'120000');
 assert.equal((await readBalance({PLAID_PERSONAL_CONNECTIONS:connections},both,'0280')).current_cents,'1');
 assert.equal(await readBalance({PLAID_PERSONAL_CONNECTIONS:connections},both,'9999'),null);
 assert.equal(await readBalance({PLAID_PERSONAL_CONNECTIONS:connections},both,null),null);
 const same=store({[`bank-balances/v1/${feedA}.json`]:JSON.stringify(saved()),[`bank-balances/v1/${feedB}.json`]:JSON.stringify(saved())});
 assert.equal(await readBalance({PLAID_PERSONAL_CONNECTIONS:connections},same,'5599'),null,'two accounts with the same digits show nothing');
 const half=store({[`bank-balances/v1/${feedA}.json`]:JSON.stringify(saved())});
 assert.equal(await readBalance({PLAID_PERSONAL_CONNECTIONS:connections},half,'5599'),null,'until every account has a saved balance');
 assert.equal(await readBalance({PLAID_PERSONAL_CONNECTIONS:'not json'},both,'5599'),null);
 assert.equal(await readBalance({},both,'5599'),null);
});
test('when Plaid copies the balance into "available", held payments are taken off, as the bank does',()=>{
 // Old National 0190 on Dec 23: bank shows available $352.45, current $357.76, with one $5.31 payment still held.
 const onb=saved({mask:'0190',current_cents:'35776',available_cents:'35776'});
 assert.equal(balanceView(onb).main,35776n,'nothing held, nothing to take off');
 const held=balanceView({...onb,pending_out_cents:String(pendingOut([{cents:'-531',pending:true},{cents:'-1200',pending:false},{cents:'5000',pending:true}]))});
 assert.deepEqual([held.main,held.mainLabel,held.other],[35245n,'available',{label:'onAccount',cents:35776n}]);
 const none=balanceView(saved({available_cents:null,pending_out_cents:'-531'}));
 assert.equal(none.main,119469n);assert.equal(none.mainLabel,'available');
 assert.equal(balanceView(saved({available_cents:null})).mainLabel,'balance','a copy of the balance is never called available');
 assert.equal(balanceView(saved({pending_out_cents:'-531'})).main,115050n,'a real available figure from Plaid is kept as it is');
 assert.equal(balanceView(saved({type:'credit',current_cents:'1000',available_cents:'1000',pending_out_cents:'-531'})).main,1000n,'cards still show the debt');
});
test('an old or failing bank update is flagged',()=>{
 const at=Date.parse('2026-12-23T14:10:00Z');
 assert.equal(balanceView(saved(),at+29*3600e3).stale,false);
 assert.equal(balanceView(saved(),at+31*3600e3).stale,true);
 assert.equal(balanceView(saved({bank_failed_at:'2026-12-23T16:00:00Z'}),at).failing,true);
 assert.equal(balanceView(saved({bank_failed_at:'2026-12-22T16:00:00Z'}),at).failing,false);
});

const {test}=require('node:test');const assert=require('node:assert/strict');
const s=require('../.test-build/src/domain/simple-finance.js');
const tx=(id,paid,cents,extra={})=>({id,occurred_at:paid+'T00:00:00Z',paid_at:paid+'T00:00:00Z',posted_at:paid+'T00:00:00Z',source_event_id:'e-'+id,source_order_id:'manual:'+id,entries:[{code:'clearing',cents:String(cents)},{code:'expenses',cents:String(-cents)}],...extra});
const bank=(id,paid_on,cents,extra={})=>({id,paid_on,name:'Shell '+id,cents:String(cents),pending:false,category:'TRANSPORTATION',currency:'USD',...extra});
const receipt=(over={})=>({supplier:'Shell',date:'2026-09-14',currency:'USD',items:[{description:'Regular',cents:'5230'}],tax_cents:'0',tip_cents:'0',shipping_cents:'0',discount_cents:'0',total_cents:'5230',...over});
const line=(id,code,cents,over={})=>({transaction_id:id,source_workspace:'w',source_account:'a',owner_link:null,business_cents:null,line:2,code,cents:String(['receipts','refunds'].includes(code)?-cents:cents),report_cents:String(cents),paid_at:'2026-12-20T00:00:00Z',posted_at:'2026-12-20T00:00:00Z',source_id:'s',source_order:'o',operational_allocations:null,evidence:[],reconciled:false,mapping_revision:0,mapping:null,...over});
const report=(lines,receipts=[])=>({hash:'a'.repeat(64),data:{lines,receipt_expenses:receipts,receipt_pending:'2'}});
test('calendar periods move by whole months and years, including leap years',()=>{
 assert.deepEqual(s.calendarPeriod('month','2026-12-22'),{from:'2026-12-01',to:'2026-12-31'});
 assert.deepEqual(s.shiftPeriod('month',{from:'2026-01-01',to:'2026-01-31'},-1),{from:'2025-12-01',to:'2025-12-31'});
 assert.deepEqual(s.shiftPeriod('year',{from:'2027-01-01',to:'2027-12-31'},1),{from:'2028-01-01',to:'2028-12-31'});
 assert.equal(s.periodTitle('month',s.calendarPeriod('month','2026-12-22'),true),'Декабрь 2026');
 assert.equal(s.dayTitle('2026-12-22','2026-12-22',true),'Сегодня, 22 декабря');
 assert.equal(s.dayTitle('2025-09-14','2026-12-22',true),'14 сентября 2025');
});
test('money keeps exact cents beyond Number precision',()=>{
 assert.equal(s.dollars('-123456789012345678901'),'−$1,234,567,890,123,456,789.01');
 assert.equal(s.dollars(38500n,true),'+$385.00');assert.equal(s.dollars(0n,true),'$0.00');
});
test('business view puts CRM parts and receipts into one expense total by category',()=>{
 const source=report([line('1','receipts',38500),line('2','refunds',-9500),line('3','parts_cost',4280),line('4','fees',120),line('5','expenses',8412),
  line('6','expenses',1000,{mapping:{id:'m',revision:1,allocations:[{category:'tax_37',cents:'1000'}],actor:'x',created_at:'2026-12-20'}}),
  line('7','parts_cost',500,{mapping:{id:'n',revision:2,allocations:[{category:'tax_33',cents:'500'}],actor:'x',created_at:'2026-12-20'}})],
  [{id:'r',paid_on:'2026-12-21',supplier:'Shell',total_cents:'5230',allocations:[{category:'tax_06',cents:'5230'}],items:[]}]);
 const v=s.businessView(source);
 assert.equal(v.income,29000n);assert.equal(v.refunds,9500n);assert.equal(v.expense,19542n);assert.equal(v.net,9458n);
 assert.deepEqual(Object.fromEntries(v.buckets.map(b=>[b.id,b.cents])),{none:8412n,tax_06:5230n,tax_01:4280n,tax_37:1000n,tax_33:500n,tax_07:120n});
 assert.equal(v.buckets.reduce((n,b)=>n+b.cents,0n),v.expense);
 assert.deepEqual(v.uncategorized.map(l=>l.transaction_id),['5']);assert.equal(v.pendingReceipts,2);assert.equal(v.rows.length,8);
 assert.equal(s.topBuckets(v.buckets,3).reduce((n,b)=>n+b.cents,0n),v.expense);
 // The stored report is untouched: an explicit category wins, nothing is written back.
 assert.equal(source.data.lines[2].mapping,null);
});
test('an evening payment keeps its local day but stays inside the period that counts it',()=>{
 const r=report([line('1','receipts',100,{paid_at:'2026-12-23T02:00:00.000000Z'}),line('2','receipts',100,{paid_at:'2026-12-01T02:00:00Z'}),line('3','expenses',100,{paid_at:'2026-12-23T00:00:00.000000Z'})]);
 Object.assign(r.data,{from:'2026-12-01',to:'2026-12-31'});
 assert.deepEqual(s.businessView(r).rows.map(x=>[x.key[0],x.date]),[['3','2026-12-23'],['1','2026-12-22'],['2','2026-12-01']]);
});
test('a purchase seen by both a receipt and the bank is counted once',()=>{
 const expense={hash:'h',paid_on:'2026-09-14',bank_id:null,operation_id:'e-1',item_categories:['transport'],data:receipt(),classification:{id:'c',revision:1,review_id:'r',categories:['tax_06'],business_workspace:'w',business_account:'b'}};
 const rows=s.personalRows('a',[bank('b1','2026-09-16',-5230),bank('b2','2026-09-20',-5230)],[tx('1','2026-09-14',-5230)],[expense]);
 assert.equal(rows.length,2);const v=s.personalView(rows,{from:'2026-09-01',to:'2026-09-30'});
 assert.equal(v.expense,10460n);assert.deepEqual(Object.fromEntries(v.buckets.map(b=>[b.id,b.cents])),{business:5230n,car:5230n});
 // An early hold and the saved receipt are the same purchase as well.
 const held=s.personalRows('a',[bank('p','2026-09-14',-5230,{pending:true})],[tx('1','2026-09-14',-5230)],[expense]);
 assert.equal(held.length,1);assert.equal(held[0].pending,false);
 // Further apart than a week: two purchases.
 assert.equal(s.personalRows('a',[bank('b','2026-10-02',-5230)],[tx('1','2026-09-14',-5230)],[]).length,2);
});
test('a linked receipt gives the bank row its printed date and business share',()=>{
 const rows=s.personalRows('a',[bank('b1','2026-10-01',-5230)],[],[{hash:'h',paid_on:'2026-09-30',bank_id:'b1',operation_id:null,item_categories:['groceries'],data:receipt()}]);
 assert.equal(rows[0].date,'2026-09-30');assert.deepEqual(rows[0].parts,[{id:'food',cents:5230n}]);
});
test('transfers between own accounts and pending rows stay visible but outside totals',()=>{
 const rows=s.markTransfers([...s.personalRows('a',[bank('o','2026-09-10',-50000,{category:'TRANSFER_OUT'}),bank('w','2026-09-11',-100,{pending:true})],[],[]),
  ...s.personalRows('b',[bank('i','2026-09-11',50000,{category:'TRANSFER_IN'}),bank('z','2026-09-12',7000,{category:'TRANSFER_IN'})],[],[])]);
 const v=s.personalView(rows,{from:'2026-09-01',to:'2026-09-30'});
 assert.equal(v.transfers,2);assert.equal(v.pending,1);assert.equal(v.income,7000n);assert.equal(v.expense,0n);assert.equal(v.rows.length,4);
});
test('a year of bank rows is never silently cut at the server page limit',async()=>{
 const all=[];for(let i=0;i<1300;i++)all.push(bank(String(i),s.addDays('2026-01-01',i%365),-1));
 const calls=[],read=async p=>{calls.push(p);const rows=all.filter(r=>r.paid_on>=p.from&&r.paid_on<=p.to);return {connection:{},rows:rows.slice(0,500),count:rows.length};};
 const feed=await s.loadFeed({from:'2025-12-25',to:'2027-01-07'},read);
 assert.equal(new Set(feed.rows.map(r=>r.id)).size,1300);assert.equal(feed.rows.length,1300);
 assert.ok(calls.every(p=>s.dayDistance(p.from,p.to)<=365));
 await assert.rejects(s.loadFeed({from:'2026-01-01',to:'2026-01-01'},async()=>({connection:{},rows:[],count:501})),/incomplete_bank_feed/);
});
test('store names suggest a category and CRM twins are detected',()=>{
 assert.equal(s.suggestCategory(receipt()),'tax_06');assert.equal(s.suggestCategory(receipt({supplier:'MARCONE #12'})),'tax_01');
 assert.equal(s.suggestCategory(receipt({supplier:"Lowe's"})),'tax_37');assert.equal(s.suggestCategory(receipt({supplier:'Kroger'})),'groceries');
 assert.equal(s.suggestCategory(receipt({supplier:'Unknown shop',items:[{description:'gas valve',cents:'1'}]})),null);
 const r=report([line('1','parts_cost',5230,{paid_at:'2026-09-18T00:00:00Z'}),line('2','parts_cost',5230)]);
 assert.deepEqual(s.crmTwins(r,receipt()).map(l=>l.transaction_id),['1']);
});

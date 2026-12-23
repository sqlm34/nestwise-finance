// Local preview of the four simple tabs with invented data. In memory only: no cloud
// service, secret or real account is used, and receipt recognition is simulated.
const {createServer}=require('node:http');
const {randomUUID}=require('node:crypto');
const {readFileSync,readdirSync}=require('node:fs');
const {Buffer}=require('node:buffer');
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Indiana/Indianapolis'}).format(new Date());
const day=(offset)=>new Date(Date.parse(today)+offset*86400000).toISOString().slice(0,10);
const recognized=()=>({supplier:'Shell',date:day(-99),currency:'USD',card_last4:null,items:[{description:'Regular unleaded 14.9 gal',cents:'5230'}],tax_cents:'0',tip_cents:'0',shipping_cents:'0',discount_cents:'0',total_cents:'5230'});
const realFetch=globalThis.fetch;
globalThis.fetch=async(input,init)=>{
  const url=String(input instanceof Request?input.url:input);
  if(!url.startsWith('https://api.openai.com/'))return realFetch(input,init);
  await new Promise(done=>setTimeout(done,1200));
  return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(recognized())}]}]});
};
(async()=>{
  const f=await require('./auth-fixture.cjs').createAuthFixture(),{db}=f;
  for(const file of readdirSync('db/migrations').sort().filter(n=>n.slice(0,4)>='0026'))await db.exec(readFileSync('db/migrations/'+file,'utf8'));
  const bucket=()=>{const m=new Map();return {async put(k,v){if(!m.has(k))m.set(k,v);},async get(k){const v=m.get(k);return v?{size:v.length,arrayBuffer:async()=>Uint8Array.from(v).buffer}:null;}};};
  Object.assign(f.env,{FINANCIAL_INGESTION_ENABLED:'true',STATEMENTS:bucket(),STATEMENTS_BACKUP:bucket(),NESTWISE_OCR_ENABLED:'true',NESTWISE_OCR_API_KEY:'simulated',NESTWISE_OCR_MODEL:'simulated',CRM_SERVICE_KEYS:JSON.stringify({demo:{connectionId:'alex-crm-production',secret:'ab'.repeat(32),notBefore:0,expiresAt:4e9}})});
  await db.query("UPDATE nestwise.workspaces SET name='Aksenov LLC' WHERE id=$1",[f.workspace]);
  await db.query("UPDATE nestwise.financial_accounts SET name='CRM' WHERE id=$1",[f.account]);
  const user=(await db.query('SELECT id FROM nestwise.users')).rows[0].id,home=randomUUID();
  await db.query("INSERT INTO nestwise.workspaces VALUES($1,'Личное','personal')",[home]);
  await db.query("INSERT INTO nestwise.memberships VALUES($1,$2,'owner',true)",[home,user]);
  const bank=async(name,mask,rows)=>{
    const account=randomUUID(),feed=randomUUID();
    await db.query('INSERT INTO nestwise.financial_accounts(id,workspace_id,name) VALUES($1,$2,$3)',[account,home,name]);
    await db.query("INSERT INTO nestwise.bank_feeds(id,workspace_id,account_id,institution,label,mask,checked_at,changed_at) VALUES($1,$2,$3,$4,'Checking',$5,now(),now())",[feed,home,account,name.split(' ·')[0],mask]);
    for(const [offset,label,cents,category,pending] of rows)await db.query("INSERT INTO nestwise.bank_feed_rows VALUES($1,$2,$3,$4,$5,$6,$7,'USD')",[feed,randomUUID(),day(offset),label,cents,!!pending,category]);
    return account;
  };
  await bank('Chase · 1234','1234',[[0,'KROGER #112',-8641,'FOOD_AND_DRINK',true],[-1,'ALDI',-6418,'FOOD_AND_DRINK'],[-3,'Speedway',-4120,'TRANSPORTATION'],[-5,'Transfer to Old National',-50000,'TRANSFER_OUT'],[-7,'Payroll',248000,'INCOME'],[-10,'Duke Energy',-14233,'RENT_AND_UTILITIES'],[-15,'Netflix',-1549,'ENTERTAINMENT'],[-98,'SHELL OIL 5574',-5230,'TRANSPORTATION']]);
  await bank('Old National · 5678','5678',[[-4,'Transfer from Chase',50000,'TRANSFER_IN'],[-6,'Target',-7355,'GENERAL_MERCHANDISE'],[-9,'CVS Pharmacy',-2310,'MEDICAL']]);
  await db.query("INSERT INTO nestwise.source_connections VALUES('alex-crm-production',$1,$2,true)",[f.workspace,f.account]);
  const revisions=new Map(),event=async(order,type,cents,offset,extra={})=>{
    const revision=(revisions.get(order)??0)+1,id=randomUUID();revisions.set(order,revision);
    const at=day(offset)+'T15:00:00Z',value={schema_version:1,source_event_id:id,source_fact_id:randomUUID(),source_order_id:order,order_revision:revision,type,currency:'USD',occurred_at:at,paid_at:at,amount_cents:cents,...extra};
    const result=(await db.query('SELECT nestwise.accept_event($1,$2,$3,$4) result',['alex-crm-production',randomUUID(),Math.floor(Date.now()/1000),JSON.stringify(value)])).rows[0].result;
    if(result.status!=='posted')throw new Error(type+' '+result.status);
    return id;
  };
  const first=await event('A-101','job.payment_recorded',38500,-1);
  await event('A-101','job.part_cost_recorded',4280,-1,{settlement:'paid'});
  await event('A-102','job.payment_recorded',22000,-2);
  await event('A-101','job.customer_refund_issued',5000,0,{reference_event_id:first});
  for(const [order,cents,part,offset] of [['A-090',41000,9600,-8],['A-091',18500,0,-12],['A-080',52000,12250,-34],['A-081',29500,3140,-41],['A-070',61000,18800,-99],['A-050',33500,7420,-180]]){await event(order,'job.payment_recorded',cents,offset);if(part)await event(order,'job.part_cost_recorded',part,offset,{settlement:'paid'});}
  const subject=`better-auth:${f.id}`;
  for(const [cents,offset,note] of [['8412',-3,'Home Depot'],['12900',-20,'Insurance']])await db.query('SELECT nestwise.post_manual_operation($1,$2,$3,$4)',[subject,f.workspace,f.account,JSON.stringify({id:randomUUID(),kind:'expense',paid_on:day(offset),amount_cents:cents,note,destination_account:null,reference_operation:null,allocations:[{category:'other_expense',cents}]})]);
  createServer(async(req,res)=>{
    if(!['localhost:8083','127.0.0.1:8083'].includes(req.headers.host)){res.writeHead(404);res.end();return;}
    try{
      const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>6_000_000){res.writeHead(413);res.end();return;}chunks.push(chunk);}
      const result=await f.fetch(new Request('http://localhost:8083'+req.url,{method:req.method,headers:req.headers,...(req.method==='POST'?{body:Buffer.concat(chunks)}:{})}));
      const headers=Object.fromEntries(result.headers);if(result.headers.getSetCookie().length)headers['set-cookie']=result.headers.getSetCookie();
      res.writeHead(result.status,headers);res.end(Buffer.from(await result.arrayBuffer()));
    }catch{res.writeHead(503);res.end();}
  }).listen(8083,'127.0.0.1',()=>console.log('Synthetic preview service: http://localhost:8083 — demo@nestwise.test / Synthetic-only-2468!'));
})().catch(error=>{console.error('Synthetic preview service failed.',error);process.exitCode=1;});

import {neon} from '@neondatabase/serverless';
import {parseBalance,type BankBalance} from '../src/domain/bank-balance';
export type {BankBalance};
export type BankEnv={NESTWISE_DATABASE_URL?:string;STATEMENTS?:unknown;PLAID_PERSONAL_CONNECTIONS?:string;PLAID_CLIENT_ID?:string;PLAID_SECRET?:string;PLAID_ENVIRONMENT?:string};
type Connection={feed:string;access_token:string;account_id:string};
type Transaction={transaction_id:string;account_id:string;date:string;name:string;merchant_name?:string|null;amount:number;pending:boolean;iso_currency_code:string;personal_finance_category?:{primary?:string}|null};
type SyncPage={added:Transaction[];modified:Transaction[];removed:{transaction_id:string}[];next_cursor:string;has_more:boolean};
async function plaidPost(env:BankEnv,path:string,body:Record<string,unknown>,fetcher:typeof fetch){
 const result=await fetcher(`https://${env.PLAID_ENVIRONMENT}.plaid.com${path}`,{method:'POST',redirect:'manual',
  headers:{'Content-Type':'application/json','Plaid-Version':'2020-09-14'},signal:AbortSignal.timeout(25_000),
  body:JSON.stringify({client_id:env.PLAID_CLIENT_ID,secret:env.PLAID_SECRET,...body})});
 if(result.status>=300&&result.status<400){await result.body?.cancel();throw Error('bank_feed_redirect');}
 const value=await result.json() as Record<string,unknown>&{error_code?:string};
 if(!result.ok)throw Error(value.error_code==='ITEM_LOGIN_REQUIRED'||value.error_code==='TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION'?value.error_code:'bank_feed_unavailable');
 return value;
}
const defaultFetch:typeof fetch=(input,init)=>globalThis.fetch(input,init);
export async function requestBankPage(env:BankEnv,connection:Connection,cursor:string,fetcher:typeof fetch=defaultFetch):Promise<SyncPage>{
 return await plaidPost(env,'/transactions/sync',{access_token:connection.access_token,cursor,count:500},fetcher) as unknown as SyncPage;
}

// ---- Account balance ---------------------------------------------------------
/** Only the two R2 calls this cache needs. */
export type BalanceStore={get(key:string):Promise<{text():Promise<string>}|null>;put(key:string,value:string,options?:{httpMetadata?:{contentType:string}}):Promise<unknown>};
const balanceKey=(feed:string)=>`bank-balances/v1/${feed.toLowerCase()}.json`;
function exactCents(value:unknown):string|null{
 if(value===null||value===undefined)return null;
 if(typeof value!=='number'||!Number.isFinite(value))throw Error('invalid_bank_balance');
 const cents=Math.round(value*100);
 if(!Number.isSafeInteger(cents)||Math.abs(value*100-cents)>0.001)throw Error('invalid_bank_balance');
 return String(cents);
}
const isoTime=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():null;
type PlaidAccount={account_id:string;mask?:string|null;type?:string|null;balances?:{current?:number|null;available?:number|null;limit?:number|null;iso_currency_code?:string|null}};
/** /accounts/get is free and returns the balance from Plaid's last bank update (a real-time read is a paid Plaid product and is not used). */
export async function requestBalance(env:BankEnv,connection:Connection,fetcher:typeof fetch=defaultFetch,now=()=>new Date()):Promise<BankBalance>{
 const body=await plaidPost(env,'/accounts/get',{access_token:connection.access_token,options:{account_ids:[connection.account_id]}},fetcher);
 const account=(Array.isArray(body.accounts)?body.accounts as PlaidAccount[]:[]).find(a=>a.account_id===connection.account_id);
 if(!account?.balances||account.balances.iso_currency_code!=='USD'||typeof account.mask!=='string'||!account.mask)throw Error('invalid_bank_balance');
 const balance={mask:account.mask,type:typeof account.type==='string'?account.type:'other',current_cents:exactCents(account.balances.current),
  available_cents:exactCents(account.balances.available),limit_cents:exactCents(account.balances.limit)};
 if(balance.current_cents===null&&balance.available_cents===null)throw Error('invalid_bank_balance');
 // When Plaid last reached the bank; a failure here only loses the time, never the balance.
 let updated:string|null=null,failed:string|null=null;
 try{const item=await plaidPost(env,'/item/get',{access_token:connection.access_token},fetcher) as {status?:{transactions?:{last_successful_update?:unknown;last_failed_update?:unknown}|null}|null};
  updated=isoTime(item.status?.transactions?.last_successful_update);failed=isoTime(item.status?.transactions?.last_failed_update);}catch{/* The check time is shown instead. */}
 return {...balance,bank_updated_at:updated,bank_failed_at:failed,checked_at:now().toISOString()};
}
/**
 * The balance for the account the caller was just allowed to read. The feed table is closed to the API,
 * so the saved balance is matched by the bank's last digits, and only when exactly one account has them
 * and every configured connection already has a saved balance. Anything unclear shows no balance.
 */
export async function readBalance(env:BankEnv,store:BalanceStore|undefined,mask:string|null|undefined):Promise<BankBalance|null>{
 if(!store||!mask||!env.PLAID_PERSONAL_CONNECTIONS)return null;
 try{
  const connections=JSON.parse(env.PLAID_PERSONAL_CONNECTIONS) as Connection[];
  if(!Array.isArray(connections)||!connections.length||connections.length>10)return null;
  const saved=await Promise.all(connections.map(async c=>{
   if(typeof c?.feed!=='string'||!/^[0-9a-f-]{36}$/i.test(c.feed))return null;
   const object=await store.get(balanceKey(c.feed));return object?parseBalance(JSON.parse(await object.text())):null;}));
  if(saved.some(b=>!b))return null;
  const matches=saved.filter(b=>b!.mask===mask);
  return matches.length===1?matches[0]:null;
 }catch{return null;}
}
export type BankRow={id:string;paid_on:string;name:string;cents:string;pending:boolean;category:string;currency:string};
export function bankRow(t:Transaction):BankRow {
 if(!t.transaction_id||!/^\d{4}-\d{2}-\d{2}$/.test(t.date)||t.iso_currency_code!=='USD'||!Number.isFinite(t.amount))throw Error('invalid_bank_feed');
 const cents=Math.round(t.amount*100);
 if(!Number.isSafeInteger(cents)||Math.abs(t.amount*100-cents)>0.001)throw Error('invalid_bank_feed');
 // Plaid positive amounts are outflows; Nestwise signed amounts are inflows.
 return {id:t.transaction_id,paid_on:t.date,name:(t.merchant_name||t.name).slice(0,300),cents:String(-cents),pending:t.pending,
  category:t.personal_finance_category?.primary||'OTHER',currency:'USD'};
}
export async function collectBankChanges(cursor:string,account:string,call:(cursor:string)=>Promise<SyncPage>){
 // A pagination mutation invalidates the entire batch, never a committed partial page.
 for(let attempt=0;attempt<3;attempt++){
  let next=cursor;const rows=new Map<string,BankRow>(),removed=new Set<string>();
  try{
   for(let page=0;page<100;page++){
    const result=await call(next);
    for(const t of result.removed){rows.delete(t.transaction_id);removed.add(t.transaction_id);}
    for(const t of [...result.added,...result.modified]){
     if(t.account_id!==account)continue;
     removed.delete(t.transaction_id);rows.set(t.transaction_id,bankRow(t));
    }
    if(typeof result.next_cursor!=='string'||typeof result.has_more!=='boolean')throw Error('invalid_bank_feed');
    next=result.next_cursor;
    if(!result.has_more)return {cursor:next,rows:[...rows.values()],removed:[...removed]};
   }
   throw Error('bank_feed_page_limit');
  }catch(error){if(!(error instanceof Error)||error.message!=='TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION'||attempt===2)throw error;}
 }
 throw Error('bank_feed_unavailable');
}
export async function syncPersonalBanks(env:BankEnv){
 if(!env.PLAID_PERSONAL_CONNECTIONS||!env.PLAID_CLIENT_ID||!env.PLAID_SECRET||!env.NESTWISE_DATABASE_URL)return;
 if(!['production','sandbox'].includes(env.PLAID_ENVIRONMENT||''))throw Error('bank_configuration');
 const connections:Connection[]=JSON.parse(env.PLAID_PERSONAL_CONNECTIONS);
 if(!Array.isArray(connections)||connections.length>10)throw Error('bank_configuration');
 const sql=neon(env.NESTWISE_DATABASE_URL);
 for(const connection of connections){
  if(!/^[0-9a-f-]{36}$/i.test(connection.feed)||!connection.access_token||!connection.account_id)throw Error('bank_configuration');
  const lease=crypto.randomUUID();
  const claim=(await sql`SELECT nestwise.claim_bank_feed(${connection.feed}::uuid,${lease}::uuid) result`)[0].result;
  if(!claim)continue;
  try{
   const changes=await collectBankChanges(claim.cursor,connection.account_id,cursor=>requestBankPage(env,connection,cursor));
   await sql`SELECT nestwise.apply_bank_feed(${connection.feed}::uuid,${lease}::uuid,${claim.cursor},${changes.cursor},${JSON.stringify(changes.rows)}::jsonb,${JSON.stringify(changes.removed)}::jsonb,NULL)`;
   await saveBalance(env,connection);
  }catch(error){
   const code=error instanceof Error&&error.message==='ITEM_LOGIN_REQUIRED'?'ITEM_LOGIN_REQUIRED':'bank_feed_unavailable';
   await sql`SELECT nestwise.apply_bank_feed(${connection.feed}::uuid,${lease}::uuid,${claim.cursor},NULL,'[]'::jsonb,'[]'::jsonb,${code})`;
  }
 }
}
/** A balance that cannot be read keeps the last saved one and never stops the transactions. */
export async function saveBalance(env:BankEnv,connection:Connection,fetcher:typeof fetch=defaultFetch){
 const store=env.STATEMENTS as BalanceStore|undefined;if(!store)return false;
 try{const balance=await requestBalance(env,connection,fetcher);
  await store.put(balanceKey(connection.feed),JSON.stringify(balance),{httpMetadata:{contentType:'application/json'}});return true;}
 catch{return false;}
}

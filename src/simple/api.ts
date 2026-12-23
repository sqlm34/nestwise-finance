import {useEffect,useEffectEvent,useState,useSyncExternalStore} from 'react';
import {authenticatedFetch,authenticatedPost,authenticatedUpload} from '../auth/client';
import {coalesceRead} from '../domain/screen-refresh';
import {onForegroundRefresh} from '../foreground-refresh';
import {useScreenRefresh} from '../screen-refresh';
import {parseReport,type Report} from '../domain/accountant-report';
import {defaultJournalFilters} from '../domain/journal-filters';
import {historyParams,parseHistoryPage} from '../domain/journal-history';
import {accountPath,mergeInbox,type InboxRow,type Place,type StoredReceipt,type Transport} from '../domain/simple-receipt';
import {addDays,loadFeed,personalRows,type FeedRow,type MoneyRow,type PersonalExpense} from '../domain/simple-finance';
import type {JournalTransaction} from '../domain/journal';
import type {Period} from '../domain/period-insights';
import type {MoneyAccount} from './accounts';
import {parseBalance,type BankBalance} from '../domain/bank-balance';

export class ApiError extends Error{constructor(readonly status:number,code:string){super(code);}}
async function checked(response:Response){
  if(response.ok)return response;
  let code='temporarily_unavailable';
  try{const value=await response.json();if(typeof value?.error==='string')code=value.error;}catch{/* The status is enough. */}
  throw new ApiError(response.status,code);
}
export const get=async(path:string,signal?:AbortSignal):Promise<unknown>=>(await checked(await authenticatedFetch(path,signal))).json();
export const post=async(path:string,body:unknown,timeout?:number):Promise<unknown>=>(await checked(await authenticatedPost(path,body,undefined,timeout))).json();
export const bytes=async(path:string)=>new Uint8Array(await (await checked(await authenticatedFetch(path))).arrayBuffer());
export const upload=async(path:string,data:Uint8Array):Promise<unknown>=>(await checked(await authenticatedUpload(path,data,'application/octet-stream'))).json();
export const transport:Transport={get:path=>get(path),post:(path,body)=>post(path,body),bytes,upload};

// Last good answers keep tabs instant. Memory only, and cleared with the session.
const cache=new Map<string,unknown>();
export function clearCache(){cache.clear();}
// After a saved change every open list reads again; a read that started earlier is dropped.
let version=0;const watchers=new Set<()=>void>();
export function refreshAll(){version++;watchers.forEach(watch=>watch());}
const watch=(listener:()=>void)=>{watchers.add(listener);return()=>{watchers.delete(listener);};};
export function useResource<T>(key:string|null,load:(signal:AbortSignal)=>Promise<T>,onExpired:()=>void){
  const [state,setState]=useState<{key:string;data?:T;error:string}|null>(null);
  const subscribe=useScreenRefresh(),current=useSyncExternalStore(watch,()=>version,()=>version),run=useEffectEvent(load),expired=useEffectEvent(onExpired);
  useEffect(()=>{
    if(!key)return;
    const controller=new AbortController();let active=true;
    const read=coalesceRead(async()=>{
      try{const data=await run(controller.signal);if(!active)return;
        cache.delete(key);cache.set(key,data);if(cache.size>60)cache.delete(cache.keys().next().value!);setState({key,data,error:''});
      }catch(error){
        if(!active)return;if(error instanceof ApiError&&error.status===401){expired();return;}
        const code=error instanceof ApiError?error.message:'offline';
        setState(old=>({key,data:old?.key===key?old.data:cache.get(key) as T|undefined,error:code}));
      }
    });
    void read();const unsubscribe=subscribe?.(read),stop=onForegroundRefresh(()=>void read(),60_000);
    return()=>{active=false;unsubscribe?.();stop();controller.abort();};
  },[key,subscribe,current]);
  const mine=state&&state.key===key?state:null,data=mine?.data??(key?cache.get(key) as T|undefined:undefined);
  return {data,error:mine?.error??'',loading:!!key&&data===undefined&&!mine?.error};
}

export async function loadReport(place:Place,period:Period,signal?:AbortSignal):Promise<Report>{
  const report=parseReport(await get(`${accountPath(place)}/reports?${new URLSearchParams(period)}`,signal));
  if(report.data.workspace!==place.workspace||report.data.account!==place.account||report.data.from!==period.from||report.data.to!==period.to)throw new Error('invalid_report');
  return report;
}
export async function loadJournal(place:Place,period:Period,signal:AbortSignal|undefined,limit:number):Promise<JournalTransaction[]>{
  const rows:JournalTransaction[]=[];let cursor:string|null=null;
  for(let page=0;page<limit;page++){
    const value=parseHistoryPage(await get(`${accountPath(place)}/journal${historyParams({...defaultJournalFilters,...period,basis:'paid'},cursor)}`,signal));
    rows.push(...value.entries);cursor=value.next_cursor;if(!cursor)return rows;
  }
  return rows;
}
export type Connection={institution:string;name:string;mask:string;enabled:boolean;checked_at:string|null;changed_at:string|null;error:string|null};
type Feed={connection:Connection|null;rows:FeedRow[];count?:number;balance?:BankBalance|null};
export async function readFeed(place:Place,period:Period,signal?:AbortSignal):Promise<Feed>{
  return loadFeed(period,async p=>{
    const value=await get(`${accountPath(place)}/bank-feed?${new URLSearchParams(p)}`,signal) as Feed;
    if(!Array.isArray(value.rows)||value.rows.some(r=>typeof r.cents!=='string'||!/^-?\d+$/.test(r.cents)||typeof r.name!=='string'||r.currency!=='USD'))throw new Error('invalid_bank_feed');
    return {...value,balance:parseBalance(value.balance),rows:value.rows.map(r=>({...r,paid_on:r.paid_on.slice(0,10)}))};
  });
}
const expenses=(place:Place,signal?:AbortSignal)=>get(`${accountPath(place)}/personal-expenses`,signal) as Promise<PersonalExpense[]>;
export type PersonalData={account:string;connection:Connection|null;balance:BankBalance|null;rows:MoneyRow[]};
/** A week on both sides lets a receipt meet its bank row across a month boundary. */
export async function loadPersonal(account:MoneyAccount,period:Period,signal?:AbortSignal):Promise<PersonalData>{
  const wide={from:addDays(period.from,-7),to:addDays(period.to,7)},bank=account.kind==='personal';
  const [feed,journal,saved]=await Promise.all([bank?readFeed(account,wide,signal):{connection:null,rows:[]},loadJournal(account,wide,signal,50),bank?expenses(account,signal):[]]);
  return {account:account.account,connection:feed.connection,balance:('balance' in feed?feed.balance:null)??null,rows:personalRows(account.account,feed.rows,journal,saved)};
}
export type Inbox={rows:InboxRow[];usedBank:string[]};
export async function loadInbox(accounts:MoneyAccount[],signal?:AbortSignal):Promise<Inbox>{
  const usedBank:string[]=[];
  const lists=await Promise.all(accounts.map(async account=>{
    const rows:StoredReceipt[]=[];let before='';
    // An account holds at most 1,000 originals, so every receipt is listed.
    for(let page=0;page<11;page++){
      const values=await get(`${accountPath(account)}/receipts${before?`?before=${before}`:''}`,signal) as StoredReceipt[];
      if(!Array.isArray(values))throw new Error('invalid_receipt');rows.push(...values);if(values.length<100)break;before=values[values.length-1].hash;
    }
    const saved=new Map((account.kind==='personal'?await expenses(account,signal):[]).map(e=>[e.hash,e]));
    saved.forEach(e=>{if(e.bank_id)usedBank.push(e.bank_id);});
    return rows.map((row):InboxRow=>{const expense=saved.get(row.hash);
      return {...row,workspace:account.workspace,account:account.account,kind:account.kind,posted:!!row.operation_id||!!expense,categories:expense?expense.classification?.categories??expense.item_categories:null,
        business:account.kind==='business'||!!expense?.classification&&BigInt((expense.classification as unknown as {business_cents:string|number}).business_cents??0)>0n};});
  }));
  return {rows:mergeInbox(lists.flat()),usedBank};
}

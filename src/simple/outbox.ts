import {useEffect,useEffectEvent,useState} from 'react';
import {apiURL} from '../auth/client';
import {deliverQueuedReceipt} from '../domain/receipt-queue';
import {accountPath,type StoredReceipt} from '../domain/simple-receipt';
import {isForeground,onForegroundRefresh} from '../foreground-refresh';
import {receiptQueueStore} from '../storage/receipt-queue';
import {get,refreshAll,upload} from './api';
import type {MoneyAccount} from './accounts';

let running:Promise<number>|null=null;
/** Sends every photo stored on this device. A photo is removed only after both archives confirm it. */
async function deliver(user:string,accounts:MoneyAccount[]){
  let left=0,sent=false;
  for(const account of accounts){
    const scope={origin:apiURL,user,workspace:account.workspace,account:account.account};
    for(const row of await receiptQueueStore.list(scope)){
      const path=`${accountPath(account)}/receipts/${row.hash}`;
      try{await deliverQueuedReceipt(row,async file=>{await upload(path+'/original',file.bytes);const [saved]=await get(path) as StoredReceipt[];return saved??{hash:'',archived:false};},receiptQueueStore);sent=true;}catch{left++;}
    }
  }
  if(sent)refreshAll();
  return left;
}
export function useOutbox(user:string|null,accounts:MoneyAccount[]){
  const [left,setLeft]=useState(0),[failed,setFailed]=useState(false);
  const run=useEffectEvent(()=>{if(!user)return;const next=running??=deliver(user,accounts.filter(a=>a.writable)).finally(()=>{running=null;});void next.then(n=>{setLeft(n);setFailed(false);}).catch(()=>setFailed(true));});
  const key=user+accounts.map(a=>a.account).join();
  useEffect(()=>{if(isForeground())run();return onForegroundRefresh(()=>run(),30_000);},[key]);
  return {left,failed};
}

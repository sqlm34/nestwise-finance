import {classifyReceipt,completeAbsentCharges,isBusinessCategory,type ReceiptCategory,type ReceiptClassification} from './receipt-classification';
import {personalCategories} from './personal-documents';
import {parseReceipt,type ReceiptData} from './receipt';
import {sameReceiptData} from './receipt-review';
import {addDays,dayDistance,type FeedRow} from './simple-finance';

export type Place={workspace:string;account:string};
export type StoredReceipt={hash:string;mime:string;archived:boolean;created_at:string;operation_id:string|null;review:{id:string;revision:number;data:ReceiptData}|null};
export type InboxRow=StoredReceipt&Place&{kind:'business'|'personal'|'family';posted:boolean;business:boolean;
  /** Saved categories per item, when the app knows them (personal expenses). */
  categories?:(string|null)[]|null};
export const samePlace=(a:Place,b:Place)=>a.account===b.account&&a.workspace===b.workspace;

/** The same photo may be stored in two accounts after routing. Prefer the saved expense, then the newest copy. */
export function mergeInbox(rows:InboxRow[]):InboxRow[]{
  const result=new Map<string,InboxRow>();
  for(const row of rows){
    const old=result.get(row.hash);
    if(!old||Number(row.posted)>Number(old.posted)||row.posted===old.posted&&(Number(!!row.review)>Number(!!old.review)||!!row.review===!!old.review&&row.created_at>old.created_at))result.set(row.hash,row);
  }
  return [...result.values()].sort((a,b)=>a.created_at<b.created_at?1:a.created_at>b.created_at?-1:a.hash<b.hash?-1:1);
}
export function isComplete(data:ReceiptData){try{parseReceipt(data,true);return data.items.some(i=>BigInt(i.cents!)>0n);}catch{return false;}}
/**
 * Apply the three facts the owner sees: store, date and total. Printed items stay
 * when they still add up; otherwise the whole purchase becomes one line that keeps
 * the printed names. Earlier recognized versions remain in the receipt history.
 */
export function applyFacts(source:ReceiptData,facts:{supplier:string;date:string;total:string}):ReceiptData{
  const next=completeAbsentCharges({...source,supplier:facts.supplier.trim(),date:facts.date,total_cents:facts.total});
  if(isComplete(next))return parseReceipt(next,true);
  const names=source.items.map(i=>i.description).filter(Boolean).join(', ').slice(0,300).trim();
  return parseReceipt({...next,items:[{description:names||facts.supplier.trim(),cents:facts.total}],tax_cents:'0',tip_cents:'0',shipping_cents:'0',discount_cents:'0'},true);
}
export type BankMatch=Place&{row:FeedRow};
/**
 * The bank withdrawal for this receipt: exact amount, within a week, not used by
 * another receipt. A pending hold already tells which account paid.
 */
export function bankMatch(data:ReceiptData,feeds:(Place&{rows:FeedRow[]})[],used:Set<string>):BankMatch|null{
  if(!data.total_cents||!data.date)return null;
  const word=data.supplier.toLowerCase().match(/[a-zа-яё0-9]{3,}/)?.[0];
  const found=feeds.flatMap(f=>f.rows.filter(r=>!used.has(r.id)&&BigInt(r.cents)===-BigInt(data.total_cents!)&&Math.abs(dayDistance(data.date,r.paid_on))<=7)
    .map(row=>({workspace:f.workspace,account:f.account,row,named:!!word&&row.name.toLowerCase().includes(word),distance:Math.abs(dayDistance(data.date,row.paid_on))})));
  found.sort((a,b)=>Number(a.row.pending)-Number(b.row.pending)||Number(b.named)-Number(a.named)||a.distance-b.distance);
  const [best,next]=found;
  // Two equally good withdrawals: do not guess for the owner.
  if(!best||next&&next.row.pending===best.row.pending&&next.named===best.named&&next.distance===best.distance)return null;
  return {workspace:best.workspace,account:best.account,row:best.row};
}
export type SavePlan={target:Place;mode:'business'|'personal';bank:string|null};
/**
 * Where the expense is recorded. A card or withdrawal that belongs to a personal
 * account keeps the payment there and shares only the business items with the
 * business report; everything else for the business goes straight to its account.
 */
export function planReceipt(input:{categories:ReceiptCategory[];route:Place|null;match:BankMatch|null;business:Place|null;personal:Place|null;isPersonal:(place:Place)=>boolean}):SavePlan{
  const {categories,route,match,business,personal,isPersonal}=input;
  const some=categories.some(isBusinessCategory),all=categories.length>0&&categories.every(isBusinessCategory);
  if(!categories.length||some&&!business)throw new Error('receipt_category_required');
  if(route&&!isPersonal(route)){
    if(!all)throw new Error('receipt_business_card');
    return {target:route,mode:'business',bank:null};
  }
  const paid=match&&(!route||samePlace(match,route))?match:null;
  if(paid)return {target:{workspace:paid.workspace,account:paid.account},mode:'personal',bank:paid.row.pending?null:paid.row.id};
  if(route)return {target:route,mode:'personal',bank:null};
  if(all)return {target:business!,mode:'business',bank:null};
  if(!personal)throw new Error('receipt_personal_account_missing');
  return {target:personal,mode:'personal',bank:null};
}

export interface Transport{
  get(path:string):Promise<unknown>;
  post(path:string,body:unknown):Promise<unknown>;
  bytes(path:string):Promise<Uint8Array>;
  upload(path:string,bytes:Uint8Array):Promise<unknown>;
}
export const accountPath=(p:Place)=>`/v1/user/workspaces/${p.workspace}/accounts/${p.account}`;
export type CommandIds={review:string;posting:string;classification:string};
type Payment={command:string;paid_on:string};
async function stored(t:Transport,place:Place,hash:string){return (await t.get(`${accountPath(place)}/receipts/${hash}`) as StoredReceipt[])[0] as StoredReceipt|undefined;}
export async function classify(t:Transport,place:Place,hash:string,review:string,categories:ReceiptCategory[],business:Place|null,id:string){
  const path=`${accountPath(place)}/receipts/${hash}/classification`,some=categories.some(isBusinessCategory);
  const current=(await t.get(path) as {classification:ReceiptClassification|null}).classification;
  const target=some?business:null;
  if(current&&current.review_id===review&&JSON.stringify(current.categories)===JSON.stringify(categories)&&current.business_account===(target?.account??null))return;
  if(!current&&!some)return;
  await t.post(path,{id,expected:current?.revision??0,review,categories,business_workspace:target?.workspace??null,business_account:target?.account??null});
}
/**
 * Every step is safe to repeat with the same ids after a lost connection: uploads
 * are addressed by content and the database treats a repeated id as the same command.
 */
export async function saveReceipt(t:Transport,input:{hash:string;home:Place;plan:SavePlan;data:ReceiptData;categories:ReceiptCategory[];business:Place|null;ids:CommandIds}):Promise<'saved'|'already'>{
  const {hash,home,plan,categories,business,ids}=input,base=accountPath(plan.target),data=parseReceipt(input.data,true);
  if(categories.length!==data.items.length)throw new Error('receipt_category_required');
  let row=await stored(t,plan.target,hash);
  if(!row?.archived){
    await t.upload(`${base}/receipts/${hash}/original`,await t.bytes(`${accountPath(home)}/receipts/${hash}/original`));
    row=await stored(t,plan.target,hash);if(!row?.archived)throw new Error('receipt_archive_unconfirmed');
  }
  if(plan.mode==='business'){if(row.operation_id)return row.operation_id===ids.posting?'saved':'already';}
  else{const payment=await t.get(`${base}/personal-expenses/${hash}`) as Payment|null;if(payment)return payment.command===ids.posting?'saved':'already';}
  let review=row.review?.id;
  if(!row.review||!sameReceiptData(row.review.data,data)){
    await t.post(`${base}/receipts/${hash}/review`,{id:ids.review,expected:row.review?.revision??0,data});review=ids.review;
  }
  if(plan.mode==='business'){
    // The printed date decides the period, even when the photo was taken months later.
    await t.post(`${base}/receipts/${hash}/post`,{review,operation:ids.posting,paid_on:data.date,allocations:classifyReceipt(data,categories).allocations});
    return 'saved';
  }
  await classify(t,plan.target,hash,review!,categories,business,ids.classification);
  const own=categories.map(c=>c&&personalCategories.some(p=>p.id===c)?c:'other');
  await t.post(`${base}/personal-expenses/${hash}`,{id:ids.posting,review,paid_on:data.date,bank_id:plan.bank,categories:own,extra:own[0]});
  return 'saved';
}
/** Dates around a receipt that are enough to find its withdrawal. */
export const matchWindow=(date:string)=>({from:addDays(date,-7),to:addDays(date,7)});

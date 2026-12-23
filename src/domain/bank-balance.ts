/** What the bank last told Plaid about one account. Amounts are exact cents as text. */
export type BankBalance={mask:string;type:string;current_cents:string|null;available_cents:string|null;limit_cents:string|null;bank_updated_at:string|null;checked_at:string;
  /** When Plaid last failed to reach the bank. */
  bank_failed_at?:string|null;
  /** Card payments the bank has not settled yet (negative cents), added by the server from the account's own pending rows. */
  pending_out_cents?:string|null};
const time=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value));
const cents=(value:unknown)=>value===null||typeof value==='string'&&/^-?\d{1,16}$/.test(value);
export function parseBalance(value:unknown):BankBalance|null{
  if(!value||typeof value!=='object')return null;
  const v=value as Record<string,unknown>;
  if(typeof v.mask!=='string'||!v.mask||typeof v.type!=='string'||!cents(v.current_cents)||!cents(v.available_cents)||!cents(v.limit_cents)
    ||v.current_cents===null&&v.available_cents===null||!time(v.checked_at)||v.bank_updated_at!==null&&!time(v.bank_updated_at))return null;
  const failed=v.bank_failed_at===undefined||v.bank_failed_at===null?null:time(v.bank_failed_at)?v.bank_failed_at as string:null;
  const pending=v.pending_out_cents===undefined||v.pending_out_cents===null?null:cents(v.pending_out_cents)&&BigInt(v.pending_out_cents as string)<=0n?v.pending_out_cents as string:null;
  return {mask:v.mask,type:v.type,current_cents:v.current_cents as string|null,available_cents:v.available_cents as string|null,limit_cents:v.limit_cents as string|null,
    bank_updated_at:v.bank_updated_at as string|null,checked_at:v.checked_at as string,bank_failed_at:failed,pending_out_cents:pending};
}
export type BalanceView={kind:'money'|'card';main:bigint;mainLabel:'available'|'balance'|'owed';other:{label:'onAccount'|'cardAvailable';cents:bigint}|null;asOf:string;stale:boolean;failing:boolean};
/** Plaid reaches most banks one to four times a day; more than 30 hours without it means the bank link is behind. */
export const STALE_AFTER_MS=30*60*60*1000;
/**
 * The figure a bank app puts first. A bank account shows the money that can be spent now; a card shows what is owed on it.
 * Plaid's cached "available" is often only a copy of the balance, without payments the bank is still holding.
 * When it gives no separate figure, those held payments are taken off the balance, as the bank does. With neither,
 * the figure is called the balance, never "available".
 */
export function balanceView(balance:BankBalance,now=Date.now()):BalanceView{
  const current=balance.current_cents===null?null:BigInt(balance.current_cents),available=balance.available_cents===null?null:BigInt(balance.available_cents);
  const asOf=balance.bank_updated_at??balance.checked_at,stale=now-Date.parse(asOf)>STALE_AFTER_MS;
  // Plaid tried the bank after its last good update and failed.
  const failing=!!balance.bank_failed_at&&!!balance.bank_updated_at&&Date.parse(balance.bank_failed_at)>Date.parse(balance.bank_updated_at);
  if(balance.type==='credit'||balance.type==='loan'){
    const owed=current??0n;
    return {kind:'card',main:owed,mainLabel:'owed',other:balance.type==='credit'&&available!==null?{label:'cardAvailable',cents:available}:null,asOf,stale,failing};
  }
  const held=balance.pending_out_cents?BigInt(balance.pending_out_cents):0n;
  if(current!==null&&(available===null||available===current)){
    if(held<0n)return {kind:'money',main:current+held,mainLabel:'available',other:{label:'onAccount',cents:current},asOf,stale,failing};
    return {kind:'money',main:current,mainLabel:available===null?'balance':'available',other:null,asOf,stale,failing};
  }
  if(available===null)return {kind:'money',main:current!,mainLabel:'balance',other:null,asOf,stale,failing};
  return {kind:'money',main:available,mainLabel:'available',other:current!==null&&current!==available?{label:'onAccount',cents:current}:null,asOf,stale,failing};
}
/** Sum of the account's unsettled payments out, as negative cents. Pending money in is not spendable yet, so it is left out. */
export function pendingOut(rows:{cents:string;pending:boolean}[]){
  return rows.reduce((sum,r)=>r.pending&&/^-\d+$/.test(r.cents)?sum+BigInt(r.cents):sum,0n);
}

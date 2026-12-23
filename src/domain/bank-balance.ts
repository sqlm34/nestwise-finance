/** What the bank last told Plaid about one account. Amounts are exact cents as text. */
export type BankBalance={mask:string;type:string;current_cents:string|null;available_cents:string|null;limit_cents:string|null;bank_updated_at:string|null;checked_at:string};
const time=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value));
const cents=(value:unknown)=>value===null||typeof value==='string'&&/^-?\d{1,16}$/.test(value);
export function parseBalance(value:unknown):BankBalance|null{
  if(!value||typeof value!=='object')return null;
  const v=value as Record<string,unknown>;
  if(typeof v.mask!=='string'||!v.mask||typeof v.type!=='string'||!cents(v.current_cents)||!cents(v.available_cents)||!cents(v.limit_cents)
    ||v.current_cents===null&&v.available_cents===null||!time(v.checked_at)||v.bank_updated_at!==null&&!time(v.bank_updated_at))return null;
  return {mask:v.mask,type:v.type,current_cents:v.current_cents as string|null,available_cents:v.available_cents as string|null,limit_cents:v.limit_cents as string|null,
    bank_updated_at:v.bank_updated_at as string|null,checked_at:v.checked_at as string};
}
export type BalanceView={kind:'money'|'card';main:bigint;mainLabel:'available'|'balance'|'owed';other:{label:'onAccount'|'cardAvailable';cents:bigint}|null;asOf:string};
/**
 * The figure a bank app puts first. A bank account shows the money that can be spent now
 * (or the balance when the bank gives no such figure); a card shows what is owed on it.
 */
export function balanceView(balance:BankBalance):BalanceView{
  const current=balance.current_cents===null?null:BigInt(balance.current_cents),available=balance.available_cents===null?null:BigInt(balance.available_cents);
  const asOf=balance.bank_updated_at??balance.checked_at;
  if(balance.type==='credit'||balance.type==='loan'){
    const owed=current??0n;
    return {kind:'card',main:owed,mainLabel:'owed',other:balance.type==='credit'&&available!==null?{label:'cardAvailable',cents:available}:null,asOf};
  }
  if(available===null)return {kind:'money',main:current!,mainLabel:'balance',other:null,asOf};
  return {kind:'money',main:available,mainLabel:'available',other:current!==null&&current!==available?{label:'onAccount',cents:current}:null,asOf};
}

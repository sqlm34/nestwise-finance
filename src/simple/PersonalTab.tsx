import React,{useState} from 'react';
import {Text,View} from 'react-native';
import {JournalDetail} from '../components/JournalDetail';
import {categoryTitle,dayTitle,dollars,markTransfers,personalView,topBuckets,type MoneyRow} from '../domain/simple-finance';
import {localShortDateTime,localToday} from '../domain/local-time';
import {balanceView} from '../domain/bank-balance';
import {ApiError,loadInbox,loadPersonal,useResource,type PersonalData} from './api';
import type {MoneyAccount} from './accounts';
import type {InboxRow} from '../domain/simple-receipt';
import {loadProblem} from './BusinessTab';
import {Attention,Bars,BigButton,Chip,Chips,Empty,Group,Line,Flow,Loading,Panel,PeriodBar,Problem,Sheet,tone,type,usePeriod} from './kit';

/** One bank that does not answer must not hide the others, and must not look like a zero. */
export async function loadAllPersonal(accounts:MoneyAccount[],period:{from:string;to:string},signal?:AbortSignal){
  const results=await Promise.allSettled(accounts.map(a=>loadPersonal(a,period,signal)));
  const errors=results.flatMap(r=>r.status==='rejected'?[r.reason as unknown]:[]);
  const denied=errors.find(e=>e instanceof ApiError&&e.status===401);
  if(denied||accounts.length&&errors.length===accounts.length)throw denied??errors[0];
  return {data:results.flatMap(r=>r.status==='fulfilled'?[r.value]:[]),failed:accounts.filter((_,i)=>results[i].status==='rejected').map(a=>a.account)};
}
/** The money on one account as the bank shows it, not a sum of this month's rows. */
function AccountBalance({account,data,ru,big}:{account:MoneyAccount;data:PersonalData|undefined;ru:boolean;big:boolean}){
  const locale=ru?'ru':'en',view=data?.balance?balanceView(data.balance):null;
  const note=!data?(ru?'Загружаем':'Loading'):!data.connection?(ru?'Банк не подключён, поэтому баланса нет. Здесь только записи вручную и по чекам.':'No bank is linked, so there is no balance. Only entries by hand and from receipts.')
    :!view?(ru?'Баланс появится после следующего обновления банка.':'The balance appears after the next bank update.'):'';
  const label=view?.mainLabel==='owed'?(ru?'Долг по карте':'Owed on the card'):view?.mainLabel==='available'?(ru?'Доступно сейчас':'Available now'):(ru?'Баланс':'Balance');
  const other=view?.other?view.other.label==='onAccount'?`${ru?'На счёте':'On the account'} ${dollars(view.other.cents)}${ru?', часть операций ещё ждёт банк':', some transactions are still pending'}`
    :`${ru?'Ещё можно потратить':'Still available'} ${dollars(view.other.cents)}`:'';
  const amount=view?(view.kind==='card'?dollars(view.main<0n?-view.main:view.main):dollars(view.main)):'';
  return <View accessible accessibilityLabel={[account.name,view?`${label}: ${amount}`:note].join('. ')} style={{gap:2}}>
    <Text style={{fontSize:14,color:tone.soft}}>{account.name}{view?` · ${label}`:''}</Text>
    {view?<Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={big?type.big:{fontSize:24,fontWeight:'800',letterSpacing:-0.6,fontVariant:['tabular-nums'],color:view.kind==='card'?tone.ink:view.main<0n?tone.red:tone.ink}}>{amount}</Text>
      :<Text style={type.small}>{note}</Text>}
    {!!other&&<Text style={type.small}>{other}</Text>}
    {view&&<Text style={[type.small,view.stale||view.failing?{color:tone.amber,fontWeight:'600'}:null]}>{ru?'По данным банка на':'Per the bank as of'} {localShortDateTime(view.asOf,locale)}{view.failing?(ru?'. Последняя попытка получить данные из банка не удалась, сумма может быть старой.':'. The last try to get data from the bank failed, the amount may be out of date.'):view.stale?(ru?'. Банк давно не присылал новых данных, сумма может быть старой.':'. The bank has not sent new data for a while, the amount may be out of date.'):''}</Text>}
  </View>;
}
export function PersonalTab({accounts,all,ru,onReceipt,onExpired}:{accounts:MoneyAccount[];all:MoneyAccount[];ru:boolean;onReceipt:(row:InboxRow)=>void;onExpired:()=>void}){
  const time=usePeriod('month'),[chosen,setChosen]=useState<string|null>(null),[limit,setLimit]=useState(60),[open,setOpen]=useState<{row:MoneyRow;transaction:string}|null>(null);
  const {period}=time,loaded=useResource(`personal:${accounts.map(a=>a.account).join()}:${period.from}:${period.to}`,signal=>loadAllPersonal(accounts,period,signal),onExpired);
  const inbox=useResource('inbox',signal=>loadInbox(all,signal),onExpired),today=localToday();
  const name=(id:string)=>accounts.find(a=>a.account===id)?.name??'';
  // The balance does not depend on the month, so it stays on screen while another month loads.
  const [kept,setKept]=useState<{from:unknown;map:Map<string,PersonalData>}>({from:null,map:new Map()});
  if(loaded.data&&kept.from!==loaded.data){const map=new Map(kept.map);loaded.data.data.forEach(d=>map.set(d.account,d));setKept({from:loaded.data,map});}
  // Transfers are paired across every account before one account is selected.
  const marked=markTransfers((loaded.data?.data??[]).flatMap(a=>a.rows));
  const one=accounts.length===1?accounts[0].account:chosen;
  const view=personalView((one?marked.filter(r=>r.account===one).map(r=>({...r})):marked),period);
  const failed=(loaded.data?.failed??[]).filter(id=>!one||id===one),shown=view.rows.slice(0,limit),days=[...new Set(shown.map(r=>r.date))];
  const press=(row:MoneyRow)=>{const receipt=row.receipt&&inbox.data?.rows.find(r=>r.hash===row.receipt);if(receipt){onReceipt(receipt);return;}if(row.transaction)setOpen({row,transaction:row.transaction});};
  return <>
    {accounts.length>1&&<Chips><Chip label={ru?'Все счета':'All accounts'} selected={!chosen} onPress={()=>setChosen(null)}/>{accounts.map(a=><Chip key={a.account} label={a.name} selected={chosen===a.account} onPress={()=>setChosen(a.account)}/>)}</Chips>}
    {(()=>{const list=accounts.filter(a=>!one||a.account===one);
      return <Panel><Text accessibilityRole="header" style={type.h2}>{ru?'Деньги на счетах сейчас':'Money in the accounts now'}</Text>
        {list.map((a,i)=><View key={a.account} style={i?{borderTopWidth:1,borderColor:tone.line,paddingTop:12}:undefined}><AccountBalance account={a} data={kept.map.get(a.account)} ru={ru} big={list.length===1}/></View>)}</Panel>;})()}
    <PeriodBar value={time} ru={ru}/>
    {!!loaded.error&&<Problem text={loadProblem(loaded.error,ru)}/>}
    {failed.length>0&&<Problem text={`${ru?'Не загрузились счета, итог неполный':'Some accounts did not load, the total is incomplete'}: ${failed.map(name).join(', ')}`}/>}
    {loaded.loading&&<Loading label={ru?'Загружаем':'Loading'}/>}
    {loaded.data&&<>
      <Flow ru={ru} income={view.income} expense={view.expense} incomeNote={ru?'пришло на счета за период':'money into the accounts in this period'} expenseNote={ru?'покупки и платежи за период':'purchases and payments in this period'}/>
      {(view.transfers>0||view.pending>0)&&<Text style={type.small}>{[view.transfers?(ru?`Переводы между своими счетами (${view.transfers}) не входят в итог.`:`Transfers between own accounts (${view.transfers}) are not in the total.`):'',view.pending?(ru?`Ожидают банк: ${view.pending} — в итог войдут после подтверждения.`:`Pending: ${view.pending} — counted once the bank confirms.`):''].filter(Boolean).join(' ')}</Text>}
      {view.buckets.length>0&&<Bars ru={ru} title={ru?'На что ушли деньги':'Where the money went'} buckets={topBuckets(view.buckets,8)}/>}
      {!view.rows.length&&<Empty text={ru?'За этот период записей нет.':'Nothing in this period.'}/>}
      {days.map(day=>{const list=shown.filter(r=>r.date===day);return <View key={day} style={{gap:6}}><Text style={type.small}>{dayTitle(day,today,ru)}</Text><Group>{list.map((row,i)=>{
        const kind=row.pending?(ru?'Ожидает банк':'Pending'):row.transfer?(ru?'Перевод между счетами':'Transfer'):row.cents>0n?(ru?'Приход':'Income'):row.parts.map(p=>categoryTitle(p.id,ru)).join(', ');
        return <Line key={row.key} title={row.name||(ru?'Без названия':'No name')} note={[kind,!one&&accounts.length>1?name(row.account):''].filter(Boolean).join(' · ')} noteColor={row.pending?tone.amber:tone.soft} amount={dollars(row.cents,true)}
          color={row.pending||row.transfer?tone.soft:row.cents>0n?tone.greenText:tone.ink} last={i===list.length-1} onPress={row.receipt||row.transaction?()=>press(row):undefined}/>;})}</Group></View>;})}
      {view.rows.length>limit&&<BigButton kind="plain" label={ru?`Показать ещё (${view.rows.length-limit})`:`Show more (${view.rows.length-limit})`} onPress={()=>setLimit(n=>n+100)}/>}
      {loaded.data.data.filter(a=>!one||a.account===one).map(a=>a.connection&&(a.connection.error||!a.connection.enabled)?<Attention key={a.account} text={`${name(a.account)}: ${ru?'банк не обновляется, данные могут быть неполными':'the bank is not updating, data may be incomplete'}`}/>:null)}
    </>}
    {open&&<Sheet title={open.row.name||(ru?'Операция':'Transaction')} closeLabel={ru?'Закрыть':'Close'} onClose={()=>setOpen(null)}><JournalDetail key={open.transaction} workspace={accounts.find(a=>a.account===open.row.account)!.workspace} account={open.row.account} transaction={open.transaction} name={name(open.row.account)} currency="USD" onClose={()=>setOpen(null)} onOpen={transaction=>setOpen({...open,transaction})} onSessionExpired={onExpired}/></Sheet>}
  </>;
}

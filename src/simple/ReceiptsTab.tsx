import React,{useEffect,useState} from 'react';
import {Text,View} from 'react-native';
import {dayTitle,dollars,inPeriod} from '../domain/simple-finance';
import {localToday} from '../domain/local-time';
import type {InboxRow} from '../domain/simple-receipt';
import {loadInbox,useResource} from './api';
import type {MoneyAccount} from './accounts';
import {hiddenReceipts} from './ReceiptSheet';
import {loadProblem} from './BusinessTab';
import {Attention,BigButton,Empty,Field,Group,Line,Loading,Panel,PeriodBar,Problem,type,usePeriod} from './kit';

export function ReceiptsTab({accounts,user,ru,waitingHere,queueFailed,onOpen,onFile,canAdd,onExpired}:{accounts:MoneyAccount[];user:string;ru:boolean;waitingHere:number;queueFailed:boolean;onOpen:(row:InboxRow)=>void;onFile:()=>void;canAdd:boolean;onExpired:()=>void}){
  const inbox=useResource('inbox',signal=>loadInbox(accounts,signal),onExpired),time=usePeriod('month'),[hidden,setHidden]=useState<string[]>([]),[limit,setLimit]=useState(30),[query,setQuery]=useState(''),[search,setSearch]=useState(false),today=localToday();
  useEffect(()=>{let active=true;void hiddenReceipts(user).then(v=>{if(active)setHidden(v);});return()=>{active=false;};},[user,inbox.data]);
  const all=inbox.data?.rows??[],waiting=all.filter(r=>!r.posted&&!hidden.includes(r.hash));
  const month=all.filter(r=>r.posted&&r.review&&r.review.data.date>=time.period.from&&r.review.data.date<=time.period.to);
  const total=month.reduce((n,r)=>n+BigInt(r.review!.data.total_cents??'0'),0n),work=month.filter(r=>r.business).length;
  const words=query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  // Receipts that need the owner come first; everything else is newest first.
  const rows=[...waiting,...all.filter(r=>!waiting.includes(r))].filter(r=>{const d=r.review?.data,text=[d?.supplier,d?.date,d?.total_cents?dollars(d.total_cents):'',...(d?.items.map(i=>i.description)??[])].join(' ').toLocaleLowerCase();return words.every(w=>text.includes(w));});
  return <>
    <PeriodBar value={time} ru={ru} both={false}/>
    {!!inbox.error&&<Problem text={loadProblem(inbox.error,ru)}/>}
    {queueFailed&&<Problem text={ru?'Не удалось прочитать фото, сохранённые на этом устройстве. Не удаляйте приложение, пока они не отправятся.':'Photos stored on this device could not be read. Keep the app installed until they are sent.'}/>}
    {waitingHere>0&&<Attention text={ru?`Фото ждут отправки с этого устройства: ${waitingHere}. Отправим сами, когда будет связь.`:`Photos waiting on this device: ${waitingHere}. They will be sent when you are online.`}/>}
    {inbox.loading&&<Loading label={ru?'Загружаем':'Loading'}/>}
    {inbox.data&&<>
      <Panel><View><Text style={type.small}>{ru?'Расход по чекам':'Spent on receipts'} {inPeriod('month',time.period,ru)}</Text><Text style={type.big}>{dollars(total)}</Text><Text style={type.small}>{ru?`Чеков: ${month.length} · для бизнеса: ${work}`:`Receipts: ${month.length} · business: ${work}`}</Text></View></Panel>
      {waiting.length>0&&<Attention text={ru?`Чеков ждёт проверки: ${waiting.length} — открыть`:`Receipts to check: ${waiting.length} — open`} onPress={()=>onOpen(waiting[0])}/>}
      <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}><Text accessibilityRole="header" style={type.h2}>{ru?'Все чеки':'All receipts'}</Text><BigButton kind="link" label={search?(ru?'Скрыть поиск':'Hide search'):(ru?'Найти':'Search')} onPress={()=>{setSearch(v=>!v);setQuery('');}}/></View>
      {search&&<Field label={ru?'Магазин, дата, сумма или товар':'Store, date, amount or item'} value={query} onChange={setQuery}/>}
      {!rows.length&&<Empty text={words.length?(ru?'Ничего не нашли.':'Nothing found.'):(ru?'Чеков пока нет. Нажмите зелёную кнопку и сфотографируйте первый.':'No receipts yet. Tap the green button to photograph the first one.')}/>}
      {rows.length>0&&<Group>{rows.slice(0,limit).map((row,i)=>{const data=row.review?.data,open=waiting.includes(row),known=hidden.includes(row.hash)&&!row.posted;
        return <Line key={row.hash} title={data?.supplier||(ru?'Чек без названия':'Untitled receipt')} note={data?.date?dayTitle(data.date,today,ru):(ru?'ещё не прочитан':'not read yet')} amount={data?.total_cents?dollars(data.total_cents):'—'} last={i===Math.min(rows.length,limit)-1}
          badge={open?{text:ru?'Проверить':'Check',amber:true}:known?{text:ru?'Уже в CRM':'In the CRM'}:row.business?{text:ru?'Бизнес':'Business'}:null} onPress={()=>onOpen(row)}/>;})}</Group>}
      {rows.length>limit&&<BigButton kind="plain" label={ru?`Показать ещё (${rows.length-limit})`:`Show more (${rows.length-limit})`} onPress={()=>setLimit(n=>n+60)}/>}
    </>}
    {canAdd&&<BigButton kind="link" label={ru?'Добавить фото или PDF из файлов':'Add a photo or PDF from files'} onPress={onFile}/>}
  </>;
}

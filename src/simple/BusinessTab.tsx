import React,{useState} from 'react';
import {Text,View} from 'react-native';
import {randomUUID} from 'expo-crypto';
import {JournalDetail} from '../components/JournalDetail';
import {businessView,categoryTitle,dayTitle,dollars,inPeriod,quickBusinessCategories,shiftPeriod,topBuckets,type BusinessRow} from '../domain/simple-finance';
import {localToday} from '../domain/local-time';
import {accountPath} from '../domain/simple-receipt';
import type {InboxRow} from '../domain/simple-receipt';
import type {ReportLine} from '../domain/accountant-report';
import {ApiError,get,loadInbox,loadJournal,loadReport,post,refreshAll,useResource} from './api';
import type {MoneyAccount} from './accounts';
import {Attention,BigButton,CategoryPicker,Chip,Chips,Empty,Group,Line,Loading,PeriodBar,Problem,Sheet,Summary,tone,type,usePeriod} from './kit';

export function loadProblem(error:string,ru:boolean){
  if(error==='offline')return ru?'Нет связи. Показаны последние загруженные данные, если они есть.':'No connection. The last loaded data is shown if available.';
  if(error==='report_too_large'||error==='report_limit')return ru?'За этот период слишком много операций. Выберите месяц.':'Too many transactions in this period. Choose a month.';
  return ru?'Не удалось обновить данные. Попробуем ещё раз автоматически.':'Could not refresh. We will retry automatically.';
}
/** One tap on a category saves it. Earlier choices stay in the server history. */
export function CategorySheet({place,line,day,name,left,ru,onClose,onSaved,onExpired}:{place:MoneyAccount;line:ReportLine;day:string;name:string;left?:number;ru:boolean;onClose:()=>void;onSaved:()=>void;onExpired:()=>void}){
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[command,setCommand]=useState<{category:string;id:string}|null>(null),[detail,setDetail]=useState<string|null>(null);
  // What the owner wrote when adding it by hand is the best reminder of what it was.
  const written=useResource(line.source_order.startsWith('manual:')?`note:${line.transaction_id}`:null,async signal=>(await get(`/v1/user/workspaces/${line.source_workspace}/accounts/${line.source_account}/journal/${line.transaction_id}`,signal) as {manual?:{note?:string}}).manual?.note??'',onExpired);
  const current=line.mapping?.allocations.length===1?line.mapping.allocations[0].category:line.mapping?'mixed':line.code==='parts_cost'?'tax_01':line.code==='fees'?'tax_07':null;
  async function pick(category:string){
    if(busy)return;setBusy(true);setError('');
    const next=command?.category===category?command:{category,id:randomUUID()};setCommand(next);
    try{await post(`${accountPath(place)}/reports/mappings`,{id:next.id,transaction:line.transaction_id,line:line.line,expected_revision:line.mapping_revision,allocations:[{category,cents:line.report_cents}]});refreshAll();onSaved();}
    catch(e){if(e instanceof ApiError&&e.status===401){onExpired();return;}
      setError(e instanceof ApiError&&e.status===409?(ru?'Запись уже изменилась. Закройте окно и откройте её снова.':'This record has changed. Close and open it again.'):(ru?'Не сохранилось. Нажмите категорию ещё раз.':'Not saved. Tap the category again.'));}
    finally{setBusy(false);}
  }
  return <Sheet title={name} onClose={onClose} closeLabel={ru?'Закрыть':'Close'}>
    <View><Text style={type.big}>{dollars(line.report_cents)}</Text><Text style={type.small}>{dayTitle(day,localToday(),ru)}{left?` · ${ru?'осталось разобрать':'left to sort'}: ${left}`:''}</Text>{!!written.data&&<Text style={type.body}>{written.data}</Text>}</View>
    <Text style={type.h2}>{ru?'На что потрачено?':'What was it for?'}</Text>
    {!!error&&<Problem text={error}/>}
    <CategoryPicker key={line.transaction_id+line.line} all options={quickBusinessCategories} selected={current} disabled={busy} onPick={id=>void pick(id)} ru={ru}/>
    {detail?<JournalDetail key={detail} workspace={line.source_workspace} account={line.source_account} transaction={detail} name={place.name} currency="USD" onClose={()=>setDetail(null)} onOpen={setDetail} onSessionExpired={onExpired}/>:<BigButton kind="link" label={ru?'Подробности записи':'Record details'} onPress={()=>setDetail(line.transaction_id)}/>}
  </Sheet>;
}
type Open={kind:'category';row:BusinessRow}|{kind:'detail';row:BusinessRow;transaction:string};
export function BusinessTab({accounts,all,ru,onReceipt,onReceipts,onEvents,onExpired}:{accounts:MoneyAccount[];all:MoneyAccount[];ru:boolean;onReceipt:(row:InboxRow)=>void;onReceipts:()=>void;onEvents:(place:MoneyAccount)=>void;onExpired:()=>void}){
  const time=usePeriod('month'),[chosen,setChosen]=useState(accounts[0].account),[filter,setFilter]=useState<'all'|'income'|'expense'>('all'),[limit,setLimit]=useState(60),[open,setOpen]=useState<Open|null>(null);
  const place=accounts.find(a=>a.account===chosen)??accounts[0],{period,kind}=time,key=`${place.account}:${period.from}:${period.to}`;
  const report=useResource(`report:${key}`,signal=>loadReport(place,period,signal),onExpired);
  const before=shiftPeriod(kind,period,-1),past=useResource(`report:${place.account}:${before.from}:${before.to}`,signal=>loadReport(place,before,signal),onExpired);
  const names=useResource(`journal:${key}`,signal=>loadJournal(place,period,signal,kind==='year'?20:5),onExpired);
  const inbox=useResource('inbox',signal=>loadInbox(all,signal),onExpired);
  const view=report.data?businessView(report.data):null,previous=past.data?businessView(past.data):null,today=localToday();
  const people=new Map((names.data??[]).map(row=>[row.id,row.customer_name]));
  const receipts=new Map((inbox.data?.rows??[]).filter(r=>r.operation_id).map(r=>[r.operation_id!,r]));
  const rows=(view?.rows??[]).filter(r=>filter==='all'||(filter==='income')===(r.kind==='income'||r.kind==='refund'));
  const manual=(row:BusinessRow)=>!!row.line?.source_order.startsWith('manual:');
  const title=(row:BusinessRow)=>row.receipt?.supplier||(row.line&&(receipts.get(row.line.source_id)?.review?.data.supplier||people.get(row.line.transaction_id)))||(manual(row)?(row.kind==='income'?(ru?'Поступление':'Money received'):categoryTitle(row.category,ru)):(ru?'Клиент из CRM':'CRM customer'));
  const note=(row:BusinessRow)=>{const from=row.receipt||row.line&&receipts.has(row.line.source_id)?(ru?'по чеку':'from a receipt'):manual(row)?(ru?'вручную':'added by hand'):(ru?'из CRM':'from CRM');
    return row.kind==='income'?`${ru?'Приход':'Income'} · ${from}`:row.kind==='refund'?`${ru?'Возврат клиенту':'Customer refund'} · ${from}`:`${ru?'Расход':'Expense'} · ${categoryTitle(row.category,ru)} · ${from}`;};
  const icon=(row:BusinessRow)=>row.kind==='income'?{text:'+',bg:tone.pale,color:tone.greenText}:row.kind==='refund'?{text:'↩',bg:'#f6e6ee',color:'#861b4a'}:row.kind==='parts'?{text:ru?'З':'P',bg:tone.amberBg,color:tone.amber}:{text:'−',bg:'#f1f4f2',color:tone.soft};
  function press(row:BusinessRow){
    if(row.receipt){const found=inbox.data?.rows.find(r=>r.hash===row.receipt!.hash);if(found){onReceipt(found);return;}return;}
    if(!row.line)return;
    if(place.writable&&row.kind!=='income'&&row.kind!=='refund'&&!row.line.owner_link)setOpen({kind:'category',row});else setOpen({kind:'detail',row,transaction:row.line.transaction_id});
  }
  const queue=view?.uncategorized??[],waiting=report.data?Number(report.data.data.exceptions.waiting)+Number(report.data.data.exceptions.needs_review)+Number(report.data.data.exceptions.missing_paid_date):0;
  const shown=rows.slice(0,limit),days=[...new Set(shown.map(r=>r.date))];
  return <>
    {accounts.length>1&&<Chips>{accounts.map(a=><Chip key={a.account} label={a.name} selected={a.account===place.account} onPress={()=>setChosen(a.account)}/>)}</Chips>}
    <PeriodBar value={time} ru={ru}/>
    {!!report.error&&<Problem text={loadProblem(report.error,ru)}/>}
    {report.loading&&<Loading label={ru?'Загружаем':'Loading'}/>}
    {view&&<>
      <Summary ru={ru} net={view.net} income={view.income} expense={view.expense} buckets={topBuckets(view.buckets,4)}
        hint={previous?`${ru?'Итог':'Balance'} ${inPeriod(kind,before,ru)}: ${dollars(previous.net)}`:undefined}
        incomeNote={view.refunds?`${ru?'за вычетом возвратов':'after refunds of'} ${dollars(view.refunds)}`:(ru?'оплаты клиентов из CRM':'customer payments from CRM')} expenseNote={ru?'запчасти, бензин и другое':'parts, fuel and other costs'}/>
      {place.writable&&queue.length>0&&<Attention text={ru?`Расходов без категории: ${queue.length} — разобрать`:`Expenses without a category: ${queue.length} — sort`} onPress={()=>{const row=view.rows.find(r=>r.line===queue[0]||r.line?.transaction_id===queue[0].transaction_id&&r.line.line===queue[0].line);if(row)setOpen({kind:'category',row});}}/>}
      {view.pendingReceipts>0&&<Attention text={ru?`Чеков ещё не в расходах: ${view.pendingReceipts} — открыть`:`Receipts not counted yet: ${view.pendingReceipts} — open`} onPress={onReceipts}/>}
      {waiting>0&&<Attention text={ru?`Записей CRM не вошло в итог: ${waiting} — посмотреть`:`CRM records not in the total: ${waiting} — view`} onPress={()=>onEvents(place)}/>}
      <Chips>{(['all','income','expense'] as const).map(f=><Chip key={f} selected={filter===f} onPress={()=>{setFilter(f);setLimit(60);}} label={f==='all'?(ru?'Все':'All'):f==='income'?(ru?'Приход':'Income'):(ru?'Расход':'Expenses')}/>)}</Chips>
      {!rows.length&&<Empty text={ru?'За этот период записей нет.':'Nothing in this period.'}/>}
      {days.map(day=>{const list=shown.filter(r=>r.date===day);return <View key={day} style={{gap:6}}><Text style={type.small}>{dayTitle(day,today,ru)}</Text>
        <Group>{list.map((row,i)=><Line key={row.key} title={title(row)} note={note(row)} amount={dollars(row.cents,true)} color={row.cents>0n?tone.greenText:row.kind==='refund'?'#861b4a':tone.ink} icon={icon(row)} last={i===list.length-1} onPress={()=>press(row)}/>)}</Group></View>;})}
      {rows.length>limit&&<BigButton kind="plain" label={ru?`Показать ещё (${rows.length-limit})`:`Show more (${rows.length-limit})`} onPress={()=>setLimit(n=>n+100)}/>}
    </>}
    {open?.kind==='category'&&open.row.line&&<CategorySheet place={place} line={open.row.line} day={open.row.date} name={title(open.row)} ru={ru} onClose={()=>setOpen(null)} onExpired={onExpired} onSaved={()=>setOpen(null)}/>}
    {open?.kind==='detail'&&<Sheet title={title(open.row)} closeLabel={ru?'Закрыть':'Close'} onClose={()=>setOpen(null)}><JournalDetail key={open.transaction} workspace={open.row.line!.source_workspace} account={open.row.line!.source_account} transaction={open.transaction} name={place.name} currency="USD" onClose={()=>setOpen(null)} onOpen={transaction=>setOpen({...open,transaction})} onSessionExpired={onExpired}/></Sheet>}
  </>;
}

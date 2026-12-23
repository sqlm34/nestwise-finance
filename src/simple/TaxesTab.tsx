import React,{useRef,useState} from 'react';
import {Text,View} from 'react-native';
import {randomUUID} from 'expo-crypto';
import {parseReport} from '../domain/accountant-report';
import {businessView,categoryTitle,dollars,withCrmDefaults} from '../domain/simple-finance';
import {accountPath} from '../domain/simple-receipt';
import {exportReport} from '../report-export';
import {ApiError,get,loadReport,post,useResource} from './api';
import type {MoneyAccount} from './accounts';
import {CategorySheet,loadProblem} from './BusinessTab';
import {Attention,Bars,BigButton,Chip,Chips,Empty,Loading,PeriodBar,Problem,tone,type,usePeriod} from './kit';

export function TaxesTab({accounts,ru,onReceipts,onArchive,onEvents,onExpired}:{accounts:MoneyAccount[];ru:boolean;onReceipts:()=>void;onArchive:(place:MoneyAccount)=>void;onEvents:(place:MoneyAccount)=>void;onExpired:()=>void}){
  const time=usePeriod('year'),[chosen,setChosen]=useState(accounts[0].account),[done,setDone]=useState<string[]>([]),[sorting,setSorting]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const place=accounts.find(a=>a.account===chosen)??accounts[0],{period}=time,year=period.from.slice(0,4),lock=useRef(false);
  const report=useResource(`report:${place.account}:${period.from}:${period.to}`,signal=>loadReport(place,period,signal),onExpired);
  const view=report.data?businessView(report.data):null,queue=(view?.uncategorized??[]).filter(l=>!done.includes(l.transaction_id+':'+l.line));
  const missing=report.data?Number(report.data.data.exceptions.waiting)+Number(report.data.data.exceptions.needs_review)+Number(report.data.data.exceptions.missing_paid_date):0;
  /** The file always matches a saved copy of the numbers, so it can be reopened later. */
  async function download(format:'pdf'|'csv'){
    if(lock.current)return;lock.current=true;setBusy(true);setError('');
    const base=`${accountPath(place)}/reports/snapshots`;
    try{
      for(let attempt=0;;attempt++){
        const live=await loadReport(place,period),saved=await get(base) as {id:string;hash:string;from:string;to:string}[];
        let id=saved.find(s=>s.hash===live.hash&&s.from.slice(0,10)===period.from&&s.to.slice(0,10)===period.to)?.id;
        if(!id&&!place.writable)throw new Error('read_only');
        if(!id)try{id=(await post(base,{id:randomUUID(),...period,hash:live.hash}) as {id:string}).id;}
          catch(e){if(attempt===0&&e instanceof ApiError&&e.message==='report_conflict')continue;throw e;}
        await exportReport(withCrmDefaults(parseReport(await get(`${base}/${id}`))),format);return;
      }
    }catch(e){
      if(e instanceof ApiError&&e.status===401){onExpired();return;}
      const code=e instanceof Error?e.message:'';
      setError(code==='report_limit'?(ru?'Достигнут предел: 100 сохранённых отчётов. Откройте один из прежних в «Настройки → История и архив → Подробный налоговый отчёт».':'The limit of 100 saved reports is reached. Open an earlier one in Settings → History → Detailed tax report.')
        :code==='read_only'?(ru?'Отчёт может сохранить владелец или бухгалтер.':'Only the owner or accountant can save a report.')
        :(ru?'Отчёт не открылся. Проверьте связь и нажмите ещё раз.':'The report did not open. Check the connection and tap again.'));
    }finally{lock.current=false;setBusy(false);}
  }
  const line=queue[0];
  return <>
    {accounts.length>1&&<Chips>{accounts.map(a=><Chip key={a.account} label={a.name} selected={a.account===place.account} onPress={()=>setChosen(a.account)}/>)}</Chips>}
    <PeriodBar value={time} ru={ru} both={false}/>
    {!!report.error&&<Problem text={loadProblem(report.error,ru)}/>}{!!error&&<Problem text={error}/>}
    {report.loading&&<Loading label={ru?'Считаем год':'Calculating the year'}/>}
    {view&&<>
      <View style={{backgroundColor:tone.green,borderRadius:20,padding:20,gap:14}}>
        <View><Text style={{color:'#e4f3ea',fontSize:14}}>{ru?`Итог бизнеса за ${year} год`:`Business balance for ${year}`}</Text><Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[type.big,{color:'#fff'}]}>{dollars(view.net)}</Text></View>
        <View style={{gap:6}}>{([[ru?'Приход':'Income',view.income],[ru?'Расход':'Expenses',-view.expense]] as const).map(([label,value])=><View key={label} style={{flexDirection:'row',justifyContent:'space-between'}}><Text style={{color:'#fff',fontSize:15}}>{label}</Text><Text style={{color:'#fff',fontSize:15,fontWeight:'700',fontVariant:['tabular-nums']}}>{dollars(value)}</Text></View>)}</View>
        <BigButton kind="plain" busy={busy} label={ru?'Скачать PDF для бухгалтера':'Download PDF for the accountant'} onPress={()=>void download('pdf')}/>
      </View>
      {place.writable&&queue.length>0&&<Attention text={ru?`Расходов без категории: ${queue.length} — разобрать`:`Expenses without a category: ${queue.length} — sort`} onPress={()=>setSorting(true)}/>}
      {view.pendingReceipts>0&&<Attention text={ru?`Чеков ещё не в отчёте: ${view.pendingReceipts} — открыть`:`Receipts not in the report yet: ${view.pendingReceipts} — open`} onPress={onReceipts}/>}
      {missing>0&&<Attention text={ru?`Записей CRM не вошло в отчёт: ${missing} — посмотреть`:`CRM records not in the report: ${missing} — view`} onPress={()=>onEvents(place)}/>}
      {view.buckets.length?<Bars ru={ru} title={ru?'Расходы по категориям':'Expenses by category'} buckets={view.buckets}/>:<Empty text={ru?'Расходов за этот год пока нет.':'No expenses this year yet.'}/>}
      <Text style={type.small}>{ru?'Оплаты из CRM сразу идут в приход, запчасти из CRM — в «Запчасти». Поменять категорию можно в «Бизнес», нажав на расход. Это учёт, а не расчёт налога: вычеты определяет бухгалтер.':'CRM payments go to income and CRM parts to Parts automatically. Tap an expense in Business to change it. This is bookkeeping, not a tax calculation: your accountant decides deductions.'}</Text>
      <BigButton kind="link" busy={busy} label={ru?'Скачать таблицу CSV':'Download CSV table'} onPress={()=>void download('csv')}/>
      <BigButton kind="link" label={ru?'Прежние отчёты':'Earlier reports'} onPress={()=>onArchive(place)}/>
    </>}
    {sorting&&line&&<CategorySheet key={line.transaction_id+':'+line.line} place={place} line={line} day={view?.rows.find(r=>r.line?.transaction_id===line.transaction_id&&r.line.line===line.line)?.date??line.paid_at.slice(0,10)} name={categoryTitle(null,ru)} left={queue.length} ru={ru} onExpired={onExpired} onClose={()=>setSorting(false)} onSaved={()=>{if(queue.length<2)setSorting(false);setDone(d=>[...d,line.transaction_id+':'+line.line]);}}/>}
  </>;
}

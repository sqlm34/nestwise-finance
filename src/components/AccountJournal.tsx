import {useScreenRefresh} from '../screen-refresh';
import React,{useEffect,useState} from 'react';
import {useBackStep} from '../back-navigation';
import {ActivityIndicator,Pressable,StyleSheet,Text,TextInput,View} from 'react-native';
import {Card,Button,Notice,SearchField,styles,colors} from './ui';
import {useApp} from '../state';
import {journalCodes,journalMoney,type JournalCode,type JournalTransaction} from '../domain/journal';
import {defaultJournalFilters,type JournalFilters} from '../domain/journal-filters';
import {historyParams,parseHistoryPage,validateHistoryFilters,type HistoryPage} from '../domain/journal-history';
import {authenticatedFetch} from '../auth/client';
import type {MessageKey} from '../i18n';
import {JournalDetail} from './JournalDetail';
import {transactionLabel,transactionPerson,transactionAmount,paymentCorrectionLabel,isCustomerRefund} from '../domain/transaction-label';
import {onForegroundRefresh} from '../foreground-refresh';
import {recordJournalChange} from '../domain/journal-change';
import {OrderPartsResult} from './OrderPartsResult';
const labels:Record<JournalCode,MessageKey>={
  clearing:'journalClearing',receipts:'journalReceipts',refunds:'journalRefunds',
  parts_cost:'journalPartsCost',parts_payable:'journalPartsPayable',fees:'journalFees',expenses:'journalExpenses',transfers:'journalTransfers',
};
type HistoryRequest={filters:JournalFilters;cursors:(string|null)[];revision:number};
export function AccountJournal({name,currency,workspace,account,onSessionExpired,initialFilters=defaultJournalFilters,compact=false,onViewAll}:{
  name:string;currency:string;workspace:string;account:string;onSessionExpired:()=>void;
  initialFilters?:JournalFilters;
  compact?:boolean;onViewAll?:()=>void;
}) {
  const {t,locale}=useApp();
  const [showFilters,setShowFilters]=useState(false);
  const [filters,setFilters]=useState(initialFilters);
  const [selectedTransaction,setSelectedTransaction]=useState<string|null>(null);
  const [request,setRequest]=useState<HistoryRequest>({filters:initialFilters,cursors:[null],revision:0});
  const [result,setResult]=useState<{request:HistoryRequest;page:HistoryPage|null;error:MessageKey|null}|null>(null);
  const busy=result?.request!==request;
  const page=busy?null:result?.page;
  const error=busy?null:result?.error;
  const filterError=validateHistoryFilters(filters);
  const dirty=JSON.stringify(filters)!==JSON.stringify(request.filters);
  useBackStep(showFilters&&!selectedTransaction,()=>setShowFilters(false),20);
  const subscribe=useScreenRefresh();
  useEffect(()=>{
    const controller=new AbortController();let active=true;
    const read=async(silent=false)=>{

      try {
        const response=await authenticatedFetch(`/v1/user/workspaces/${workspace}/accounts/${account}/journal${
          historyParams(request.filters,request.cursors.at(-1)!)}`,controller.signal);
        if(!active)return;
        if(response.status===401){onSessionExpired();return;}
        if(!response.ok){
          if(silent&&response.status>=500){setResult(current=>current?.request===request?{...current,error:'journalUnavailable'}:current);return;}
          setResult({request,page:null,error:response.status===404?'journalAccessLost':response.status===400?'journalRestart':'journalUnavailable'});
          return;
        }
        const loaded=parseHistoryPage(await response.json());
        if(active){setResult({request,page:loaded,error:null});recordJournalChange(workspace,account,loaded.entries.map(row=>`${row.id}:${row.source_event_id}`).join('|'));}
      } catch {
        if(active)setResult(current=>silent?(current?.request===request?{...current,error:'journalUnavailable'}:current):{request,page:null,error:'journalUnavailable'});
      }
    };
    let pending:Promise<void>|undefined;
    const load=(silent=false)=>pending??=read(silent).finally(()=>{pending=undefined;});
    const unsubscribe=subscribe?.(()=>load(true));
    void load();
    // Keep the current cursor and filters; do not jump back while browsing history.
    const stop=onForegroundRefresh(()=>{void load(true);});
    return ()=>{active=false;unsubscribe?.();stop();controller.abort();};
  },[workspace,account,request,onSessionExpired,subscribe]);
  const restart=(next:JournalFilters)=>setRequest(current=>({filters:next,cursors:[null],revision:current.revision+1}));
  const emptyFiltered=!!(request.filters.query||request.filters.from||request.filters.to||request.filters.code!=='all');
  if(selectedTransaction)return <JournalDetail key={selectedTransaction} workspace={workspace} account={account}
    transaction={selectedTransaction} currency={currency} name={name} onOpen={setSelectedTransaction} onSessionExpired={onSessionExpired}
    onClose={()=>{setSelectedTransaction(null);setRequest(current=>({...current,revision:current.revision+1}));}}/>;
  if(compact)return <Card>
    <View style={styles.between}><Text style={styles.h2}>{locale==='ru'?'Операции':'Transactions'}</Text>{onViewAll&&<Button label={t('viewAll')} onPress={onViewAll}/>}</View>
    {busy&&<ActivityIndicator color={colors.green} accessibilityLabel={t('authLoading')}/>}
    {error&&<Notice error text={t(error)}/>}
    {page?.entries.length===0&&<Text style={styles.muted}>{t('journalNoMatches')}</Text>}
    <View style={{flexDirection:'row',justifyContent:'space-between',padding:10,backgroundColor:'#f8faf9'}}><Text style={styles.label}>{locale==='ru'?'ОПЕРАЦИЯ / КЛИЕНТ':'TRANSACTION / CUSTOMER'}</Text><Text style={styles.label}>{locale==='ru'?'СУММА':'AMOUNT'}</Text></View>
    {page?.entries.slice(0,5).map(row=><JournalRow key={row.id} row={row} locale={locale} currency={currency}
      unpaid={t('journalNotPaid')} compact onOpen={setSelectedTransaction}/>)}
    <Text style={[styles.muted,{fontSize:11}]}>{locale==='ru'?'Плюс — деньги пришли, минус — деньги ушли.':'Plus means money received; minus means money spent.'}</Text>
  </Card>;
  return <Card>
    <View style={styles.between}><Text accessibilityRole="header" style={styles.h2}>{t('journalTitle')}</Text>
      <Button label={t('journalRefresh')} disabled={busy} onPress={()=>restart(request.filters)}/></View>
    <Text style={styles.text}>{name} · {currency}</Text>
    <Button label={locale==='ru'?'Поиск и фильтры':'Search and filters'} selected={showFilters} onPress={()=>setShowFilters(value=>!value)}/>
    {showFilters&&<View style={{gap:12}}>
    <Text style={styles.muted}>{t('journalScope')}</Text>
    <Text style={styles.muted}>{t('journalFilterScope')}</Text>
    <SearchField value={filters.query} onChange={query=>setFilters(current=>({...current,query}))} placeholder={t('journalSearch')}/>
    <View style={styles.row}>
      <Button label={locale==='ru'?'По дате события':'By event date'} selected={filters.basis!=='paid'} onPress={()=>setFilters(current=>({...current,basis:'event'}))}/>
      <Button label={locale==='ru'?'По дате оплаты':'By payment date'} selected={filters.basis==='paid'} onPress={()=>setFilters(current=>({...current,basis:'paid'}))}/>
    </View>
    <Text style={styles.text}>{filters.basis==='paid'?(locale==='ru'?'Дата фактической оплаты (UTC). Операции без даты оплаты исключены.':'Actual payment date (UTC). Transactions without a payment date are excluded.'):t('journalDateRange')}</Text>
    <View style={styles.row}>
      <View style={{flexGrow:1,gap:4}}><Text style={styles.muted}>{t('journalFrom')}</Text>
        <TextInput accessibilityLabel={t('journalFrom')} placeholder="YYYY-MM-DD" value={filters.from} maxLength={10}
          autoCorrect={false} style={styles.input} onChangeText={from=>setFilters(current=>({...current,from}))}/></View>
      <View style={{flexGrow:1,gap:4}}><Text style={styles.muted}>{t('journalTo')}</Text>
        <TextInput accessibilityLabel={t('journalTo')} placeholder="YYYY-MM-DD" value={filters.to} maxLength={10}
          autoCorrect={false} style={styles.input} onChangeText={to=>setFilters(current=>({...current,to}))}/></View>
    </View>
    <Text style={styles.text}>{t('journalCodeFilter')}</Text>
    <View style={styles.row}>
      <Button label={t('allTypes')} selected={filters.code==='all'} onPress={()=>setFilters(current=>({...current,code:'all'}))}/>
      {journalCodes.map(code=><Button key={code} label={t(labels[code])} selected={filters.code===code}
        onPress={()=>setFilters(current=>({...current,code}))}/>)}
    </View>
    <View style={styles.row}>
      {(['newest','oldest'] as const).map(order=><Button key={order} label={t(order)} selected={filters.order===order}
        onPress={()=>setFilters(current=>({...current,order}))}/>)}
      <Button label={t('journalReset')} disabled={busy} onPress={()=>{setFilters(defaultJournalFilters);restart(defaultJournalFilters);}}/>
      <Button label={t('journalApply')} primary disabled={busy||!!filterError} onPress={()=>restart(filters)}/>
    </View>
    </View>}
    {filterError&&<Notice error text={t(filterError==='invalidDate'?'journalInvalidDate':filterError==='reversedRange'?'journalReversedRange':'journalInvalidQuery')}/>}
    {dirty&&<Notice text={t('journalUnapplied')}/>}
    {error&&<Notice error text={t(error)}/>}
    {busy&&<ActivityIndicator accessibilityLabel={t('authLoading')} color={colors.green}/>}
    {page&&<>
      <Text style={styles.muted}>{t('page')} {request.cursors.length} · {t('journalShown')} {page.entries.length} · {t('journalLimit')}</Text>
      {page.entries.length===0&&<Notice text={t(emptyFiltered?'journalNoMatches':'journalEmpty')}/>}
      <View>
       {page.entries.map(row=><JournalRow key={row.id} row={row} locale={locale} currency={currency}
         unpaid={t('journalNotPaid')} onOpen={setSelectedTransaction}/>)}

      </View>
      <Text style={styles.muted}>{t(page.next_cursor?'journalMore':'journalEnd')}</Text>
    </>}
    <View style={styles.row}>
      <Button label={t('previous')} disabled={busy||request.cursors.length===1}
        onPress={()=>setRequest(current=>({...current,cursors:current.cursors.slice(0,-1)}))}/>
      <Button label={t('next')} disabled={busy||!page?.next_cursor}
        onPress={()=>{if(page?.next_cursor)setRequest(current=>({...current,cursors:[...current.cursors,page.next_cursor]}));}}/>
    </View>
    <Text style={styles.muted}>{t('journalLiveHistory')}</Text>
  </Card>;
}


function JournalRow({row,locale,currency,unpaid,compact=false,onOpen}:{
  row:JournalTransaction;locale:'ru'|'en';currency:string;unpaid:string;compact?:boolean;onOpen:(id:string)=>void;
}) {
  const cash=transactionAmount(row),money=journalMoney(cash.toString(),locale,currency);
  const label=transactionLabel(row,locale),person=transactionPerson(row,locale),correction=paymentCorrectionLabel(row,locale);
  const refund=isCustomerRefund(row);
  return <Pressable accessibilityRole="button"
    accessibilityLabel={[label,person,money,correction].filter(Boolean).join('. ')} onPress={()=>onOpen(row.id)}
    style={[rowStyles.row,compact?rowStyles.compact:rowStyles.full]}>
    <View style={rowStyles.body}>
      <View style={rowStyles.description}>
        <Text style={[styles.text,(!compact||refund)&&rowStyles.bold,refund&&rowStyles.refund]}>{label}</Text>
        <Text style={styles.text}>{person}</Text>
        <Text style={styles.muted}>{row.paid_at?.slice(0,10)??unpaid}</Text>
        {compact&&!correction&&row.order_result&&row.entries.some(e=>e.code==='receipts'&&BigInt(e.cents)<0n)&&<OrderPartsResult value={row.order_result}/>}
      </View>
      <Text style={[styles.text,rowStyles.amount,{color:correction||cash<0n?colors.red:colors.green}]}>{cash>0n?'+':''}{money.replace(/ USD$/,'')}</Text>
      {correction&&<View pointerEvents="none" accessible={false} style={rowStyles.strike}/>}
    </View>
    {correction&&<Text style={rowStyles.correction}>{correction}</Text>}
  </Pressable>;
}

const rowStyles=StyleSheet.create({
  row:{borderColor:colors.line,gap:4},
  compact:{paddingVertical:12,borderTopWidth:1},
  full:{paddingVertical:16,borderBottomWidth:1},
  body:{position:'relative',flexDirection:'row',alignItems:'center',gap:10},
  description:{flex:1,gap:3},
  bold:{fontWeight:'600'},
  refund:{color:colors.refund},
  amount:{fontWeight:'700',textAlign:'right',fontVariant:['tabular-nums']},
  strike:{position:'absolute',left:0,right:0,top:'50%',height:2,backgroundColor:colors.red},
  correction:{color:colors.red,fontSize:12,fontWeight:'600'},
});

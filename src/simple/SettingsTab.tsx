import React from 'react';
import {Text,View} from 'react-native';
import {OperationRecovery} from '../components/OperationRecovery';
import {CrmConnectionStatus} from '../components/CrmConnectionStatus';
import {calendarPeriod} from '../domain/simple-finance';
import {localDateTime,localToday} from '../domain/local-time';
import type {Access,Selection} from '../domain/live-navigation';
import {useResource} from './api';
import {loadAllPersonal} from './PersonalTab';
import type {MoneyAccount} from './accounts';
import {BigButton,Chip,Group,Line,tone,type} from './kit';

export type Archive='journal'|'events'|'savedReconciliation'|'reconciliation'|'operations'|'oldReceipts'|'oldReports'|'mapping'|'refunds'|'expenses';
export function SettingsTab({access,accounts,ru,setRussian,onArchive,onPeople,onSignOut,onExpired}:{access:Access;accounts:MoneyAccount[];ru:boolean;setRussian:(ru:boolean)=>void;onArchive:(section:Archive,account?:Selection)=>void;onPeople:(workspace:string|null)=>void;onSignOut:()=>void;onExpired:()=>void}){
  const banks=accounts.filter(a=>a.kind==='personal'&&!a.older),period=calendarPeriod('month',localToday());
  const loaded=useResource(banks.length?`personal:${banks.map(a=>a.account).join()}:${period.from}:${period.to}`:null,signal=>loadAllPersonal(banks,period,signal),onExpired);
  const writable=accounts.filter(a=>a.writable),business=accounts.filter(a=>a.kind==='business'),row=(title:string,note:string,onPress:()=>void,last=false)=><Line key={title} title={title} note={note} amount="›" color={tone.soft} last={last} onPress={onPress}/>;
  const owned=access.workspaces.filter(w=>w.role==='owner');
  const head=(text:string)=><Text accessibilityRole="header" style={type.h2}>{text}</Text>;
  return <>
    {writable.map(a=><OperationRecovery key={a.account} user={access.user.id} workspace={a.workspace} account={a.account} onOpen={()=>onArchive('operations',a)}/>)}
    <View><Text style={type.strong}>{access.user.name}</Text><Text style={type.small}>{access.user.email}</Text></View>
    <View style={{flexDirection:'row',gap:8}}><Chip label="Русский" selected={ru} onPress={()=>setRussian(true)}/><Chip label="English" selected={!ru} onPress={()=>setRussian(false)}/></View>
    {head(ru?'Подключения':'Connections')}
    {business.map(a=><CrmConnectionStatus key={a.account} workspace={a.workspace} account={a.account}/>)}
    {banks.length>0&&<Group>{banks.map((a,i)=>{const c=loaded.data?.data.find(x=>x.account===a.account)?.connection,failed=loaded.data?.failed.includes(a.account)||!!loaded.error&&!loaded.data;
      return <Line key={a.account} title={a.name} note={!loaded.data&&!failed?(ru?'Проверяем…':'Checking…'):failed?(ru?'не удалось проверить':'could not be checked'):!c?(ru?'банк не подключён, записи вручную и по чекам':'no bank connection, entries by hand and receipts'):c.error||!c.enabled?(ru?'банк не обновляется':'the bank is not updating'):c.checked_at?`${ru?'обновлено':'updated'} ${localDateTime(c.checked_at,ru?'ru':'en')}`:(ru?'ждём первое обновление':'waiting for the first update')} noteColor={failed||c?.error?tone.red:tone.soft} amount="" last={i===banks.length-1}/>;})}</Group>}
    {head(ru?'Добавить вручную':'Add by hand')}
    <Group>{writable.length>0&&row(ru?'Добавить операцию':'Add a transaction',ru?'если её нет в CRM, банке и чеках':'when it is not in the CRM, bank or receipts',()=>onArchive('operations'))}{row(ru?'Банковские выписки':'Bank statements',ru?'загрузить файл или посмотреть архив':'upload a file or view the archive',()=>onArchive('reconciliation'),true)}</Group>
    {head(ru?'Люди с доступом':'People with access')}
    <Group>{owned.map(w=>row(w.name,ru?'люди, роли и счета':'people, roles and accounts',()=>onPeople(w.id)))}{row(ru?'Новое пространство':'New space',ru?'отдельный учёт для семьи или дела':'separate books for a family or business',()=>onPeople(null),true)}</Group>
    {head(ru?'История и архив':'History and archive')}
    <Text style={type.small}>{ru?'Всё, что было записано раньше, осталось на месте.':'Everything recorded earlier is still here.'}</Text>
    <Group>{row(ru?'Все операции по счетам':'All transactions by account',ru?'включая прежние счета':'including earlier accounts',()=>onArchive('journal'))}
      {row(ru?'Архив чеков':'Receipt archive',ru?'подробности, оригиналы и прежние версии':'details, originals and earlier versions',()=>onArchive('oldReceipts'))}
      {business.length>0&&row(ru?'Подробный налоговый отчёт':'Detailed tax report',ru?'сохранённые отчёты, запчасти, все категории':'saved reports, parts and all categories',()=>onArchive('oldReports',business[0]))}
      {business.length>0&&row(ru?'События CRM':'CRM events',ru?'что и когда пришло из CRM':'what arrived from the CRM and when',()=>onArchive('events',business[0]))}
      {row(ru?'Сверки с банком':'Bank reconciliations',ru?'сохранённые сверки':'saved reconciliations',()=>onArchive('savedReconciliation'),true)}</Group>
    <BigButton kind="danger" label={ru?'Выйти':'Sign out'} onPress={onSignOut}/>
  </>;
}

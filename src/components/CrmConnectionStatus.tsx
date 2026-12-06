import {useScreenRefresh} from '../screen-refresh';
import {coalesceRead} from '../domain/screen-refresh';
import React,{useEffect,useState} from 'react';
import {Pressable,Text,View} from 'react-native';
import {authenticatedFetch} from '../auth/client';
import {useApp} from '../state';
import {subscribeJournalChanges} from '../domain/journal-change';
import {localDateTime} from '../domain/local-time';
import {onForegroundRefresh} from '../foreground-refresh';
export function CrmConnectionStatus({workspace,account}:{workspace:string;account:string}){
 const {locale}=useApp(),ru=locale==='ru';
 const [revision,setRevision]=useState(0);
 const [result,setResult]=useState<{revision:number;status:{connected:boolean;reason:string;last:string|null}}|null>(null);
 const status=result?.revision===revision?result.status:undefined;
 const subscribe=useScreenRefresh();
  useEffect(()=>{
  const controller=new AbortController();let active=true;
  const read=coalesceRead(async()=>{try{
   const response=await authenticatedFetch(`/v1/user/workspaces/${workspace}/accounts/${account}/crm-status`,controller.signal);
   if(!response.ok)throw new Error();const data=await response.json();
   if(typeof data.connected!=='boolean'||!['ready','disabled','not_connected','key_unavailable'].includes(data.reason)||data.connected!==(data.reason==='ready')||data.last_received_at!==null&&(typeof data.last_received_at!=='string'||!Number.isFinite(Date.parse(data.last_received_at))))throw new Error();
   if(active)setResult({revision,status:{connected:data.connected,reason:data.reason,last:data.last_received_at}});
  }catch{if(active)setResult({revision,status:{connected:false,reason:'unavailable',last:null}});}});void read();const unsubscribe=subscribe?.(read);
  return()=>{active=false;unsubscribe?.();controller.abort();};
 },[workspace,account,revision,subscribe]);
 useEffect(()=>onForegroundRefresh(()=>setRevision(value=>value+1),60000),[]);
 useEffect(()=>subscribeJournalChanges(workspace,account,()=>setRevision(value=>value+1)),[workspace,account]);
 const ready=status?.connected===true,color=!status?'#52645d':ready?'#795610':'#a34242';
 const title=!status?(ru?'Проверяем связь с CRM…':'Checking CRM connection…'):ready?(ru?'Приём из CRM настроен. Полнота не проверена':'Nestwise can receive CRM events. Completeness not verified'):status.reason==='unavailable'?(ru?'Связь с CRM не подтверждена':'CRM connection could not be verified'):(ru?'CRM не подключена':'CRM disconnected');
 return <Pressable accessibilityRole="button" accessibilityLabel={`${title}. ${ru?'Проверить снова':'Check again'}`} onPress={()=>setRevision(value=>value+1)} style={{padding:12,borderRadius:11,borderWidth:1,borderColor:!status?'#dfe9e3':ready?'#ead29a':'#f1caca',backgroundColor:!status?'#f4f7f5':ready?'#fdf4df':'#fceeee',gap:5}}>
  <View style={{flexDirection:'row',alignItems:'center',gap:8}}><View style={{width:8,height:8,borderRadius:4,backgroundColor:color}}/><Text accessibilityLiveRegion="polite" style={{fontSize:12,fontWeight:'700',color}}>{title}</Text></View>
  {status?.last&&<Text style={{fontSize:12,fontWeight:'600',color}}>{ru?'Последнее полученное событие: ':'Last received event: '}{localDateTime(status.last,locale)}</Text>}
  <Text style={{fontSize:11,color}}>{ru?'Время Индианаполиса':'Indianapolis time'}</Text>
  {status?.reason==='key_unavailable'&&<Text style={{fontSize:11,color}}>{ru?'Ключ подключения недоступен или срок действия истёк.':'Connection key is unavailable or expired.'}</Text>}
  {status&&<Text style={{fontSize:11,color}}>{ru?'Настройка связи не подтверждает доставку всех платежей и возвратов.':'Connection status does not confirm delivery of every payment and refund.'}</Text>}
 </Pressable>;
}

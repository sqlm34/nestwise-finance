import {AccountChoices} from '../components/AccountChoices';
import {LocalReceiptCapture} from '../components/LocalReceiptCapture';
import {readOfflineAccess,saveOfflineAccess} from '../storage/offline-access';
import {PersonalStatements,type StatementResult} from '../components/PersonalStatements';
import {PersonalExpenses} from '../components/PersonalExpenses';
import {PersonalBankFeed} from '../components/PersonalBankFeed';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, ScrollView, Text, View } from 'react-native';
import {LoginFields,type Credentials} from '../components/LoginFields';
import {BackStepsContext} from '../back-navigation';
import {createBackSteps} from '../domain/back-steps';
import {LiveShell} from '../components/LiveShell';
import { router, useFocusEffect } from 'expo-router';
import { apiURL, authClient, authenticatedFetch } from '../auth/client';
import { Button, NavigationItem, Card, Notice, styles, colors } from '../components/ui';
import { useApp } from '../state';
import {AccountJournal} from '../components/AccountJournal';
import {AccountEvents} from '../components/AccountEvents';
import {AccountInsights} from '../components/AccountInsights';
import {AccountReconciliation} from '../components/AccountReconciliation';
import {OperationRecovery} from '../components/OperationRecovery';
import {ManualOperationForm} from '../components/ManualOperationForm';
import {WorkspaceAdministration} from '../components/WorkspaceAdministration';
import {AccountReports} from '../components/AccountReports';
import {AccountReceipts} from '../components/AccountReceipts';
import {captureReceipt} from '../receipt-file';
import {receiptHandoff} from '../receipt-handoff';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {resolveSelection, parseAccess, workingAccess, selectionKey, type Access, type Selection} from '../domain/live-navigation';
import {defaultJournalFilters} from '../domain/journal-filters';
import categories from '../data/accountant-categories.json';
export type LiveSection='insights'|'journal'|'refunds'|'expenses'|'events'|'reconciliation'|'savedReconciliation'|'operations'|'receipts'|'mapping'|'settings'|'reports';
const routes:Record<LiveSection,string>={insights:'/',journal:'/transactions',refunds:'/refunds',expenses:'/expenses',events:'/crm',reconciliation:'/bank',savedReconciliation:'/reconcile',operations:'/operations',receipts:'/receipts',mapping:'/mapping',settings:'/settings',reports:'/reports'};
export default function Workspace({initialSection='insights'}:{initialSection?:LiveSection}) {
  const {t,locale,offline}=useApp();
  const [email,setEmail]=useState(''),[password,setPassword]=useState('');
  const [passwordReset,setPasswordReset]=useState(0);
  const signingIn=useRef(false);
  const [access,setAccess]=useState<Access|null>(null),[busy,setBusy]=useState(!!apiURL),[error,setError]=useState('');
  const [selected,setSelected]=useState<Selection|null>(null);
  const [expired,setExpired]=useState(false);
  const [localAccess,setLocalAccess]=useState<Access|null>(null),[localSelected,setLocalSelected]=useState<Selection|null>(null);
  const [statementResult,setStatementResult]=useState<StatementResult|null>(null);
  const [administration,setAdministration]=useState<string|null|undefined>(undefined);
  const section=initialSection;
  const personal=access?.workspaces.find(w=>w.id===selected?.workspace)?.kind==='personal';
  const sectionTitle={insights:t('insightsTitle'),journal:locale==='ru'?'Операции':'Transactions',refunds:locale==='ru'?'Возвраты и корректировки':'Refunds & Adjustments',expenses:personal?(locale==='ru'?'Мои расходы':'My expenses'):(locale==='ru'?'Расходы бизнеса':'Business Expenses'),events:t('crm'),reconciliation:personal?(locale==='ru'?'Выписки PDF':'PDF statements'):t('bank'),savedReconciliation:t('reconcile'),operations:locale==='ru'?'Новая операция':'New operation',receipts:locale==='ru'?'Чеки':'Receipts',mapping:locale==='ru'?'Налоговые категории':'Tax Categories',settings:locale==='ru'?'Язык и настройки':'Language & Settings',reports:locale==='ru'?'Налоговый центр / PDF':'Tax Center / PDF'}[section];
  const setSection=(next:LiveSection)=>{if(next!==section)router.push(routes[next] as '/');};
  const [selectionError,setSelectionError]=useState(false);
  const [chooseAccount,setChooseAccount]=useState(false);
  const [quickBusy,setQuickBusy]=useState(false),[handoffTick,setHandoffTick]=useState(0);
  const quickCapture=async()=>{
    if(quickBusy||!access||!selected)return;
    const scope={user:access.user.id,workspace:selected.workspace,account:selected.account};
    setQuickBusy(true);let file=null,failed=false;
    try{file=await captureReceipt();}catch{failed=true;}finally{setQuickBusy(false);}
    if(file)receiptHandoff.put(scope,file);
    if(!file&&!failed)return;
    if(section==='receipts')setHandoffTick(v=>v+1);else setSection('receipts');
  };
  const [backSteps]=useState(createBackSteps);
  useFocusEffect(useCallback(()=>{
    const subscription=BackHandler.addEventListener('hardwareBackPress',()=>{
      if(administration!==undefined){setAdministration(undefined);return true;}
      if(chooseAccount){setChooseAccount(false);return true;}
      if(backSteps.back())return true;
      if(router.canGoBack()){router.back();return true;}
      if(section!=='insights'){router.replace('/');return true;}
      return busy||!!access;
    });
    return ()=>subscription.remove();
  },[backSteps,administration,chooseAccount,section,access,busy]));
  const requestAbort=useRef<AbortController|null>(null);
  const requestVersion=useRef(0);
  const accessRef=useRef<Access|null>(null);
  const installAccess=useCallback((value:Access|null)=>{accessRef.current=value;setAccess(value);},[]);
  const sessionExpired=useCallback(()=>{requestVersion.current++;void saveOfflineAccess(apiURL,null).catch(()=>setSelectionError(true));setLocalAccess(null);installAccess(null);setSelected(null);setExpired(true);setBusy(false);},[installAccess]);
  const selectAccount=(value:Selection)=>{
    setSelected(value);setAdministration(undefined);setChooseAccount(false);setSelectionError(false);
    const current=accessRef.current;if(!current)return;
    void AsyncStorage.setItem(selectionKey(current.user.id),JSON.stringify({workspace:value.workspace,account:value.account})).catch(()=>setSelectionError(true));
  };
  const refreshAccess=useCallback(()=>{
    const version=++requestVersion.current;
    requestAbort.current?.abort();const controller=new AbortController();requestAbort.current=controller;
    setAdministration(undefined);setSelected(null);installAccess(null);setBusy(!!apiURL);setError('');
    if(!apiURL)return;
    void (async()=>{
      try{
        const response=await authenticatedFetch('/v1/session',controller.signal,8_000);
        if(version!==requestVersion.current)return;
        if(response.status===401){setLocalAccess(null);setBusy(false);await saveOfflineAccess(apiURL,null).catch(()=>setSelectionError(true));return;}
        if(!response.ok)throw new Error();
        const value=workingAccess(parseAccess(await response.json()));
        let stored:null|string=null;
        try{stored=await AsyncStorage.getItem(selectionKey(value.user.id));}catch{if(version===requestVersion.current)setSelectionError(true);}
        if(version!==requestVersion.current)return;
        installAccess(value);setSelected(resolveSelection(value,stored));setLocalAccess(null);setExpired(false);
        void saveOfflineAccess(apiURL,value).catch(()=>setSelectionError(true));
      }catch{if(version===requestVersion.current){
        try{const cached=await readOfflineAccess(apiURL);if(version!==requestVersion.current)return;if(cached){const stored=await AsyncStorage.getItem(selectionKey(cached.user.id));if(version!==requestVersion.current)return;setLocalAccess(cached);setLocalSelected(resolveSelection(cached,stored));}else setError('authUnavailable');}catch{setError('authUnavailable');}
      }}
      finally{if(version===requestVersion.current)setBusy(false);}
    })();
  },[installAccess]);
  useFocusEffect(useCallback(()=>{refreshAccess();return()=>{requestVersion.current++;requestAbort.current?.abort();installAccess(null);setSelected(null);setPassword('');};},[refreshAccess,installAccess]));
  async function signIn(credentials:Credentials={email,password}) {
    if(signingIn.current||busy||!apiURL||!credentials.email.trim()||!credentials.password)return;
    signingIn.current=true;
    const version=++requestVersion.current;
    setBusy(true);setError('');setExpired(false);setSelected(null);
    try {
      await saveOfflineAccess(apiURL,null);
      const result=await authClient.signIn.email({email:credentials.email.trim(),password:credentials.password});
      if(version!==requestVersion.current)return;
      setPassword('');setPasswordReset(value=>value+1);
      if(result.error){setError(result.error.status===429?t('authRateLimit'):t('authInvalid'));return;}
      refreshAccess();
    } catch {if(version===requestVersion.current)setError(t('authUnavailable'));}
    finally {signingIn.current=false;if(version===requestVersion.current)setBusy(false);}
  }
  async function signOut() {
    const version=++requestVersion.current,current=accessRef.current;
    setBusy(true);setError('');setSelected(null);
    try {
      await saveOfflineAccess(apiURL,null);setLocalAccess(null);
      const result=await authClient.signOut();
      if(version!==requestVersion.current)return;
      if(result.error)throw new Error();
      installAccess(null);setPassword('');
      if(current)try{await AsyncStorage.removeItem(selectionKey(current.user.id));}catch{setSelectionError(true);}
    } catch {if(version===requestVersion.current)setError(t('authLogoutFailed'));}
    finally {if(version===requestVersion.current)setBusy(false);}
  }
  useEffect(()=>{if(!localAccess)return;let active=true,running=false;
    const timer=setInterval(()=>{if(running)return;running=true;void authenticatedFetch('/v1/session',undefined,8_000).then(async r=>{if(!active)return;if(r.status===401){setLocalAccess(null);setExpired(true);await saveOfflineAccess(apiURL,null).catch(()=>setSelectionError(true));}else if(r.ok){refreshAccess();router.replace('/receipts');}}).catch(()=>{}).finally(()=>{running=false;});},30_000);
    return()=>{active=false;clearInterval(timer);};
  },[localAccess,refreshAccess]);
  if(localAccess&&!busy)return <ScrollView contentContainerStyle={{padding:20,gap:16}}><Text style={styles.title}>{locale==='ru'?'Чеки без интернета':'Offline receipts'}</Text>
    <Notice text={locale==='ru'?'Локальный режим: доступны только сохранение фото и заметок. Балансы и отчёты появятся после подключения.':'Local mode: photos and notes only. Balances and reports require a connection.'}/>
    {localAccess.workspaces.map(w=><View key={w.id} style={{gap:8}}><Text style={styles.h2}>{w.name}</Text><AccountChoices space={w} selected={localSelected?.account} ru={locale==='ru'} onSelect={value=>{setLocalSelected(value);void AsyncStorage.setItem(selectionKey(localAccess.user.id),JSON.stringify(value)).catch(()=>setSelectionError(true));}}/></View>)}
    {localSelected&&<LocalReceiptCapture key={localSelected.account} origin={apiURL} user={localAccess.user.id} workspace={localSelected.workspace} account={localSelected.account} ru={locale==='ru'}/>}
    <Button label={locale==='ru'?'Проверить подключение':'Retry connection'} onPress={()=>{if(localSelected)void AsyncStorage.setItem(selectionKey(localAccess.user.id),JSON.stringify(localSelected)).then(refreshAccess);else refreshAccess();}}/>
    <Button label={locale==='ru'?'Закрыть локальный режим':'Close local mode'} onPress={()=>void saveOfflineAccess(apiURL,null).then(()=>{setLocalAccess(null);setLocalSelected(null);setExpired(true);}).catch(()=>setSelectionError(true))}/>
    {selectionError&&<Notice error text={t('settingsError')}/>}
  </ScrollView>;
  const navigation=(close:()=>void)=>access&&selected?(        <View style={{gap:0}}>
          <NavigationItem label={t('overview')} selected={section==='insights'} onPress={() => {setSection('insights');close();}}/>
          <NavigationItem label={locale==='ru'?'Операции':'Transactions'} selected={section==='journal'} onPress={() => {setSection('journal');close();}}/>
          <NavigationItem label={t('crm')} selected={section==='events'} onPress={() => {setSection('events');close();}}/>
          <NavigationItem label={locale==='ru'?'Возвраты и корректировки':'Refunds & Adjustments'} selected={section==='refunds'} onPress={()=>{setSection('refunds');close();}}/>
          <NavigationItem label={personal?(locale==='ru'?'Мои расходы':'My expenses'):(locale==='ru'?'Расходы бизнеса':'Business Expenses')} selected={section==='expenses'} onPress={()=>{setSection('expenses');close();}}/>
          {personal&&<NavigationItem label={locale==='ru'?'Чеки и сканирование':'Receipts & scanning'} selected={section==='receipts'} onPress={()=>{setSection('receipts');close();}}/>}
          <NavigationItem label={personal?(locale==='ru'?'Выписки PDF':'PDF statements'):t('bank')} selected={section==='reconciliation'} onPress={() => {setSection('reconciliation');close();}}/>
          <NavigationItem label={t('reconcile')} selected={section==='savedReconciliation'} onPress={()=>{setSection('savedReconciliation');close();}}/>
          <NavigationItem label={locale==='ru'?'Налоговые категории':'Tax Categories'} selected={section==='mapping'} onPress={() => {setSection('mapping');close();}}/>
          {access.workspaces.find(space=>space.id===selected.workspace)?.kind==='business'&&<NavigationItem label={locale==='ru'?'Налоговый центр / PDF':'Tax Center / PDF'} selected={section==='reports'} onPress={() => {setSection('reports');close();}}/>}
          <NavigationItem label={locale==='ru'?'Язык и настройки':'Language & Settings'} selected={section==='settings'} onPress={() => {setSection('settings');close();}}/>
        </View>):null;
  return <BackStepsContext.Provider value={backSteps}><LiveShell access={access} selected={selected} title={access?(section==='insights'?t('overview'):sectionTitle):t('authSignIn')} navigation={navigation} onSelect={selectAccount} onSignOut={()=>void signOut()} onAccounts={()=>setChooseAccount(value=>!value)} busy={busy} quickReceipt={access&&selected&&['owner','accountant'].includes(access.workspaces.find(space=>space.id===selected.workspace)?.role||'')&&administration===undefined&&!chooseAccount?{label:locale==='ru'?'Сфотографировать чек':'Photograph receipt',busy:quickBusy,onPress:()=>void quickCapture()}:null} pullToRefresh={!!access&&!!selected&&!busy&&administration===undefined&&!chooseAccount&&!['operations','mapping','settings'].includes(section)}>


      {(!access||busy||!!error||offline||selectionError||expired)&&<Card>
        {!access&&<Text style={styles.muted}>{t('authHint')}</Text>}
        {!apiURL&&<Notice text={t('authNotConfigured')}/>}
        {!!error&&<Notice error text={error==='authUnavailable'?t('authUnavailable'):error}/>}
        {offline&&<Notice text={t('offline')}/>}
        {!!error&&<Button label={locale==='ru'?'Повторить подключение':'Retry connection'} disabled={busy} onPress={refreshAccess}/>}
        {selectionError&&<Notice error text={t('settingsError')}/>}
        {expired&&<Notice error text={t('authExpired')}/>}
        {busy&&<ActivityIndicator accessibilityLabel={t('authLoading')} color={colors.green}/>}
        {access ? <>
          <Text style={styles.h2}>{access.user.name}</Text><Text style={styles.muted}>{access.user.email}</Text>
          <Button label={t('authSignOut')} disabled={busy} onPress={()=>void signOut()}/>
        </> : <>
          <LoginFields email={email} password={password} emailLabel={t('authEmail')} passwordLabel={t('authPassword')} editable={!busy} passwordReset={passwordReset}
            onChange={value=>{setEmail(value.email);setPassword(value.password);}} onSubmit={value=>void signIn(value)}/>
          <Button label={t('authSignIn')} primary disabled={busy||!apiURL||!email||!password} onPress={()=>void signIn()}/>
          <Button label={t('inviteTitle')} disabled={busy} onPress={()=>router.push('/activate')}/>
        </>}
      </Card>}
      {access&&(!selected||chooseAccount)&&<Card><Text style={styles.h2}>{t('authSpaces')}</Text>
        <Button label={locale==='ru'?'Новое пространство':'New workspace'} onPress={()=>setAdministration(null)}/>
        {access.workspaces.length===0&&<Notice text={t('authNoAccess')}/>}
        {access.workspaces.map(space=><View key={space.id} style={{gap:10}}>
          <Text style={styles.h2}>{space.name}</Text>
          {space.role==='owner'&&<Button label={locale==='ru'?'Настроить пространство':'Manage workspace'} onPress={()=>setAdministration(space.id)}/>}
          {space.accounts.length===0&&<Notice text={t('journalNoAccounts')}/>}
          <AccountChoices space={space} selected={selected?.account} disabled={busy} ru={locale==='ru'} onSelect={selectAccount}/>
        </View>)}
      </Card>}
      {access&&administration!==undefined&&<WorkspaceAdministration key={administration||'new'} workspace={administration} onChanged={refreshAccess} onSessionExpired={sessionExpired}/>}
      {access&&selected&&!busy&&<>
        {personal&&section==='insights'&&<View style={styles.row}><Button primary label={locale==='ru'?'Сканировать чек':'Scan receipt'} onPress={()=>setSection('receipts')}/><Button label={locale==='ru'?'Загрузить выписку PDF':'Upload PDF statement'} onPress={()=>setSection('reconciliation')}/><Button label={locale==='ru'?'Мои расходы':'My expenses'} onPress={()=>setSection('expenses')}/></View>}
        {section==='expenses'&&!personal&&<View style={styles.row}><Button label={locale==='ru'?'Чеки и распознавание':'Receipts and scanning'} onPress={()=>setSection('receipts')}/>{['owner','accountant'].includes(access.workspaces.find(w=>w.id===selected.workspace)?.role||'')&&<Button primary label={locale==='ru'?'+ Добавить операцию':'+ Add operation'} onPress={()=>setSection('operations')}/>}</View>}


        {['insights','settings','journal'].includes(section)&&<OperationRecovery key={`${access.user.id}:${selected.workspace}:${selected.account}`} user={access.user.id} workspace={selected.workspace} account={selected.account} onOpen={()=>setSection('operations')}/>}
        {personal&&section==='expenses'?<PersonalExpenses workspace={selected.workspace} account={selected.account} onSessionExpired={sessionExpired} onReceipts={()=>setSection('receipts')}/>:personal&&section==='reconciliation'?<PersonalStatements initial={statementResult} onResult={result=>{const target=access.workspaces.find(w=>w.id===selected.workspace)?.accounts.find(a=>a.id===result.account);if(target){setStatementResult(result);selectAccount({workspace:selected.workspace,account:target.id,name:target.name,currency:target.currency});}}} key={selected.workspace+':'+selected.account} workspace={selected.workspace} account={selected.account} name={selected.name} canWrite={['owner','accountant'].includes(access.workspaces.find(w=>w.id===selected.workspace)?.role||'')} onSessionExpired={sessionExpired}/>:section==='reports'?(access.workspaces.find(space=>space.id===selected.workspace)?.kind==='business'?<AccountReports personalAccounts={access.workspaces.filter(w=>['personal','family'].includes(w.kind||'')&&['owner','accountant'].includes(w.role)).flatMap(w=>w.accounts.map(a=>({workspace:w.id,account:a.id,name:w.name+' · '+a.name})))} key={`${selected.workspace}:${selected.account}`} workspace={selected.workspace} account={selected.account} canWrite={['owner','accountant'].includes(access.workspaces.find(space=>space.id===selected.workspace)?.role||'')} onSessionExpired={sessionExpired}/>:<Notice text={locale==='ru'?'Форма только для бизнеса Aksenov LLC.':'This form is for the Aksenov LLC business only.'}/>):section==='mapping'?<Card><Text accessibilityRole="header" style={styles.h2}>{t('mapping')}</Text><Notice text={t('mappingHint')}/><Notice text={locale==='ru'?'Категории используются для Statement. Они не определяют налоговые вычеты; согласование в приложении не требуется.':'Categories organize the Statement. They do not determine tax deductions; no in-app approval is required.'}/><ScrollView horizontal><View style={{minWidth:640}}><View style={{flexDirection:'row',padding:10,backgroundColor:'#f8faf9'}}><Text style={[styles.label,{width:220}]}>ID</Text><Text style={[styles.label,{width:400}]}>{locale==='ru'?'КАТЕГОРИЯ':'CATEGORY'}</Text></View>{categories.categories.map(row=><View key={row.id} style={{flexDirection:'row',paddingHorizontal:10,paddingVertical:13,borderBottomWidth:1,borderColor:'#edf1ef'}}><Text style={[styles.muted,{width:220,fontSize:12}]}>{row.id}</Text><View style={{width:400}}><Text style={[styles.text,{fontSize:12}]}>{row[locale]}</Text>{locale==='ru'&&<Text style={[styles.muted,{fontSize:11}]}>{row.en}</Text>}</View></View>)}</View></ScrollView></Card>:
          section==='settings'?<Card><Text style={styles.h2}>{t('settings')}</Text><View style={styles.row}><Button label={locale==='ru'?'Аккаунт и пространства':'Account and spaces'} onPress={()=>setChooseAccount(value=>!value)}/><Button label={locale==='ru'?'Чеки':'Receipts'} onPress={()=>setSection('receipts')}/></View><Text style={styles.muted}>{locale==='ru'?'Данные относятся к выбранному рабочему пространству и счёту.':'Data belongs to the selected workspace and account.'}</Text><Button label={locale==='ru'?'Обновить доступ':'Refresh access'} onPress={refreshAccess}/></Card>:
          section==='receipts'?<AccountReceipts handoffTick={handoffTick} onRouted={selectAccount} user={access.user.id} personal={personal} business={access.workspaces.find(space=>space.id===selected.workspace)?.kind==='business'} key={`${selected.workspace}:${selected.account}`} workspace={selected.workspace} account={selected.account} canWrite={['owner','accountant'].includes(access.workspaces.find(space=>space.id===selected.workspace)?.role||'')} onSessionExpired={sessionExpired}/>:
          section==='operations'&&!['owner','accountant'].includes(access.workspaces.find(space=>space.id===selected.workspace)?.role||'')?<Notice error text={t('journalAccessLost')}/>:section==='operations'?<ManualOperationForm user={access.user.id} key={`${access.user.id}:${selected.workspace}:${selected.account}`} workspace={selected.workspace} account={selected.account} accounts={access.workspaces.find(space=>space.id===selected.workspace)?.accounts||[]} onSaved={()=>setSection('journal')} onSessionExpired={sessionExpired}/>:
          ['reconciliation','savedReconciliation'].includes(section)?<AccountReconciliation savedOnly={section==='savedReconciliation'} canWrite={['owner','accountant'].includes(access.workspaces.find(space=>space.id===selected.workspace)?.role||'')} key={`${selected.workspace}:${selected.account}`} name={selected.name} workspace={selected.workspace} account={selected.account} onSessionExpired={sessionExpired}/>:
          ['insights','journal'].includes(section)&&access.workspaces.find(space=>space.id===selected.workspace)?.kind==='personal'?<PersonalBankFeed allowAppUpdate={section==='insights'&&administration===undefined&&!chooseAccount} key={selected.workspace+':'+selected.account} workspace={selected.workspace} account={selected.account} onSessionExpired={sessionExpired}
           fallback={section==='insights'?<AccountInsights allowAppUpdate={administration===undefined&&!chooseAccount} name={selected.name} currency={selected.currency} workspace={selected.workspace} account={selected.account} onSessionExpired={sessionExpired} onEvents={()=>setSection('events')} onReports={()=>setSection('reports')} onBank={()=>setSection('reconciliation')} onReceipts={()=>setSection('receipts')}/>:<AccountJournal initialFilters={defaultJournalFilters} name={selected.name} currency={selected.currency} workspace={selected.workspace} account={selected.account} onSessionExpired={sessionExpired}/>}/>:
          section==='insights'?<AccountInsights allowAppUpdate={administration===undefined&&!chooseAccount} key={`${selected.workspace}:${selected.account}`} name={selected.name} currency={selected.currency}
          workspace={selected.workspace} account={selected.account} onSessionExpired={sessionExpired} onEvents={()=>setSection('events')} onReports={()=>setSection('reports')} onBank={()=>setSection('reconciliation')} onReceipts={()=>setSection('receipts')}/>:
          ['journal','refunds','expenses'].includes(section)?<AccountJournal initialFilters={{...defaultJournalFilters,code:section==='refunds'?'refunds':section==='expenses'?'expenses':'all'}} key={`${selected.workspace}:${selected.account}:${section}`} name={selected.name} currency={selected.currency}
          workspace={selected.workspace} account={selected.account} onSessionExpired={sessionExpired}/>:
          <AccountEvents key={`${selected.workspace}:${selected.account}`} name={selected.name} currency={selected.currency}
            workspace={selected.workspace} account={selected.account} onSessionExpired={sessionExpired}/>}
      </>}

    </LiveShell></BackStepsContext.Provider>;
}

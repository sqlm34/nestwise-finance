import {AccountChoices} from '../components/AccountChoices';
import {LocalReceiptCapture} from '../components/LocalReceiptCapture';
import {readOfflineAccess,saveOfflineAccess} from '../storage/offline-access';
import {PersonalStatements,type StatementResult} from '../components/PersonalStatements';
import {PersonalExpenses} from '../components/PersonalExpenses';
import {PersonalBankFeed} from '../components/PersonalBankFeed';
import React, { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Platform, ScrollView, Text, View } from 'react-native';
import {LoginFields,type Credentials} from '../components/LoginFields';
import {BackStepsContext} from '../back-navigation';
import {createBackSteps} from '../domain/back-steps';
import { router, useFocusEffect } from 'expo-router';
import { apiURL, authClient, authenticatedFetch } from '../auth/client';
import { Button, Card, Notice, styles, colors } from '../components/ui';
import { useApp } from '../state';
import {AccountJournal} from '../components/AccountJournal';
import {AccountEvents} from '../components/AccountEvents';
import {AccountReconciliation} from '../components/AccountReconciliation';
import {ManualOperationForm} from '../components/ManualOperationForm';
import {WorkspaceAdministration} from '../components/WorkspaceAdministration';
import {AccountReports} from '../components/AccountReports';
import {AccountReceipts} from '../components/AccountReceipts';
import {captureReceipt,readReceiptFile,type ReceiptFile} from '../receipt-file';
import {AutomaticUpdates} from '../components/AutomaticUpdates';
import {clearCache,get,useResource} from '../simple/api';
import {moneyAccounts} from '../simple/accounts';
import {accountPath} from '../domain/simple-receipt';
import {BusinessTab} from '../simple/BusinessTab';
import {PersonalTab} from '../simple/PersonalTab';
import {ReceiptsTab} from '../simple/ReceiptsTab';
import {TaxesTab} from '../simple/TaxesTab';
import {SettingsTab,type Archive} from '../simple/SettingsTab';
import {SimpleShell,tabTitle,type Tab} from '../simple/SimpleShell';
import {ReceiptSheet,type ReceiptStart} from '../simple/ReceiptSheet';
import {BigButton,Problem} from '../simple/kit';
import {useOutbox} from '../simple/outbox';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {resolveSelection, parseAccess, workingAccess, selectionKey, type Access, type Selection} from '../domain/live-navigation';
import {defaultJournalFilters} from '../domain/journal-filters';
import categories from '../data/accountant-categories.json';
export type LiveSection=Tab|Archive;
const routes:Record<LiveSection,string>={business:'/',personal:'/personal',receipts:'/receipts',taxes:'/reports',settings:'/settings',journal:'/transactions',refunds:'/refunds',expenses:'/expenses',events:'/crm',reconciliation:'/bank',savedReconciliation:'/reconcile',operations:'/operations',mapping:'/mapping',oldReceipts:'/receipt-archive',oldReports:'/report-archive'};
const tabs:LiveSection[]=['business','personal','receipts','taxes','settings'];
// Memory only: switching tabs shows the last confirmed access at once and checks it again.
let remembered:Access|null=null,rememberedAccount:Selection|null=null,recovered=false;
function forget(){remembered=null;rememberedAccount=null;clearCache();}
export default function Workspace({initialSection='business'}:{initialSection?:LiveSection}) {
  const {t,locale,setLocale,offline}=useApp(),ru=locale==='ru';
  const [email,setEmail]=useState(''),[password,setPassword]=useState('');
  const [passwordReset,setPasswordReset]=useState(0);
  const signingIn=useRef(false);
  const [access,setAccess]=useState<Access|null>(()=>remembered),[busy,setBusy]=useState(!!apiURL&&!remembered),[error,setError]=useState('');
  const [selected,setSelected]=useState<Selection|null>(null);
  const [expired,setExpired]=useState(false);
  const [localAccess,setLocalAccess]=useState<Access|null>(null),[localSelected,setLocalSelected]=useState<Selection|null>(null);
  const [statementResult,setStatementResult]=useState<StatementResult|null>(null);
  const [administration,setAdministration]=useState<string|null|undefined>(undefined);
  const accounts=useMemo(()=>access?moneyAccounts(access):[],[access]);
  const businesses=accounts.filter(a=>a.kind==='business'),privates=accounts.filter(a=>a.kind!=='business'&&!a.older);
  const available:Tab[]=[...(businesses.length?['business'] as const:[]),...(privates.length?['personal'] as const:[]),...(accounts.length?['receipts'] as const:[]),...(businesses.length?['taxes'] as const:[])];
  // A person without a business starts on the first tab that has data.
  const section:LiveSection=access&&tabs.includes(initialSection)&&initialSection!=='settings'&&!available.includes(initialSection as Tab)?available[0]??'settings':initialSection;
  const archive=!tabs.includes(section);
  const personal=access?.workspaces.find(w=>w.id===selected?.workspace)?.kind==='personal';
  const sectionTitle=archive?({journal:ru?'Все операции':'All transactions',refunds:ru?'Возвраты':'Refunds',expenses:ru?'Расходы':'Expenses',events:t('crm'),reconciliation:personal?(ru?'Выписки PDF':'PDF statements'):t('bank'),savedReconciliation:t('reconcile'),operations:ru?'Новая операция':'New transaction',mapping:ru?'Налоговые категории':'Tax categories',oldReceipts:ru?'Архив чеков':'Receipt archive',oldReports:ru?'Подробный отчёт':'Detailed report'} as Record<string,string>)[section]:tabTitle(section as Tab,ru);
  const setSection=(next:LiveSection)=>{if(next===section)return;if(tabs.includes(next)&&!archive)router.replace(routes[next] as '/');else router.push(routes[next] as '/');};
  const [selectionError,setSelectionError]=useState(false);
  const [chooseAccount,setChooseAccount]=useState(false);
  const [adding,setAdding]=useState(false),[receipt,setReceipt]=useState<{key:number;start:ReceiptStart}|null>(null),[toast,setToast]=useState(''),[addError,setAddError]=useState('');
  const opened=useRef(0),canAdd=accounts.some(a=>a.writable&&!a.older);
  const openReceipt=(start:ReceiptStart)=>setReceipt({key:++opened.current,start});
  const add=async(pick:()=>Promise<ReceiptFile|null>)=>{
    if(adding)return;setAdding(true);setAddError('');
    try{const file=await pick();if(file)openReceipt({file});}
    catch(e){const code=e instanceof Error?e.message:'';setAddError(code==='camera_permission'?(ru?'Разрешите приложению камеру в настройках телефона и нажмите зелёную кнопку снова.':'Allow the camera in the phone settings, then tap the green button again.'):code==='fileTooLarge'?(ru?'Файл больше 5 МБ. Выберите файл поменьше.':'The file is over 5 MB. Choose a smaller one.'):(ru?'Фото не получилось. Попробуйте ещё раз: подходят фото и PDF до 5 МБ.':'That did not work. Try again with a photo or PDF up to 5 MB.'));}
    finally{setAdding(false);}
  };
  // Android may close the app while the camera is open. The photo is offered again on the next start.
  const recover=useEffectEvent(()=>{if(recovered||!canAdd||Platform.OS!=='android')return;recovered=true;void add(()=>captureReceipt(true).catch(()=>null));});
  useEffect(()=>{const timer=setTimeout(()=>recover(),0);return()=>clearTimeout(timer);},[canAdd]);
  useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>setToast(''),4500);return()=>clearTimeout(timer);},[toast]);
  const outbox=useOutbox(access?.user.id??null,accounts);
  const [backSteps]=useState(createBackSteps);
  useFocusEffect(useCallback(()=>{
    const subscription=BackHandler.addEventListener('hardwareBackPress',()=>{
      if(administration!==undefined){setAdministration(undefined);return true;}
      if(chooseAccount){setChooseAccount(false);return true;}
      if(backSteps.back())return true;
      if(router.canGoBack()){router.back();return true;}
      if(section!=='business'&&initialSection!=='business'){router.replace('/');return true;}
      return busy||!!access;
    });
    return ()=>subscription.remove();
  },[backSteps,administration,chooseAccount,section,initialSection,access,busy]));
  const requestAbort=useRef<AbortController|null>(null);
  const requestVersion=useRef(0);
  const accessRef=useRef<Access|null>(null);
  const installAccess=useCallback((value:Access|null)=>{accessRef.current=value;setAccess(value);},[]);
  const sessionExpired=useCallback(()=>{requestVersion.current++;forget();setReceipt(null);void saveOfflineAccess(apiURL,null).catch(()=>setSelectionError(true));setLocalAccess(null);installAccess(null);setSelected(null);setExpired(true);setBusy(false);},[installAccess]);
  const crm=useResource(access&&section==='business'&&businesses[0]?`crm:${businesses[0].account}`:null,async signal=>(await get(`${accountPath(businesses[0])}/crm-status`,signal) as {connected:boolean}).connected===true,sessionExpired);
  const selectAccount=(value:Selection)=>{
    rememberedAccount=value;setSelected(value);setAdministration(undefined);setChooseAccount(false);setSelectionError(false);
    const current=accessRef.current;if(!current)return;
    void AsyncStorage.setItem(selectionKey(current.user.id),JSON.stringify({workspace:value.workspace,account:value.account})).catch(()=>setSelectionError(true));
  };
  const refreshAccess=useCallback(()=>{
    const version=++requestVersion.current;
    requestAbort.current?.abort();const controller=new AbortController();requestAbort.current=controller;
    setAdministration(undefined);installAccess(remembered);setSelected(remembered?resolveSelection(remembered,JSON.stringify(rememberedAccount)):null);setBusy(!!apiURL&&!remembered);setError('');
    if(!apiURL)return;
    void (async()=>{
      try{
        const response=await authenticatedFetch('/v1/session',controller.signal,8_000);
        if(version!==requestVersion.current)return;
        if(response.status===401){forget();installAccess(null);setSelected(null);setLocalAccess(null);setBusy(false);await saveOfflineAccess(apiURL,null).catch(()=>setSelectionError(true));return;}
        if(!response.ok)throw new Error();
        const value=workingAccess(parseAccess(await response.json()));
        let stored:null|string=null;
        try{stored=await AsyncStorage.getItem(selectionKey(value.user.id));}catch{if(version===requestVersion.current)setSelectionError(true);}
        if(version!==requestVersion.current)return;
        if(remembered&&remembered.user.id!==value.user.id)forget();
        const current=resolveSelection(value,rememberedAccount?JSON.stringify(rememberedAccount):stored);
        remembered=value;rememberedAccount=current;installAccess(value);setSelected(current);setLocalAccess(null);setExpired(false);
        void saveOfflineAccess(apiURL,value).catch(()=>setSelectionError(true));
      }catch{if(version===requestVersion.current&&!remembered){
        try{const cached=await readOfflineAccess(apiURL);if(version!==requestVersion.current)return;if(cached){const stored=await AsyncStorage.getItem(selectionKey(cached.user.id));if(version!==requestVersion.current)return;setLocalAccess(cached);setLocalSelected(resolveSelection(cached,stored)??(()=>{const first=moneyAccounts(cached).find(a=>a.writable&&!a.older);return first?{workspace:first.workspace,account:first.account,name:first.name,currency:first.currency}:null;})());}else setError('authUnavailable');}catch{setError('authUnavailable');}
      }}
      finally{if(version===requestVersion.current)setBusy(false);}
    })();
  },[installAccess]);
  useFocusEffect(useCallback(()=>{refreshAccess();return()=>{requestVersion.current++;requestAbort.current?.abort();installAccess(null);setSelected(null);setPassword('');};},[refreshAccess,installAccess]));
  async function signIn(credentials:Credentials={email,password}) {
    if(signingIn.current||busy||!apiURL||!credentials.email.trim()||!credentials.password)return;
    signingIn.current=true;
    const version=++requestVersion.current;forget();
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
      forget();installAccess(null);setPassword('');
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
  const space=access?.workspaces.find(w=>w.id===selected?.workspace),canWrite=['owner','accountant'].includes(space?.role??''),scope=`${selected?.workspace}:${selected?.account}`;
  const back=()=>{if(administration!==undefined){setAdministration(undefined);return;}if(router.canGoBack())router.back();else router.replace('/settings');};
  const title=!access?t('authSignIn'):administration!==undefined?(ru?'Люди с доступом':'People with access'):sectionTitle;
  const ready=!!access&&!busy&&administration===undefined;
  return <BackStepsContext.Provider value={backSteps}><SimpleShell tabs={available} tab={archive||administration!==undefined?'settings':section as Tab} title={title} ru={ru} signedIn={!!access} setRussian={value=>setLocale(value?'ru':'en')} toast={toast} connected={section==='business'?crm.data:undefined}
      onTab={next=>{setAdministration(undefined);setSection(next);}} onAdd={access&&canAdd?()=>void add(()=>captureReceipt()):null} adding={adding||busy||!!receipt} refreshable={ready&&!['operations','mapping'].includes(section)}>
      <AutomaticUpdates canApply={ready&&['business','personal','taxes'].includes(section)&&!receipt&&!adding}/>
      {(!access||busy||!!error||offline||selectionError||expired)&&<Card>
        {!access&&<Text style={styles.muted}>{t('authHint')}</Text>}
        {!apiURL&&<Notice text={t('authNotConfigured')}/>}
        {!!error&&<Notice error text={error==='authUnavailable'?t('authUnavailable'):error}/>}
        {offline&&<Notice text={t('offline')}/>}
        {!!error&&<Button label={ru?'Повторить подключение':'Retry connection'} disabled={busy} onPress={refreshAccess}/>}
        {selectionError&&<Notice error text={t('settingsError')}/>}
        {expired&&<Notice error text={t('authExpired')}/>}
        {busy&&<ActivityIndicator accessibilityLabel={t('authLoading')} color={colors.green}/>}
        {!access&&<>
          <LoginFields email={email} password={password} emailLabel={t('authEmail')} passwordLabel={t('authPassword')} editable={!busy} passwordReset={passwordReset}
            onChange={value=>{setEmail(value.email);setPassword(value.password);}} onSubmit={value=>void signIn(value)}/>
          <Button label={t('authSignIn')} primary disabled={busy||!apiURL||!email||!password} onPress={()=>void signIn()}/>
          <Button label={t('inviteTitle')} disabled={busy} onPress={()=>router.push('/activate')}/>
        </>}
      </Card>}
      {!!addError&&<Problem text={addError}/>}
      {access&&administration!==undefined&&<><BigButton kind="link" label={ru?'‹ Настройки':'‹ Settings'} onPress={back}/><WorkspaceAdministration key={administration||'new'} workspace={administration} onChanged={refreshAccess} onSessionExpired={sessionExpired}/></>}
      {ready&&!accounts.length&&<Notice text={t('authNoAccess')}/>}
      {ready&&section==='business'&&<BusinessTab accounts={businesses} all={accounts} ru={ru} onReceipt={row=>openReceipt({row})} onReceipts={()=>setSection('receipts')} onEvents={place=>{selectAccount(place);setSection('events');}} onExpired={sessionExpired}/>}
      {ready&&section==='personal'&&<PersonalTab accounts={privates} all={accounts} ru={ru} onReceipt={row=>openReceipt({row})} onExpired={sessionExpired}/>}
      {ready&&section==='receipts'&&<ReceiptsTab accounts={accounts} user={access.user.id} ru={ru} waitingHere={outbox.left} queueFailed={outbox.failed} canAdd={canAdd} onOpen={row=>openReceipt({row})} onFile={()=>void add(()=>readReceiptFile())} onExpired={sessionExpired}/>}
      {ready&&section==='taxes'&&<TaxesTab accounts={businesses} ru={ru} onReceipts={()=>setSection('receipts')} onArchive={place=>{selectAccount(place);setSection('oldReports');}} onEvents={place=>{selectAccount(place);setSection('events');}} onExpired={sessionExpired}/>}
      {ready&&section==='settings'&&<SettingsTab access={access} accounts={accounts} ru={ru} setRussian={value=>setLocale(value?'ru':'en')} onPeople={setAdministration} onSignOut={()=>void signOut()} onExpired={sessionExpired} onArchive={(next,account)=>{if(account)selectAccount({workspace:account.workspace,account:account.account,name:account.name,currency:account.currency});setSection(next);}}/>}
      {ready&&archive&&<>
        <View style={styles.between}><BigButton kind="link" label={ru?'‹ Назад':'‹ Back'} onPress={back}/>{selected&&<Button label={`${space?.name} · ${selected.name} ▾`} onPress={()=>setChooseAccount(v=>!v)}/>}</View>
        {(!selected||chooseAccount)&&<Card><Text style={styles.h2}>{ru?'Выберите счёт':'Choose an account'}</Text>{access.workspaces.map(w=><View key={w.id} style={{gap:8}}><Text style={styles.text}>{w.name}</Text><AccountChoices space={w} selected={selected?.account} ru={ru} onSelect={selectAccount}/></View>)}</Card>}
        {selected&&!chooseAccount&&(section==='oldReports'?(space?.kind==='business'?<AccountReports personalAccounts={access.workspaces.filter(w=>['personal','family'].includes(w.kind||'')&&['owner','accountant'].includes(w.role)).flatMap(w=>w.accounts.map(a=>({workspace:w.id,account:a.id,name:w.name+' · '+a.name})))} key={scope} workspace={selected.workspace} account={selected.account} canWrite={canWrite} onSessionExpired={sessionExpired}/>:<Notice text={ru?'Отчёт есть только у бизнеса. Выберите счёт бизнеса.':'Only a business account has this report. Choose the business account.'}/>):
          section==='mapping'?<Card>{categories.categories.map(row=><Text key={row.id} style={styles.text}>{row[locale]}</Text>)}</Card>:
          section==='oldReceipts'?<AccountReceipts onRouted={selectAccount} user={access.user.id} personal={personal} business={space?.kind==='business'} key={scope} workspace={selected.workspace} account={selected.account} canWrite={canWrite} onSessionExpired={sessionExpired}/>:
          section==='operations'?(canWrite?<ManualOperationForm user={access.user.id} key={scope} workspace={selected.workspace} account={selected.account} accounts={space?.accounts||[]} onSaved={()=>setSection(space?.kind==='business'?'business':'personal')} onSessionExpired={sessionExpired}/>:<Notice error text={t('journalAccessLost')}/>):
          personal&&section==='expenses'?<PersonalExpenses workspace={selected.workspace} account={selected.account} onSessionExpired={sessionExpired} onReceipts={()=>setSection('oldReceipts')}/>:
          personal&&section==='reconciliation'?<PersonalStatements initial={statementResult} onResult={result=>{const target=space?.accounts.find(a=>a.id===result.account);if(target){setStatementResult(result);selectAccount({workspace:selected.workspace,account:target.id,name:target.name,currency:target.currency});}}} key={scope} workspace={selected.workspace} account={selected.account} name={selected.name} canWrite={canWrite} onSessionExpired={sessionExpired}/>:
          section==='reconciliation'||section==='savedReconciliation'?<AccountReconciliation savedOnly={section==='savedReconciliation'} canWrite={canWrite} key={scope} name={selected.name} workspace={selected.workspace} account={selected.account} onSessionExpired={sessionExpired}/>:
          section==='events'?<AccountEvents key={scope} name={selected.name} currency={selected.currency} workspace={selected.workspace} account={selected.account} onSessionExpired={sessionExpired}/>:
          <><AccountJournal initialFilters={{...defaultJournalFilters,code:section==='refunds'?'refunds':section==='expenses'?'expenses':'all'}} key={scope+section} name={selected.name} currency={selected.currency} workspace={selected.workspace} account={selected.account} onSessionExpired={sessionExpired}/>
            {personal&&section==='journal'&&<PersonalBankFeed key={'bank'+scope} workspace={selected.workspace} account={selected.account} onSessionExpired={sessionExpired}/>}</>)}
      </>}
      {access&&receipt&&<ReceiptSheet key={receipt.key} start={receipt.start} user={access.user.id} accounts={accounts} ru={ru} onClose={()=>setReceipt(null)} onExpired={sessionExpired} onSaved={message=>{setReceipt(null);setToast(message);}}/>}
    </SimpleShell></BackStepsContext.Provider>;
}

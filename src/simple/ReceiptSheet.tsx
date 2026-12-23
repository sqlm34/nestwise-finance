import React,{useEffect,useEffectEvent,useRef,useState} from 'react';
import {ActivityIndicator,Image,Switch,Text,View} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {randomUUID} from 'expo-crypto';
import {apiURL} from '../auth/client';
import {saveReceiptOriginal,type ReceiptFile} from '../receipt-file';
import {receiptQueueStore} from '../storage/receipt-queue';
import {cents} from '../domain/money';
import type {ReceiptData} from '../domain/receipt';
import {possibleReceiptDuplicates} from '../domain/receipt-review';
import {isBusinessCategory,type ReceiptCategory} from '../domain/receipt-classification';
import {addDays,categoryTitle,crmTwins,dayTitle,dollars,monthName,quickBusinessCategories,quickPersonalCategories,suggestCategory} from '../domain/simple-finance';
import {accountPath,applyFacts,bankMatch,classify,isComplete,matchWindow,planReceipt,samePlace,saveReceipt,type BankMatch,type CommandIds,type InboxRow,type Place,type StoredReceipt} from '../domain/simple-receipt';
import {localToday} from '../domain/local-time';
import {ApiError,bytes,get,loadInbox,loadReport,post,readFeed,refreshAll,transport,upload,type Inbox} from './api';
import type {MoneyAccount} from './accounts';
import {Attention,BigButton,CategoryPicker,Field,Problem,Sheet,Tap,tone,type} from './kit';
import {PaperReceipt} from './PaperReceipt';

export type ReceiptStart={file:ReceiptFile}|{row:InboxRow};
const empty:ReceiptData={supplier:'',date:'',currency:'USD',items:[],tax_cents:null,tip_cents:null,shipping_cents:null,discount_cents:null,total_cents:null};
const plain=(value:string|null)=>value===null?'':`${BigInt(value)/100n}.${(BigInt(value)%100n).toString().padStart(2,'0')}`;
const shop=(name:string)=>name.trim().toLocaleLowerCase('en-US').replace(/[#\d]+/g,'').replace(/\s+/g,' ').trim();
const memoryKey=(user:string)=>'nestwise.shop-category.v1:'+encodeURIComponent(user),hiddenKey=(user:string)=>'nestwise.receipt-in-crm.v1:'+encodeURIComponent(user);
async function record<T>(key:string,fallback:T):Promise<T>{try{const raw=await AsyncStorage.getItem(key);return raw?JSON.parse(raw) as T:fallback;}catch{return fallback;}}
/** Receipts the owner said are already in the CRM. Kept on this device; the photo stays on the server. */
export const hiddenReceipts=(user:string)=>record<string[]>(hiddenKey(user),[]);
const uniqueIds=():CommandIds=>({review:randomUUID(),posting:randomUUID(),classification:randomUUID()});
type Ready={row:StoredReceipt;home:MoneyAccount;data:ReceiptData;route:Place|null;note:string};

export function ReceiptSheet({start,user,accounts,ru,onClose,onSaved,onExpired}:{start:ReceiptStart;user:string;accounts:MoneyAccount[];ru:boolean;onClose:()=>void;onSaved:(message:string)=>void;onExpired:()=>void}){
  const today=localToday(),writable=accounts.filter(a=>a.writable&&!a.older);
  const business=writable.find(a=>a.kind==='business')??null,personals=writable.filter(a=>a.kind==='personal');
  const [ready,setReady]=useState<Ready|null>(null),[failure,setFailure]=useState(''),[attempt,setAttempt]=useState(0);
  const [supplier,setSupplier]=useState(''),[date,setDate]=useState(''),[total,setTotal]=useState(''),[editing,setEditing]=useState(false);
  const [work,setWork]=useState(true),[categories,setCategories]=useState<ReceiptCategory[]>([]),[single,setSingle]=useState<ReceiptCategory>(null),[split,setSplit]=useState(false),[item,setItem]=useState<number|null>(null);
  const [pay,setPay]=useState<string|null>(null),[inbox,setInbox]=useState<Inbox|null>(null),[found,setFound]=useState<{key:string;match:BankMatch|null;twin:string|null;checked:boolean}|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[preview,setPreview]=useState(''),[savedCats,setSavedCats]=useState<(string|null)[]|null>(null),[done,setDone]=useState('');
  const alive=useRef(true),lock=useRef(false),command=useRef<{key:string;ids:CommandIds}|null>(null);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const saved='row' in start&&start.row.posted;

  const open=useEffectEvent(async()=>{
    let home:MoneyAccount|undefined,row:StoredReceipt,note='';
    if('file' in start){
      home=business??personals[0]??writable[0];if(!home)throw new Error('no_account');
      const {file}=start,scope={origin:apiURL,user,workspace:home.workspace,account:home.account},path=`${accountPath(home)}/receipts/${file.hash}`;
      // The photo is safe on this device before anything is sent.
      await receiptQueueStore.put({scope,hash:file.hash,name:file.name,bytes:file.bytes,created:new Date().toISOString()});
      await upload(path+'/original',file.bytes);
      row=(await get(path) as StoredReceipt[])[0];if(!row?.archived)throw new Error('offline');
      await receiptQueueStore.remove(scope,file.hash);refreshAll();
    }else{row=start.row;home=accounts.find(a=>samePlace(a,start.row));if(!home)throw new Error('no_account');}
    if(!row.archived)throw new Error('upload_incomplete');
    const path=`${accountPath(home)}/receipts/${row.hash}`;
    if(!row.review&&home.writable&&!saved){
      try{row=await post(path+'/process',{consent:true},90_000) as StoredReceipt;refreshAll();}
      catch(e){if(e instanceof ApiError&&e.status===401)throw e;
        note=e instanceof ApiError&&e.message==='ocr_rate_limited'?(ru?'На сегодня лимит распознавания исчерпан. Впишите магазин, дату и сумму сами или откройте чек завтра.':'Today’s recognition limit is reached. Enter the store, date and total, or open this receipt tomorrow.'):(ru?'Не удалось прочитать чек. Фото сохранено — впишите магазин, дату и сумму.':'Could not read the receipt. The photo is saved — enter the store, date and total.');}
    }
    const data=row.review?.data??empty;
    let route:Place|null=null;
    if(row.review&&!saved)route=(await get(path+'/route') as {target:Place|null}).target;
    const learned=(await record<Record<string,string>>(memoryKey(user),{}))[shop(data.supplier)];
    if(!alive.current)return;
    const own=route?accounts.find(a=>samePlace(a,route!)):undefined,guess=learned&&(isBusinessCategory(learned)||quickPersonalCategories.some(c=>c===learned))?learned:suggestCategory(data);
    setReady({row,home,data,route,note});setSupplier(data.supplier);setDate(data.date);setTotal(plain(data.total_cents));setEditing(!data.supplier||!data.date||!data.total_cents);
    setWork(!!business&&(guess?isBusinessCategory(guess):own?own.kind==='business':true));setSingle(guess&&(business||!isBusinessCategory(guess))?guess:null);setCategories([]);setSplit(false);
  });
  useEffect(()=>{void open().catch(e=>{if(!alive.current)return;if(e instanceof ApiError&&e.status===401){onExpired();return;}setFailure(e instanceof Error?e.message:'offline');});},[attempt,onExpired]);

  let facts:ReceiptData|null=null;
  if(ready)try{facts=applyFacts(ready.data,{supplier,date:date.trim(),total:cents(total).toString()});}catch{/* The form shows what is still missing. */}
  const key=facts?`${facts.supplier}|${facts.date}|${facts.total_cents}`:'';
  const search=useEffectEvent(async(data:ReceiptData,searchKey:string)=>{
    const list=inbox??await loadInbox(accounts);if(alive.current&&!inbox)setInbox(list);
    const [feeds,report]=await Promise.allSettled([Promise.all(personals.map(async p=>({workspace:p.workspace,account:p.account,rows:(await readFeed(p,matchWindow(data.date))).rows}))),
      business?loadReport(business,{from:addDays(data.date,-10),to:addDays(data.date,10)}):Promise.resolve(null)]);
    if(!alive.current)return;
    const twin=report.status==='fulfilled'&&report.value?crmTwins(report.value,data)[0]:undefined;
    setFound({key:searchKey,match:feeds.status==='fulfilled'?bankMatch(data,feeds.value,new Set(list.usedBank)):null,twin:twin?`${dollars(twin.report_cents)}, ${dayTitle(twin.paid_at.slice(0,10),today,ru)}`:null,checked:feeds.status==='fulfilled'&&report.status==='fulfilled'});
  });
  useEffect(()=>{if(!key||saved)return;const timer=setTimeout(()=>{if(facts)void search(facts,key).catch(()=>{if(alive.current)setFound({key,match:null,twin:null,checked:false});});},400);return()=>clearTimeout(timer);},[key,saved]); // eslint-disable-line react-hooks/exhaustive-deps

  const result=found?.key===key?found:null,match=result?.match??null;
  const list=facts?.items.map((_,i)=>split&&categories.length===facts!.items.length?categories[i]:single)??[];
  const routed=ready?.route?accounts.find(a=>samePlace(a,ready.route!))??null:null;
  const paidFrom=match?personals.find(a=>samePlace(a,match)):routed;
  const someBusiness=list.some(isBusinessCategory),allBusiness=list.length>0&&list.every(isBusinessCategory);
  const personal=personals.find(a=>a.account===pay)??personals[0]??null;
  const twins=facts&&ready&&inbox?possibleReceiptDuplicates(facts,ready.row.hash,inbox.rows):[];
  const strange=!!facts&&(facts.date>today||facts.date<addDays(today,-550));
  const complete=!!facts&&isComplete(facts)&&list.every(Boolean);
  const message=(code:string)=>({receipt_business_card:ru?'Чек оплачен бизнес-картой, поэтому личным расходом его сохранить нельзя.':'This was paid with the business card, so it cannot be saved as personal.',receipt_personal_account_missing:ru?'Нет личного счёта, куда записать покупку.':'There is no personal account for this purchase.',
    receipt_wrong_account:ru?'Карта на чеке относится к другому счёту. Закройте чек и откройте снова.':'The card belongs to another account. Close and reopen the receipt.',bank_match_conflict:ru?'Эта оплата в банке уже связана с другим чеком.':'This bank payment is already linked to another receipt.',
    receipt_conflict:ru?'Чек изменился на другом устройстве. Закройте и откройте его снова.':'The receipt changed on another device. Close and reopen it.',receipt_classification_conflict:ru?'Категория изменилась на другом устройстве. Закройте и откройте чек снова.':'The category changed on another device. Close and reopen the receipt.'} as Record<string,string>)[code]??(ru?'Не удалось подтвердить сохранение. Нажмите «Сохранить» ещё раз — второй раз расход не запишется.':'Saving was not confirmed. Tap Save again — it will not be recorded twice.');

  async function guarded(task:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setError('');
    try{await task();}catch(e){if(!alive.current)return;if(e instanceof ApiError&&e.status===401){onExpired();return;}setError(message(e instanceof Error?e.message:''));}finally{lock.current=false;if(alive.current)setBusy(false);}}
  const save=()=>guarded(async()=>{
    if(!facts||!ready||!complete)return;
    const plan=planReceipt({categories:list,route:ready.route,match,business,personal,isPersonal:p=>accounts.find(a=>samePlace(a,p))?.kind==='personal'});
    // The same tap repeated keeps its ids; anything changed becomes a new command.
    const intent=JSON.stringify([facts,list,plan]);if(command.current?.key!==intent)command.current={key:intent,ids:uniqueIds()};
    const outcome=await saveReceipt(transport,{hash:ready.row.hash,home:ready.home,plan,data:facts,categories:list,business,ids:command.current.ids});
    if(!split&&single){const learned=await record<Record<string,string>>(memoryKey(user),{});await AsyncStorage.setItem(memoryKey(user),JSON.stringify({...learned,[shop(facts.supplier)]:single})).catch(()=>{});}
    refreshAll();
    onSaved(outcome==='already'?(ru?'Этот чек уже был сохранён раньше':'This receipt was already saved'):someBusiness?(ru?`Сохранено в расход бизнеса за ${monthName(facts.date,ru)} ${facts.date.slice(0,4)}`:`Saved to business expenses for ${monthName(facts.date,ru)} ${facts.date.slice(0,4)}`):(ru?`Сохранено в личные расходы за ${monthName(facts.date,ru)}`:`Saved to personal expenses for ${monthName(facts.date,ru)}`));
  });
  // A saved personal receipt: one item moved to a business or personal category, the receipt stays open.
  const recategorizeItem=(index:number,id:string)=>guarded(async()=>{
    if(!ready?.row.review)return;const items=ready.row.review.data.items;
    const now=savedCats??('row' in start?start.row.categories:null)??items.map(()=>null);
    const next=items.map((_,i)=>i===index?id:now[i]??null);
    if(next.some(c=>!c)){setSavedCats(next);setItem(null);return;}
    await classify(transport,ready.home,ready.row.hash,ready.row.review.id,next as ReceiptCategory[],business,randomUUID());
    if(!alive.current)return;setSavedCats(next);setItem(null);refreshAll();
    setDone(`${items[index].description||(ru?'Покупка':'Item')}: ${categoryTitle(id,ru)}${isBusinessCategory(id)?(ru?' — в расходах бизнеса':' — in business expenses'):(ru?' — личное':' — personal')}`);
  });
  const recategorize=(id:string)=>guarded(async()=>{
    if(!ready?.row.review)return;const next=ready.row.review.data.items.map(()=>id);
    await classify(transport,ready.home,ready.row.hash,ready.row.review.id,next,business,randomUUID());refreshAll();onSaved(`${ru?'Категория':'Category'}: ${categoryTitle(id,ru)}`);
  });
  const hide=()=>guarded(async()=>{if(!ready)return;const rows=await hiddenReceipts(user);await AsyncStorage.setItem(hiddenKey(user),JSON.stringify([...new Set([...rows,ready.row.hash])]));refreshAll();onSaved(ru?'Второй раз не добавляем: запчасть уже есть в CRM':'Not added twice: the part is already in the CRM');});
  const original=(download:boolean)=>guarded(async()=>{
    if(!ready)return;const data=await bytes(`${accountPath(ready.home)}/receipts/${ready.row.hash}/original`);
    if(download||ready.row.mime==='application/pdf'){await saveReceiptOriginal(data,ready.row.hash);return;}
    let raw='';for(let i=0;i<data.length;i+=8192)raw+=String.fromCharCode(...data.slice(i,i+8192));setPreview(`data:${ready.row.mime};base64,${btoa(raw)}`);
  });
  const chooseItem=(index:number,id:string)=>{setCategories(list.map((c,i)=>i===index?id:c));setSplit(true);setItem(null);};
  const options=work?quickBusinessCategories:quickPersonalCategories,close=ru?'Закрыть':'Close';

  if(failure)return <Sheet title={ru?'Чек':'Receipt'} closeLabel={close} onClose={onClose}>
    {failure==='no_account'?<Problem text={ru?'Нет счёта, куда можно добавить чек.':'There is no account to add a receipt to.'}/>:'file' in start?<Attention text={failure==='receipt_queue_full'?(ru?'На телефоне уже ждут отправки 20 чеков. Подключитесь к интернету и повторите.':'20 receipts are already waiting on this device. Connect and try again.'):failure==='receipt_storage_unavailable'?(ru?'Телефон не смог сохранить фото. Освободите место и нажмите «Повторить», не закрывая окно.':'The device could not store the photo. Free some space and retry without closing.'):(ru?'Нет связи. Фото сохранено на этом устройстве и отправится само. Чек появится в «Чеках».':'No connection. The photo is stored on this device and will be sent automatically. It will appear in Receipts.')}/>:<Problem text={ru?'Чек не открылся. Проверьте связь и повторите.':'The receipt did not open. Check the connection and retry.'}/>}
    <BigButton label={ru?'Повторить':'Retry'} onPress={()=>{setFailure('');setAttempt(n=>n+1);}}/></Sheet>;
  if(!ready)return <Sheet title={ru?'Чек':'Receipt'} closeLabel={close} onClose={onClose}><View style={{alignItems:'center',gap:16,paddingVertical:36}}><ActivityIndicator size="large" color={tone.green}/><Text style={{fontSize:20,fontWeight:'700',color:tone.ink}}>{ru?'Читаем чек…':'Reading the receipt…'}</Text>
    <Text style={[type.body,{textAlign:'center',color:tone.soft}]}>{ru?'Можно закрыть — фото сохранено, чек будет во вкладке «Чеки».':'You can close this. The photo is saved and will be in Receipts.'}</Text><Text style={[type.small,{textAlign:'center'}]}>{ru?'Текст с фото распознаёт сервис OpenAI.':'The text is recognized by OpenAI.'}</Text></View></Sheet>;
  // What the receipt picture shows: the saved receipt, or what is on the form right now.
  let typed:number|null=null;try{typed=total.trim()?cents(total):null;}catch{/* Not a number yet. */}
  const draft:ReceiptData={...ready.data,supplier:supplier.trim(),date:/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date.trim())?date.trim():'',total_cents:typed===null?null:typed.toString()};
  const businessCard=!!routed&&routed.kind!=='personal';
  const savedPersonal=saved&&ready.home.kind==='personal'&&ready.home.writable&&!!ready.row.review;
  const shownCats=savedCats??('row' in start?start.row.categories:null)??[];
  const itemMenu=saved?savedPersonal&&(ready.row.review?.data.items.length??0)>0:!!facts&&facts.items.length>0;
  const current=item===null?null:(saved?shownCats:list)[item]??null;
  const pickItem=(index:number,id:string)=>{if(saved)void recategorizeItem(index,id);else chooseItem(index,id);};
  const paper=saved?ready.data:facts??(ready.row.review||draft.supplier||draft.date||draft.total_cents?draft:null);
  return <Sheet title={supplier||(ru?'Новый чек':'New receipt')} closeLabel={close} onClose={onClose}>
    {!!ready.note&&<Attention text={ready.note}/>}
    {!!paper&&<PaperReceipt data={paper} categories={saved?shownCats:list} read={!!ready.row.review} ru={ru} disabled={busy}
      onItem={itemMenu?i=>setItem(item===i?null:i):undefined} openItem={item} menu={item===null?null:<>
        {business&&<><Text style={type.strong}>{ru?'Для бизнеса':'For the business'}</Text><CategoryPicker options={quickBusinessCategories} all selected={isBusinessCategory(current)?current:null} disabled={busy} onPick={id=>pickItem(item,id)} ru={ru}/></>}
        {!businessCard&&<><Text style={type.strong}>{ru?'Личное':'Personal'}</Text><CategoryPicker options={quickPersonalCategories} selected={current&&!isBusinessCategory(current)?current:null} disabled={busy} onPick={id=>pickItem(item,id)} ru={ru}/></>}</>}/>}
    {!!itemMenu&&<Text style={[type.small,{textAlign:'center'}]}>{ru?'Нажмите ⋯ у покупки, чтобы выбрать её категорию: для бизнеса или личное.':'Tap ⋯ next to an item to choose its category: business or personal.'}</Text>}
    {!!done&&<Text style={{fontSize:14,fontWeight:'600',color:tone.greenText}}>✓ {done}</Text>}
    {preview?<><Image accessibilityLabel={ru?'Фото чека':'Receipt photo'} source={{uri:preview}} resizeMode="contain" style={{width:'100%',height:460,borderRadius:12,backgroundColor:'#f4f7f5'}}/>
      <View style={{flexDirection:'row',justifyContent:'center',flexWrap:'wrap'}}><BigButton kind="link" label={ru?'Скрыть оригинал':'Hide the original'} onPress={()=>setPreview('')}/><BigButton kind="link" disabled={busy} label={ru?'Скачать оригинал':'Download original'} onPress={()=>void original(true)}/></View></>
      :<BigButton kind="plain" disabled={busy} label={ru?'Открыть оригинал':'Open the original'} onPress={()=>void original(false)}/>}
    {editing&&!saved?<><Field label={ru?'Магазин':'Store'} value={supplier} onChange={setSupplier}/><Field label={ru?'Дата на чеке (год-месяц-день)':'Date on the receipt (year-month-day)'} value={date} onChange={setDate} keyboard="numbers-and-punctuation" placeholder="2026-09-14"/><Field label={ru?'Сумма, $':'Total, $'} value={total} onChange={setTotal} keyboard="decimal-pad" placeholder="0.00"/></>
      :!saved&&<BigButton kind="link" label={ru?'Исправить магазин, дату или сумму':'Correct the store, date or total'} onPress={()=>setEditing(true)}/>}
    {!!facts&&!saved&&facts.date.slice(0,7)!==today.slice(0,7)&&<Attention text={ru?`Чек от ${dayTitle(facts.date,today,ru)} — попадёт в ${monthName(facts.date,ru)} ${facts.date.slice(0,4)}, хотя добавлен сегодня`:`Dated ${dayTitle(facts.date,today,ru)} — counted in ${monthName(facts.date,ru)} ${facts.date.slice(0,4)}, although added today`}/>}
    {strange&&!saved&&<Problem text={ru?'Проверьте дату: она в будущем или очень старая.':'Check the date: it is in the future or very old.'}/>}
    {twins.length>0&&!saved&&<Problem text={ru?'Похожий чек уже есть: тот же магазин, дата и сумма. Не сохраняйте его второй раз, если это та же покупка.':'A similar receipt exists: same store, date and total. Do not save it again if it is the same purchase.'}/>}
    {result?.twin&&!saved&&<><Attention text={ru?`Похоже, эта запчасть уже пришла из CRM: ${result.twin}`:`This part seems to be in the CRM already: ${result.twin}`}/><BigButton kind="plain" disabled={busy} label={ru?'Да, уже есть — не добавлять':'Yes, already there — do not add'} onPress={()=>void hide()}/></>}
    {saved?<>
      <Text style={{fontSize:15,fontWeight:'600',color:tone.greenText}}>{ru?'✓ Сохранён в расходах':'✓ Saved in expenses'}</Text>
      {ready.home.kind==='personal'&&ready.home.writable&&ready.row.review?<><Text style={type.h2}>{ru?'Одна категория на весь чек':'One category for the whole receipt'}</Text>
        {business&&<CategoryPicker all options={quickBusinessCategories} selected={null} disabled={busy} onPick={id=>void recategorize(id)} ru={ru}/>}<Text style={type.small}>{ru?'Личные категории':'Personal categories'}</Text><CategoryPicker options={quickPersonalCategories} selected={null} disabled={busy} onPick={id=>void recategorize(id)} ru={ru}/></>
        :<Text style={type.small}>{ru?'Категорию можно поменять во вкладке «Бизнес»: нажмите на этот расход.':'To change the category, tap this expense in Business.'}</Text>}
    </>:<>
      {!!business&&<View style={{flexDirection:'row',alignItems:'center',gap:12,backgroundColor:'#f4f7f5',borderRadius:14,padding:14}}><View style={{flex:1}}><Text style={type.strong}>{ru?'Расход бизнеса':'Business expense'}</Text><Text style={type.small}>{work?(facts?(ru?`войдёт в отчёт ${facts.date.slice(0,4)} года`:`goes into the ${facts.date.slice(0,4)} report`):(ru?'войдёт в отчёт для бухгалтера':'goes into the accountant report')):(ru?'сейчас: личная покупка':'now: a personal purchase')}</Text></View>
        <Switch accessibilityLabel={ru?'Расход бизнеса':'Business expense'} value={work} disabled={busy} trackColor={{true:tone.green,false:'#c9d6cf'}} onValueChange={value=>{setWork(value);setSingle(null);setSplit(false);setCategories([]);}}/></View>}
      {!split&&<><Text style={type.h2}>{ru?'Категория':'Category'}</Text><CategoryPicker key={work?'business':'personal'} all={work} options={options} selected={single} disabled={busy} onPick={setSingle} ru={ru}/></>}
      {split&&<BigButton kind="link" label={ru?'Одна категория на весь чек':'One category for everything'} onPress={()=>{setSplit(false);setCategories([]);setItem(null);}}/>}
      {!!facts&&(match&&paidFrom?<Text style={{fontSize:14,fontWeight:'600',color:tone.greenText}}>✓ {match.row.pending?(ru?'Оплата ожидает банк':'Payment pending at the bank'):(ru?'Нашли оплату':'Payment found')}: {paidFrom.name}, {dayTitle(match.row.paid_on,today,ru)}, {dollars(match.row.cents)}</Text>
        :routed?<Text style={type.small}>{ru?'Оплачено картой счёта':'Paid with the card of'}: {routed.name}</Text>
        :!result?<Text style={type.small}>{ru?'Ищем оплату в банке…':'Looking for the bank payment…'}</Text>
        :<Text style={type.small}>{result.checked?(ru?'Оплату в банке не нашли — сохраним по чеку.':'No bank payment found — saved from the receipt.'):(ru?'Банк сейчас проверить не удалось — сохраним по чеку.':'The bank could not be checked now — saved from the receipt.')}</Text>)}
      {!!facts&&!match&&!routed&&!allBusiness&&list.every(Boolean)&&personals.length>1&&<><Text style={type.h2}>{ru?'С какого счёта оплачено?':'Which account paid?'}</Text><View style={{gap:8}}>{personals.map(a=><Tap key={a.account} label={a.name} selected={a.account===personal?.account} onPress={()=>setPay(a.account)} style={{minHeight:48,borderRadius:12,borderWidth:1,paddingHorizontal:14,justifyContent:'center',borderColor:a.account===personal?.account?tone.green:tone.border}}><Text style={type.strong}>{a.name}</Text></Tap>)}</View></>}
      {!!error&&<Problem text={error}/>}
      <BigButton label={ru?'Сохранить':'Save'} busy={busy} disabled={!complete||!result||!ready.home.writable} onPress={()=>void save()}/>
      {!!facts&&!list.every(Boolean)&&<Text style={[type.small,{textAlign:'center'}]}>{ru?'Выберите категорию, и можно сохранять.':'Choose a category to save.'}</Text>}
      {!facts&&<Text style={[type.small,{textAlign:'center'}]}>{ru?'Нужны магазин, дата и сумма.':'The store, date and total are required.'}</Text>}
    </>}
    {saved&&!!error&&<Problem text={error}/>}
  </Sheet>;
}

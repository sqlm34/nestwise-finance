import {businessReceiptCategories,classifyReceipt,isBusinessCategory,type ReceiptCategory,type ReceiptClassification} from './receipt-classification';
import {personalCategories} from './personal-documents';
import {transactionAmount} from './transaction-label';
import {localToday} from './local-time';
import {validatePeriod,type Period} from './period-insights';
import type {JournalTransaction} from './journal';
import type {Allocation,Report,ReportLine,ReportReceipt} from './accountant-report';
import type {ReceiptData} from './receipt';

/** Presentation rules for the four simple tabs. Nothing here changes a stored record. */
export type PeriodKind='month'|'year';
const dayMs=86_400_000;
const iso=(date:Date)=>date.toISOString().slice(0,10);
const at=(day:string)=>new Date(day+'T00:00:00Z');
export function addDays(day:string,step:number){return iso(new Date(+at(day)+step*dayMs));}
export function dayDistance(from:string,to:string){return Math.round((+at(to)-+at(from))/dayMs);}
export function calendarPeriod(kind:PeriodKind,day:string):Period{
  const start=at(day);if(!Number.isFinite(+start))throw new Error('invalid_filters');
  start.setUTCDate(1);if(kind==='year')start.setUTCMonth(0);
  const end=new Date(start);end.setUTCMonth(end.getUTCMonth()+(kind==='year'?12:1));end.setUTCDate(0);
  const period={from:iso(start),to:iso(end)};validatePeriod(period);return period;
}
export function shiftPeriod(kind:PeriodKind,period:Period,step:number):Period{
  const start=at(period.from);
  if(kind==='year')start.setUTCFullYear(start.getUTCFullYear()+step);else start.setUTCMonth(start.getUTCMonth()+step);
  return calendarPeriod(kind,iso(start));
}
const monthsRu=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
const monthsInRu=['январе','феврале','марте','апреле','мае','июне','июле','августе','сентябре','октябре','ноябре','декабре'];
const monthsToRu=['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];
const monthsOfRu=['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
const monthsEn=['January','February','March','April','May','June','July','August','September','October','November','December'];
const month=(day:string)=>Number(day.slice(5,7))-1;
export function periodTitle(kind:PeriodKind,period:Period,ru:boolean){
  const year=period.from.slice(0,4);
  if(kind==='year')return ru?`${year} год`:year;
  return `${(ru?monthsRu:monthsEn)[month(period.from)]} ${year}`;
}
/** "в ноябре" / "in November" */
export function inPeriod(kind:PeriodKind,period:Period,ru:boolean){
  const year=period.from.slice(0,4);
  if(kind==='year')return ru?`в ${year} году`:`in ${year}`;
  return ru?`в ${monthsInRu[month(period.from)]}`:`in ${monthsEn[month(period.from)]}`;
}
/** "сентябрь" as in "добавлен в сентябрь" */
export function monthName(day:string,ru:boolean){return (ru?monthsToRu:monthsEn)[month(day)];}
export function dayTitle(day:string,today:string,ru:boolean){
  const text=ru?`${Number(day.slice(8,10))} ${monthsOfRu[month(day)]}`:`${monthsEn[month(day)]} ${Number(day.slice(8,10))}`;
  if(day===today)return `${ru?'Сегодня':'Today'}, ${text}`;
  return day.slice(0,4)===today.slice(0,4)?text:`${text} ${day.slice(0,4)}`;
}
/** $1,234.56 without floating point; accounts here are US dollars only. */
export function dollars(cents:bigint|string,plus=false){
  const n=BigInt(cents),absolute=n<0n?-n:n;
  return `${n<0n?'−':plus&&n>0n?'+':''}$${(absolute/100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g,',')}.${(absolute%100n).toString().padStart(2,'0')}`;
}

// ---- Categories -----------------------------------------------------------
export const quickBusinessCategories=['tax_01','tax_06','tax_37','tax_33','tax_08','tax_05','tax_14','tax_35','tax_21'] as const;
export const quickPersonalCategories=['groceries','dining','household','transport','health','clothing','other'] as const;
const friendly:Record<string,[string,string]>={
  tax_00:['Приход','Income'],tax_01:['Запчасти','Parts'],tax_06:['Бензин и машина','Fuel and vehicle'],tax_37:['Инструменты','Tools'],
  tax_33:['Расходные материалы','Supplies'],tax_08:['Питание по работе','Business meals'],tax_35:['Телефон','Phone'],tax_14:['Страховка','Insurance'],
  tax_21:['Прочее','Other'],none:['Без категории','No category'],mixed:['Несколько категорий','Several categories'],rest:['Остальное','Everything else'],
  food:['Продукты и кафе','Food'],shopping:['Покупки','Shopping'],home:['Дом','Home'],car:['Бензин и транспорт','Fuel and transport'],travel:['Поездки','Travel'],
  health:['Здоровье','Health'],bills:['Жильё и счета','Rent and bills'],services:['Услуги','Services'],bank:['Банк и кредиты','Bank and loans'],fun:['Отдых','Fun'],
  moves:['Переводы','Transfers'],business:['Для бизнеса','For the business'],unknown:['Прочее','Other'],
};
export function categoryTitle(id:string|null,ru:boolean):string{
  const known=friendly[id??'none'];if(known)return known[ru?0:1];
  const found=[...businessReceiptCategories,...personalCategories].find(c=>c.id===id);
  return found?.[ru?'ru':'en']??(ru?'Прочее':'Other');
}
const suppliers:[RegExp,string][]=[
  [/marcone|reliable\s*parts|encompass|appliance\s*parts|repair\s*clinic|parts\s*select|parts\s*town|1st\s*source|first\s*source|sundberg|dey\s*(appliance|distrib)|v\s*&\s*v/i,'tax_01'],
  [/\bshell\b|\bbp\b|speedway|marathon|exxon|\bmobil\b|circle\s*k|sunoco|chevron|thorntons?|phillips\s*66|getgo|love'?s\s*travel|pilot\s*(travel|flying)|casey'?s|valero|citgo|\bfuel\b|\bgas\s*station\b/i,'tax_06'],
  [/home\s*depot|lowe'?s\b|harbor\s*freight|menards|ace\s*hardware|grainger|northern\s*tool/i,'tax_37'],
  [/verizon|t-?mobile|at\s*&\s*t\b/i,'tax_35'],[/staples|office\s*depot|officemax/i,'tax_22'],
  [/kroger|\baldi\b|meijer|walmart|costco|\btarget\b|whole\s*foods|trader\s*joe|sam'?s\s*club/i,'groceries'],
  [/mcdonald|starbucks|\bcafe\b|coffee|pizza|restaurant|\bgrill\b|chick-?fil|taco\s*bell|wendy'?s|subway|dunkin/i,'dining'],
  [/\bcvs\b|walgreens|pharmacy/i,'health'],
];
/** A starting point the owner sees and can change before saving. Unknown stores stay empty. */
export function suggestCategory(data:Pick<ReceiptData,'supplier'|'items'>):ReceiptCategory{
  const match=suppliers.find(([pattern])=>pattern.test(data.supplier));if(match)return match[1];
  return data.items.some(i=>/unleaded|\bdiesel\b|\bgallons?\b/i.test(i.description))?'tax_06':null;
}

// ---- Business tab and tax report ------------------------------------------
// CRM already says what each amount is. An explicit saved category always wins.
const crmDefaults:Partial<Record<string,string>>={receipts:'tax_00',refunds:'tax_00',parts_cost:'tax_01',fees:'tax_07'};
export function withCrmDefaults(report:Report):Report{
  return {...report,data:{...report.data,lines:report.data.lines.map(line=>{
    const category=line.mapping?undefined:crmDefaults[line.code];
    return category?{...line,mapping:{id:'',revision:0,allocations:[{category,cents:line.report_cents}],actor:'',created_at:''}}:line;
  })}};
}
const income=(line:ReportLine)=>line.code==='receipts'||line.code==='refunds';
export type BusinessRow={key:string;date:string;order:string;kind:'income'|'refund'|'parts'|'expense';cents:bigint;category:string|null;line?:ReportLine;receipt?:ReportReceipt};
/** Reports split periods by UTC time. Show the local day of a payment, but never outside the period that counts it. */
function paymentDay(paid:string,data:Report['data']){
  if(/T00:00:00(\.0+)?Z$/.test(paid))return paid.slice(0,10);
  const day=localToday(new Date(paid));return day<data.from?data.from:day>data.to?data.to:day;
}
const oneCategory=(allocations:Allocation[])=>allocations.length===1?allocations[0].category:allocations.length?'mixed':null;
export function businessView(source:Report){
  const report=withCrmDefaults(source),buckets=new Map<string,bigint>();let received=0n,refunds=0n,expense=0n;
  const add=(id:string,cents:bigint)=>buckets.set(id,(buckets.get(id)??0n)+cents);
  const rows:BusinessRow[]=report.data.lines.map(line=>{
    const cents=BigInt(line.report_cents),allocations=line.mapping?.allocations??[];
    if(income(line)){if(line.code==='refunds')refunds-=cents;else received+=cents;}
    else{expense+=cents;if(allocations.length)allocations.forEach(a=>add(a.category,BigInt(a.cents)));else add('none',cents);}
    return {key:line.transaction_id+':'+line.line,date:paymentDay(line.paid_at,report.data),order:line.paid_at,line,category:oneCategory(allocations),
      cents:income(line)?cents:-cents,kind:line.code==='refunds'?'refund':line.code==='receipts'?'income':line.code==='parts_cost'?'parts':'expense'};
  });
  for(const receipt of report.data.receipt_expenses??[]){
    expense+=BigInt(receipt.total_cents);receipt.allocations.forEach(a=>add(a.category,BigInt(a.cents)));
    rows.push({key:'receipt:'+receipt.id,date:receipt.paid_on,order:receipt.paid_on,kind:'expense',cents:-BigInt(receipt.total_cents),category:oneCategory(receipt.allocations),receipt});
  }
  rows.sort((a,b)=>a.date<b.date?1:a.date>b.date?-1:a.order<b.order?1:a.order>b.order?-1:a.key<b.key?-1:1);
  return {income:received-refunds,refunds,expense,net:received-refunds-expense,rows,
    buckets:[...buckets].filter(([,cents])=>cents!==0n).map(([id,cents])=>({id,cents})).sort((a,b)=>a.cents===b.cents?a.id.localeCompare(b.id):a.cents>b.cents?-1:1),
    uncategorized:source.data.lines.filter(line=>line.code==='expenses'&&!line.mapping),
    pendingReceipts:Number(source.data.receipt_pending??0)};
}
/** Keeps the biggest buckets readable and folds the rest without losing a cent. */
export function topBuckets(buckets:{id:string;cents:bigint}[],limit:number){
  if(buckets.length<=limit)return buckets;
  return [...buckets.slice(0,limit-1),{id:'rest',cents:buckets.slice(limit-1).reduce((n,b)=>n+b.cents,0n)}];
}
/** Parts already delivered by the CRM that look like the purchase on this receipt. */
export function crmTwins(report:Report,data:ReceiptData){
  const amounts=new Set([data.total_cents,...data.items.map(i=>i.cents)].filter((c):c is string=>!!c&&c!=='0'));
  return report.data.lines.filter(l=>l.code==='parts_cost'&&amounts.has(l.report_cents)&&Math.abs(dayDistance(l.paid_at.slice(0,10),data.date))<=10);
}

// ---- Personal tab ---------------------------------------------------------
export type FeedRow={id:string;paid_on:string;name:string;cents:string;pending:boolean;category:string;currency:string};
export type PersonalExpense={hash:string;paid_on:string;bank_id:string|null;operation_id:string|null;item_categories:string[];data:ReceiptData;classification?:ReceiptClassification|null};
export type MoneyRow={key:string;account:string;date:string;name:string;cents:bigint;pending:boolean;transfer:boolean;bankTransfer:boolean;transaction?:string;receipt?:string;parts:{id:string;cents:bigint}[]};
const plaid:Record<string,string>={FOOD_AND_DRINK:'food',GENERAL_MERCHANDISE:'shopping',HOME_IMPROVEMENT:'home',TRANSPORTATION:'car',TRAVEL:'travel',MEDICAL:'health',PERSONAL_CARE:'health',
  RENT_AND_UTILITIES:'bills',GENERAL_SERVICES:'services',GOVERNMENT_AND_NON_PROFIT:'services',BANK_FEES:'bank',LOAN_PAYMENTS:'bank',ENTERTAINMENT:'fun',TRANSFER_IN:'moves',TRANSFER_OUT:'moves'};
const personalGroup:Record<string,string>={groceries:'food',dining:'food',household:'home',transport:'car',health:'health',clothing:'shopping',children:'shopping',pets:'shopping',entertainment:'fun',subscriptions:'services',utilities:'bills',other:'unknown'};
function receiptParts(expense:PersonalExpense){
  const totals=new Map<string,bigint>();
  classifyReceipt(expense.data,expense.classification?.categories??expense.item_categories).items.forEach(i=>{
    const id=isBusinessCategory(i.category)?'business':personalGroup[i.category??'other']??'unknown';totals.set(id,(totals.get(id)??0n)+BigInt(i.gross_cents));});
  return [...totals].filter(([,cents])=>cents>0n).map(([id,cents])=>({id,cents}));
}
/**
 * One purchase can be known twice: as a bank withdrawal and as a receipt or a
 * manual entry saved before the bank delivered it. Show and count it once.
 */
export function personalRows(account:string,feed:FeedRow[],journal:JournalTransaction[],expenses:PersonalExpense[]):MoneyRow[]{
  const byBank=new Map(expenses.filter(e=>e.bank_id).map(e=>[e.bank_id!,e])),byOperation=new Map(expenses.filter(e=>e.operation_id).map(e=>[e.operation_id!,e]));
  const used=new Set<string>();
  const fromJournal=[...journal].filter(row=>row.paid_at).sort((a,b)=>a.paid_at!<b.paid_at!?-1:1).map((row):MoneyRow=>{
    const cents=transactionAmount(row),date=row.paid_at!.slice(0,10),expense=byOperation.get(row.source_event_id),transfer=row.entries.some(e=>e.code==='transfers');
    const twin=feed.filter(f=>!used.has(f.id)&&!byBank.has(f.id)&&BigInt(f.cents)===cents).map(f=>({f,distance:dayDistance(date,f.paid_on)}))
      .filter(x=>x.distance>=-3&&x.distance<=7).sort((a,b)=>Number(a.f.pending)-Number(b.f.pending)||Math.abs(a.distance)-Math.abs(b.distance))[0]?.f;
    if(twin)used.add(twin.id);
    return {key:'journal:'+row.id,account,date,name:expense?.data.supplier??twin?.name??row.customer_name??'',cents,pending:false,transfer,bankTransfer:transfer||!!twin?.category.startsWith('TRANSFER_'),transaction:row.id,
      ...(expense?{receipt:expense.hash}:{}),parts:cents>=0n?[]:expense?receiptParts(expense):[{id:twin?plaid[twin.category]??'unknown':'unknown',cents:-cents}]};
  });
  const fromBank=feed.filter(f=>!used.has(f.id)).map((f):MoneyRow=>{
    const cents=BigInt(f.cents),expense=byBank.get(f.id);
    return {key:'bank:'+f.id,account,date:expense?expense.paid_on.slice(0,10):f.paid_on,name:expense?.data.supplier??f.name,cents,pending:f.pending,transfer:false,bankTransfer:f.category.startsWith('TRANSFER_'),
      ...(expense?{receipt:expense.hash}:{}),parts:cents>=0n?[]:expense?receiptParts(expense):[{id:plaid[f.category]??'unknown',cents:-cents}]};
  });
  return [...fromJournal,...fromBank].filter(row=>row.cents!==0n);
}
/** Money moved between two of the owner's accounts is neither income nor spending. */
export function markTransfers(rows:MoneyRow[]):MoneyRow[]{
  const own=new Set<string>(),incoming=rows.filter(r=>!r.pending&&r.cents>0n);
  for(const out of rows.filter(r=>!r.pending&&r.cents<0n&&!r.receipt)){
    const pair=incoming.filter(r=>!own.has(r.key)&&r.account!==out.account&&r.cents===-out.cents&&(r.bankTransfer||out.bankTransfer)&&Math.abs(dayDistance(out.date,r.date))<=5)
      .sort((a,b)=>Math.abs(dayDistance(out.date,a.date))-Math.abs(dayDistance(out.date,b.date)))[0];
    if(pair){own.add(pair.key);own.add(out.key);}
  }
  return rows.map(r=>own.has(r.key)?{...r,transfer:true}:r);
}
export function personalView(all:MoneyRow[],period:Period){
  const rows=all.filter(r=>r.date>=period.from&&r.date<=period.to).sort((a,b)=>a.date<b.date?1:a.date>b.date?-1:a.key<b.key?-1:1);
  const counted=rows.filter(r=>!r.pending&&!r.transfer),buckets=new Map<string,bigint>();let received=0n,spent=0n;
  for(const row of counted){if(row.cents>0n)received+=row.cents;else spent-=row.cents;row.parts.forEach(p=>buckets.set(p.id,(buckets.get(p.id)??0n)+p.cents));}
  return {rows,income:received,expense:spent,net:received-spent,transfers:rows.filter(r=>r.transfer).length,pending:rows.filter(r=>r.pending).length,
    buckets:[...buckets].map(([id,cents])=>({id,cents})).sort((a,b)=>a.cents===b.cents?a.id.localeCompare(b.id):a.cents>b.cents?-1:1)};
}
type Feed={connection:unknown;rows:FeedRow[];count?:number};
/** The server returns at most 500 rows. Split the dates until nothing is cut off. */
export async function loadFeed<T extends Feed>(period:Period,read:(period:Period)=>Promise<T>):Promise<T>{
  const days=dayDistance(period.from,period.to);
  const split=async()=>{const middle=addDays(period.from,Math.floor(days/2));
    const [a,b]=await Promise.all([loadFeed({from:period.from,to:middle},read),loadFeed({from:addDays(middle,1),to:period.to},read)]);
    return {...b,rows:[...b.rows,...a.rows],count:b.rows.length+a.rows.length};};
  if(days>365)return split();
  const page=await read(period);if(!Array.isArray(page.rows))throw new Error('invalid_bank_feed');
  if(!page.connection||page.count===undefined||page.count<=page.rows.length)return page;
  if(days<1)throw new Error('incomplete_bank_feed');
  return split();
}

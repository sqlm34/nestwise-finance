import React,{useState} from 'react';
import {ActivityIndicator,Modal,Pressable,ScrollView,Text,TextInput,View,useWindowDimensions,type TextStyle,type ViewStyle} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {ChevronLeft,ChevronRight} from 'lucide-react-native';
import {colors} from '../components/ui';
import {calendarPeriod,categoryTitle,dollars,periodTitle,shiftPeriod,type PeriodKind} from '../domain/simple-finance';
import {localToday} from '../domain/local-time';
import {businessReceiptCategories} from '../domain/receipt-classification';
import type {Period} from '../domain/period-insights';

export const tone={ink:colors.ink,soft:'#5e7369',green:colors.green,greenText:'#0f6b4c',pale:'#e1f2e9',line:'#eef3f0',border:colors.line,amber:'#7a5418',amberBg:'#fbf2df',amberLine:'#f0dec0',red:colors.red,redBg:'#fceeee'};
export const type:Record<'title'|'big'|'h2'|'body'|'strong'|'small',TextStyle>={
  title:{fontSize:24,fontWeight:'800',letterSpacing:-0.6,color:tone.ink},big:{fontSize:34,fontWeight:'800',letterSpacing:-1.1,color:tone.ink,fontVariant:['tabular-nums']},
  h2:{fontSize:16,fontWeight:'700',color:tone.ink},body:{fontSize:15,color:tone.ink,lineHeight:21},strong:{fontSize:15,fontWeight:'600',color:tone.ink},small:{fontSize:13,color:tone.soft,lineHeight:18},
};
export function Panel({children,style}:{children:React.ReactNode;style?:ViewStyle}){return <View style={[{backgroundColor:'#fff',borderRadius:20,padding:18,gap:12},style]}>{children}</View>;}
export function Tap({label,onPress,children,style,disabled=false,selected}:{label:string;onPress:()=>void;children:React.ReactNode;style?:ViewStyle;disabled?:boolean;selected?:boolean}){
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled,...(selected===undefined?{}:{selected})}} disabled={disabled} onPress={onPress} style={({pressed})=>[style,{opacity:disabled?0.45:pressed?0.7:1}]}>{children}</Pressable>;
}
export function BigButton({label,onPress,kind='primary',disabled=false,busy=false}:{label:string;onPress:()=>void;kind?:'primary'|'plain'|'link'|'danger';disabled?:boolean;busy?:boolean}){
  const color=kind==='primary'?'#fff':kind==='danger'?tone.red:kind==='link'?tone.green:tone.ink;
  return <Tap label={label} onPress={onPress} disabled={disabled||busy} style={{minHeight:kind==='link'?44:52,borderRadius:14,paddingHorizontal:16,paddingVertical:10,alignItems:'center',justifyContent:'center',flexDirection:'row',gap:10,
    backgroundColor:kind==='primary'?tone.green:kind==='link'?'transparent':'#fff',borderWidth:kind==='plain'||kind==='danger'?1:0,borderColor:tone.border}}>
    {busy&&<ActivityIndicator color={color}/>}<Text style={{fontSize:kind==='primary'?16:15,fontWeight:kind==='primary'?'700':'600',color,textAlign:'center'}}>{label}</Text></Tap>;
}
export function Chip({label,selected,onPress,disabled}:{label:string;selected:boolean;onPress:()=>void;disabled?:boolean}){
  return <Tap label={label} selected={selected} disabled={disabled} onPress={onPress} style={{minHeight:44,paddingHorizontal:14,borderRadius:22,borderWidth:1,justifyContent:'center',borderColor:selected?'#b9decb':tone.border,backgroundColor:selected?tone.pale:'#fff'}}>
    <Text style={{fontSize:14,fontWeight:'600',color:selected?tone.greenText:tone.ink}}>{label}</Text></Tap>;
}
export function Chips({children}:{children:React.ReactNode}){return <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:8}} style={{flexGrow:0}}>{children}</ScrollView>;}
/** Two small choices side by side; the current one is white. */
export function Segments<T extends string>({items,value,onChange}:{items:{id:T;text:string;label?:string}[];value:T;onChange:(id:T)=>void}){
  return <View style={{flexDirection:'row',backgroundColor:'#e6eee9',borderRadius:12,padding:3}}>{items.map(i=><Tap key={i.id} selected={value===i.id} label={i.label??i.text} onPress={()=>onChange(i.id)}
    style={{minHeight:40,minWidth:44,paddingHorizontal:14,borderRadius:9,alignItems:'center',justifyContent:'center',backgroundColor:value===i.id?'#fff':'transparent'}}><Text style={{fontSize:14,fontWeight:'600',color:value===i.id?tone.ink:tone.soft}}>{i.text}</Text></Tap>)}</View>;
}
export function LanguageSwitch({ru,setRussian}:{ru:boolean;setRussian:(ru:boolean)=>void}){
  return <Segments value={ru?'ru':'en'} onChange={id=>setRussian(id==='ru')} items={[{id:'ru',text:'RU',label:'Русский'},{id:'en',text:'EN',label:'English'}]}/>;
}
/** The one thing that needs the owner's attention on a tab. */
export function Attention({text,onPress}:{text:string;onPress?:()=>void}){
  const body=<Text style={{fontSize:15,fontWeight:'600',color:tone.amber}}>{text}</Text>,style:ViewStyle={minHeight:52,borderRadius:14,borderWidth:1,borderColor:tone.amberLine,backgroundColor:tone.amberBg,paddingHorizontal:16,paddingVertical:12,justifyContent:'center'};
  return onPress?<Tap label={text} onPress={onPress} style={style}>{body}</Tap>:<View accessibilityRole="alert" style={style}>{body}</View>;
}
export function Problem({text}:{text:string}){return <View accessibilityRole="alert" style={{borderRadius:14,backgroundColor:tone.redBg,padding:14}}><Text style={{fontSize:14,lineHeight:20,color:tone.red}}>{text}</Text></View>;}
export function Loading({label}:{label:string}){return <View style={{padding:28,alignItems:'center'}}><ActivityIndicator accessibilityLabel={label} color={tone.green}/></View>;}
export function Empty({text}:{text:string}){return <Text style={[type.small,{textAlign:'center',paddingVertical:20}]}>{text}</Text>;}

export function usePeriod(initial:PeriodKind){
  const [kind,setKind]=useState<PeriodKind>(initial),[period,setPeriod]=useState<Period>(()=>calendarPeriod(initial,localToday()));
  const today=localToday();
  return {kind,period,last:period.to>=today,shift:(step:number)=>setPeriod(p=>shiftPeriod(kind,p,step)),
    choose:(next:PeriodKind)=>{setKind(next);setPeriod(p=>calendarPeriod(next,next==='month'&&p.from<=today&&p.to>=today?today:next==='month'?p.to:p.from));}};
}
export function PeriodBar({value,ru,both=true}:{value:ReturnType<typeof usePeriod>;ru:boolean;both?:boolean}){
  const arrow:ViewStyle={width:44,height:44,alignItems:'center',justifyContent:'center'};
  return <View style={{flexDirection:'row',alignItems:'center',justifyContent:both?'space-between':'center',gap:4,flexWrap:'wrap'}}>
    <View style={{flexDirection:'row',alignItems:'center'}}>
      <Tap label={ru?'Предыдущий период':'Previous period'} onPress={()=>value.shift(-1)} style={arrow}><ChevronLeft size={22} color={tone.soft}/></Tap>
      <Text accessibilityLiveRegion="polite" style={{fontSize:16,fontWeight:'600',color:tone.ink}}>{periodTitle(value.kind,value.period,ru)}</Text>
      <Tap label={ru?'Следующий период':'Next period'} disabled={value.last} onPress={()=>value.shift(1)} style={arrow}><ChevronRight size={22} color={tone.soft}/></Tap>
    </View>
    {both&&<Segments value={value.kind} onChange={value.choose} items={[{id:'month',text:ru?'Месяц':'Month'},{id:'year',text:ru?'Год':'Year'}]}/>}
  </View>;
}
const palette:Record<string,string>={tax_01:'#c08a2e',tax_06:'#3e9c7a',tax_37:'#5b7fa8',food:'#137c5a',car:'#c08a2e',home:'#3e9c7a',shopping:'#5b7fa8',fun:'#b5677f',business:'#137c5a',none:'#a34242'};
export function Summary({net,income,expense,incomeNote,expenseNote,hint,buckets=[],ru}:{net:bigint;income:bigint;expense:bigint;incomeNote:string;expenseNote:string;hint?:string;buckets?:{id:string;cents:bigint}[];ru:boolean}){
  const box=(label:string,note:string,value:string,good:boolean,children?:React.ReactNode)=><View style={{backgroundColor:good?colors.pale:colors.bg,borderRadius:12,paddingHorizontal:12,paddingVertical:10,gap:7}}>
    <View style={{flexDirection:'row',alignItems:'center',gap:10}}><View style={{flex:1}}><Text style={type.strong}>{label}</Text><Text style={type.small}>{note}</Text></View>
      <Text style={{fontSize:18,fontWeight:'700',fontVariant:['tabular-nums'],color:good?tone.greenText:tone.ink}}>{value}</Text></View>{children}</View>;
  return <Panel><View accessible accessibilityLabel={`${ru?'Итог':'Balance'}: ${dollars(net)}`}><Text style={{fontSize:14,color:tone.soft}}>{ru?'Итог':'Balance'}</Text>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={type.big}>{dollars(net)}</Text>{!!hint&&<Text style={{fontSize:13,fontWeight:'600',color:tone.greenText}}>{hint}</Text>}</View>
    <View style={{gap:6}}>{box(ru?'Приход':'Income',incomeNote,dollars(income),true)}
      {box(ru?'Расход':'Expenses',expenseNote,dollars(-expense),false,buckets.map(b=><View key={b.id} style={{flexDirection:'row',alignItems:'center',gap:8}}><View style={{width:8,height:8,borderRadius:4,backgroundColor:palette[b.id]??'#9ab3a7'}}/>
        <Text style={{flex:1,fontSize:14,color:tone.ink}}>{categoryTitle(b.id,ru)}</Text><Text style={{fontSize:14,color:'#3b5249',fontVariant:['tabular-nums']}}>{dollars(b.cents)}</Text></View>))}</View>
  </Panel>;
}
/** Money in and money out for a period, both as plain amounts: the labels already say which way it went. */
export function Flow({income,expense,incomeNote,expenseNote,ru}:{income:bigint;expense:bigint;incomeNote:string;expenseNote:string;ru:boolean}){
  const box=(label:string,note:string,value:bigint,good:boolean)=><View style={{flex:1,minWidth:140,backgroundColor:good?colors.pale:colors.bg,borderRadius:12,paddingHorizontal:12,paddingVertical:10,gap:2}}>
    <Text style={type.strong}>{label}</Text><Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={{fontSize:20,fontWeight:'700',fontVariant:['tabular-nums'],color:good?tone.greenText:tone.ink}}>{dollars(value)}</Text>
    <Text style={type.small}>{note}</Text></View>;
  return <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>{box(ru?'Приход':'Income',incomeNote,income,true)}{box(ru?'Расход':'Expenses',expenseNote,expense,false)}</View>;
}
export function Bars({title,buckets,ru}:{title:string;buckets:{id:string;cents:bigint}[];ru:boolean}){
  const top=buckets.reduce((n,b)=>b.cents>n?b.cents:n,1n);
  return <Panel><Text accessibilityRole="header" style={type.h2}>{title}</Text>{buckets.map(b=><View key={b.id} style={{gap:5}}>
    <View style={{flexDirection:'row',justifyContent:'space-between',gap:10}}><Text style={{flex:1,fontSize:14,color:tone.ink}}>{categoryTitle(b.id,ru)}</Text><Text style={{fontSize:14,fontWeight:'600',fontVariant:['tabular-nums'],color:tone.ink}}>{dollars(b.cents)}</Text></View>
    <View style={{height:8,borderRadius:4,backgroundColor:'#eef3f0'}}><View style={{height:8,borderRadius:4,backgroundColor:palette[b.id]??'#9ab3a7',width:`${b.cents>0n?Math.max(2,Number(b.cents*100n/top)):0}%`}}/></View></View>)}</Panel>;
}
export function Line({title,note,amount,color=tone.ink,noteColor=tone.soft,icon,last,onPress,badge}:{title:string;note:string;amount:string;color?:string;noteColor?:string;icon?:{text:string;bg:string;color:string};last:boolean;onPress?:()=>void;badge?:{text:string;amber?:boolean}|null}){
  const body=<>{icon&&<View accessible={false} style={{width:36,height:36,borderRadius:18,backgroundColor:icon.bg,alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:15,fontWeight:'700',color:icon.color}}>{icon.text}</Text></View>}
    <View style={{flex:1,gap:2}}><Text numberOfLines={1} style={type.strong}>{title}</Text><Text style={[type.small,{color:noteColor}]}>{note}</Text>
      {badge&&<Text style={{alignSelf:'flex-start',fontSize:12,fontWeight:'600',overflow:'hidden',borderRadius:6,paddingHorizontal:7,paddingVertical:2,marginTop:2,color:badge.amber?tone.amber:tone.greenText,backgroundColor:badge.amber?tone.amberBg:tone.pale}}>{badge.text}</Text>}</View>
    <Text style={{fontSize:15,fontWeight:'700',fontVariant:['tabular-nums'],color}}>{amount}</Text></>;
  const style:ViewStyle={flexDirection:'row',alignItems:'center',gap:12,minHeight:58,paddingVertical:10,borderBottomWidth:last?0:1,borderColor:tone.line};
  return onPress?<Tap label={[title,note,amount,badge?.text].filter(Boolean).join('. ')} onPress={onPress} style={style}>{body}</Tap>:<View style={style}>{body}</View>;
}
export function Group({children}:{children:React.ReactNode}){return <View style={{backgroundColor:'#fff',borderRadius:16,paddingHorizontal:14,paddingVertical:4}}>{children}</View>;}

/** Bottom sheet on a phone, centred window on a computer. */
export function Sheet({title,onClose,children,closeLabel}:{title:string;onClose:()=>void;children:React.ReactNode;closeLabel:string}){
  const {width}=useWindowDimensions(),wide=width>720;
  return <Modal visible transparent animationType={wide?'fade':'slide'} onRequestClose={onClose}>
    <View style={{flex:1,backgroundColor:'rgba(14,26,22,0.55)',justifyContent:wide?'center':'flex-end',alignItems:'center'}}>
      <SafeAreaView edges={['top','bottom']} accessibilityViewIsModal style={{width:'100%',maxWidth:wide?540:undefined,maxHeight:'94%',backgroundColor:'#fff',borderTopLeftRadius:24,borderTopRightRadius:24,borderRadius:wide?24:undefined}}>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingLeft:20,paddingRight:8,paddingTop:12}}><Text accessibilityRole="header" numberOfLines={1} style={{flex:1,fontSize:20,fontWeight:'800',color:tone.ink}}>{title}</Text>
          <Tap label={closeLabel} onPress={onClose} style={{minHeight:44,paddingHorizontal:12,justifyContent:'center'}}><Text style={{fontSize:16,fontWeight:'600',color:tone.green}}>{closeLabel}</Text></Tap></View>
        <ScrollView keyboardShouldPersistTaps="handled" style={{flexShrink:1}} contentContainerStyle={{paddingHorizontal:20,paddingTop:8,paddingBottom:24,gap:14}}>{children}</ScrollView>
      </SafeAreaView></View></Modal>;
}
export function Field({label,value,onChange,keyboard,placeholder}:{label:string;value:string;onChange:(value:string)=>void;keyboard?:'decimal-pad'|'numbers-and-punctuation';placeholder?:string}){
  return <View style={{gap:4}}><Text style={type.small}>{label}</Text><TextInput accessibilityLabel={label} value={value} onChangeText={onChange} keyboardType={keyboard} placeholder={placeholder} placeholderTextColor="#8fa39a" autoCorrect={false}
    style={{minHeight:48,borderWidth:1,borderColor:tone.border,borderRadius:12,paddingHorizontal:14,fontSize:16,color:tone.ink,backgroundColor:'#fff'}}/></View>;
}
export function CategoryPicker({options,selected,onPick,ru,disabled,all=false}:{options:readonly string[];selected:string|null;onPick:(id:string)=>void;ru:boolean;disabled?:boolean;all?:boolean}){
  const [open,setOpen]=useState(false),[query,setQuery]=useState('');
  const shown=open?businessReceiptCategories.filter(c=>`${c.ru} ${c.en} ${categoryTitle(c.id,ru)}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).map(c=>c.id):selected&&selected!=='mixed'&&!options.includes(selected)?[selected,...options]:options;
  return <View style={{gap:10}}>{open&&<Field label={ru?'Найти категорию':'Find a category'} value={query} onChange={setQuery}/>}
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>{shown.map(id=><Chip key={id} label={categoryTitle(id,ru)} selected={selected===id} disabled={disabled} onPress={()=>onPick(id)}/>)}
      {all&&!open&&<Chip label={ru?'Все категории…':'All categories…'} selected={false} disabled={disabled} onPress={()=>setOpen(true)}/>}</View></View>;
}

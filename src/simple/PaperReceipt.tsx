import React,{useState} from 'react';
import {Platform,Pressable,Text,View,type LayoutChangeEvent,type TextStyle} from 'react-native';
import Svg,{Line,Polygon} from 'react-native-svg';
import type {ReceiptData} from '../domain/receipt';
import {isBusinessCategory} from '../domain/receipt-classification';
import {categoryTitle,dayTitle,dollars} from '../domain/simple-finance';
import {tone} from './kit';

const paper='#fffdf6',ink='#2b2a26',faded='#77746b',rule='#cfcbbf';
const mono=Platform.select({ios:'Menlo',android:'monospace',default:'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace'});
const t=(size:number,extra:TextStyle={}):TextStyle=>({fontFamily:mono,fontSize:size,color:ink,fontVariant:['tabular-nums'],...extra});

/** Torn paper edge: small triangles across the width. */
function Edge({width,top}:{width:number;top:boolean}){
  const step=12,h=7,points:string[]=[];
  if(width<=0)return <View style={{height:h}}/>;
  const count=Math.ceil(width/step);
  if(top){points.push(`0,${h}`);for(let i=0;i<=count;i++){points.push(`${i*step},${h}`,`${i*step+step/2},0`);}points.push(`${width},${h}`);}
  else{points.push('0,0');for(let i=0;i<=count;i++){points.push(`${i*step},0`,`${i*step+step/2},${h}`);}points.push(`${width},0`);}
  return <Svg width={width} height={h} accessible={false}><Polygon points={points.join(' ')} fill={paper}/></Svg>;
}
function Dashes({width}:{width:number}){
  const w=Math.max(0,width-36);
  return <Svg width={w} height={2} accessible={false} style={{marginVertical:4}}><Line x1={0} y1={1} x2={w} y2={1} stroke={rule} strokeWidth={1.5} strokeDasharray="6 5"/></Svg>;
}
const money=(value:string|null)=>value===null?'—':dollars(value);

/**
 * The receipt as the AI read it, drawn like the paper one: store, date on the receipt,
 * every item with its price, charges and the total. Anything not read shows a dash.
 */
export function PaperReceipt({data,categories,ru,read=true,onItem,openItem=null,menu,disabled=false}:{data:ReceiptData;categories?:(string|null)[]|null;ru:boolean;read?:boolean;
  /** When given, every item gets a ⋯ button that opens its category menu. */
  onItem?:(index:number)=>void;openItem?:number|null;menu?:React.ReactNode;disabled?:boolean}){
  const [width,setWidth]=useState(0);
  const onLayout=(e:LayoutChangeEvent)=>setWidth(Math.round(e.nativeEvent.layout.width));
  const known=(categories??[]).filter((c):c is string=>!!c),one=known.length>0&&known.every(c=>c===known[0])&&known.length===data.items.length?known[0]:null;
  const mixed=!one&&known.length>0,editable=!!onItem;
  const charges=([['tax_cents',ru?'Налог':'Tax'],['tip_cents',ru?'Чаевые':'Tip'],['shipping_cents',ru?'Доставка':'Shipping'],['discount_cents',ru?'Скидка':'Discount']] as const)
    .filter(([key])=>data[key]!==null&&data[key]!=='0');
  const itemsSum=data.items.every(i=>i.cents!==null)&&data.items.length>0?data.items.reduce((n,i)=>n+BigInt(i.cents!),0n):null;
  const label=[data.supplier||(ru?'Магазин не прочитан':'Store not read'),data.date?dayTitle(data.date,'',ru):'',`${ru?'Итого':'Total'} ${money(data.total_cents)}`].filter(Boolean).join(', ');
  return <View style={{backgroundColor:'#eef3f0',borderRadius:16,paddingVertical:18,paddingHorizontal:14}}><View onLayout={onLayout} accessible accessibilityRole="image" accessibilityLabel={(ru?'Чек: ':'Receipt: ')+label}
    style={{alignSelf:'center',width:'100%',maxWidth:400}}>
    <Edge width={width} top/>
    <View style={{backgroundColor:paper,paddingHorizontal:18,paddingVertical:14,gap:8}}>
      <Text style={t(18,{fontWeight:'700',textAlign:'center',letterSpacing:0.5,color:data.supplier?ink:faded})}>{(data.supplier||(ru?'Магазин не прочитан':'Store not read')).toLocaleUpperCase(ru?'ru-RU':'en-US')}</Text>
      <Text style={t(13,{textAlign:'center',color:faded})}>{data.date?`${ru?'Дата':'Date'}: ${dayTitle(data.date,'',ru)}`:(ru?'Дата не прочитана':'Date not read')}</Text>
      {!!data.card_last4&&<Text style={t(13,{textAlign:'center',color:faded})}>{ru?'Карта':'Card'} •••• {data.card_last4}</Text>}
      <Dashes width={width}/>
      {data.items.length===0?<Text style={t(13,{color:faded,textAlign:'center',paddingVertical:6})}>{ru?'Покупки на чеке не прочитаны':'Items were not read'}</Text>
        :data.items.map((item,i)=>{const category=categories?.[i]??null,work=isBusinessCategory(category);
          return <View key={i} style={{gap:2}}>
          <View style={{flexDirection:'row',gap:6,alignItems:'flex-start'}}>
            <Text style={t(14,{flex:1,paddingTop:editable?10:0})}>{item.description||(ru?'Позиция':'Item')}</Text>
            <Text style={t(14,{fontWeight:'600',paddingTop:editable?10:0})}>{money(item.cents)}</Text>
            {editable&&<Pressable accessibilityRole="button" accessibilityLabel={`${ru?'Категория покупки':'Item category'}: ${item.description}, ${category?categoryTitle(category,ru):(ru?'не выбрана':'not chosen')}`}
              accessibilityState={{disabled,expanded:openItem===i}} disabled={disabled} onPress={()=>onItem!(i)}
              style={({pressed})=>({width:40,height:40,marginRight:-8,borderRadius:20,alignItems:'center',justifyContent:'center',backgroundColor:openItem===i?tone.pale:pressed?'#f0ede4':'transparent'})}>
              <Text style={{fontSize:24,lineHeight:26,fontWeight:'700',color:disabled?faded:tone.green}}>⋯</Text></Pressable>}
          </View>
          {(editable||mixed)&&<Text style={t(11,{color:work?tone.greenText:category?faded:tone.amber})}>{category?categoryTitle(category,ru)+(work?(ru?' · бизнес':' · business'):(ru?' · личное':' · personal')):(ru?'категория не выбрана':'no category yet')}</Text>}
          {editable&&openItem===i&&!!menu&&<View style={{backgroundColor:'#fff',borderRadius:12,borderWidth:1,borderColor:tone.border,padding:12,gap:10,marginTop:6}}>{menu}</View>}
        </View>;})}
      <Dashes width={width}/>
      {charges.length>0&&itemsSum!==null&&<View style={{flexDirection:'row',justifyContent:'space-between'}}><Text style={t(13,{color:faded})}>{ru?'Покупки':'Subtotal'}</Text><Text style={t(13,{color:faded})}>{dollars(itemsSum)}</Text></View>}
      {charges.map(([key,name])=><View key={key} style={{flexDirection:'row',justifyContent:'space-between'}}><Text style={t(13,{color:faded})}>{name}</Text><Text style={t(13,{color:faded})}>{key==='discount_cents'?'−':''}{money(data[key])}</Text></View>)}
      <View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'baseline',paddingTop:4}}>
        <Text style={t(17,{fontWeight:'800'})}>{ru?'ИТОГО':'TOTAL'}</Text><Text style={t(20,{fontWeight:'800'})}>{money(data.total_cents)}</Text>
      </View>
      {!!one&&!editable&&<View style={{alignSelf:'center',marginTop:6,borderWidth:2,borderColor:isBusinessCategory(one)?tone.green:faded,borderRadius:8,paddingHorizontal:12,paddingVertical:4,transform:[{rotate:'-3deg'}]}}>
        <Text style={t(13,{fontWeight:'700',color:isBusinessCategory(one)?tone.greenText:faded})}>{categoryTitle(one,ru).toLocaleUpperCase(ru?'ru-RU':'en-US')}{isBusinessCategory(one)?(ru?' · БИЗНЕС':' · BUSINESS'):''}</Text></View>}
      {read&&<Text style={t(11,{textAlign:'center',color:faded,paddingTop:6})}>{ru?'Прочитано с фото чека':'Read from the receipt photo'}</Text>}
    </View>
    <Edge width={width} top={false}/>
  </View></View>;
}

import React,{useRef,useState} from 'react';
import {Platform,RefreshControl,ScrollView,Text,View,useWindowDimensions} from 'react-native';
import {SafeAreaView,useSafeAreaInsets} from 'react-native-safe-area-context';
import {BriefcaseBusiness,FileText,ReceiptText,UserRound,Wallet} from 'lucide-react-native';
import {BrandMark} from '../components/BrandMark';
import {createScreenRefresh} from '../domain/screen-refresh';
import {ScreenRefreshContext} from '../screen-refresh';
import {LanguageSwitch,Tap,tone,type} from './kit';

export type Tab='business'|'personal'|'receipts'|'taxes'|'settings';
const icons={business:BriefcaseBusiness,personal:Wallet,receipts:ReceiptText,taxes:FileText};
export function tabTitle(tab:Tab,ru:boolean){return {business:ru?'Бизнес':'Business',personal:ru?'Личное':'Personal',receipts:ru?'Чеки':'Receipts',taxes:ru?'Налоги':'Taxes',settings:ru?'Настройки':'Settings'}[tab];}
/** Four tabs and one green button. On a computer the same choices stand on the left. */
export function SimpleShell({children,tabs,tab,title,ru,onTab,onAdd,adding,signedIn,refreshable,connected,toast,setRussian}:{children:React.ReactNode;tabs:Tab[];tab:Tab|null;title:string;ru:boolean;onTab:(tab:Tab)=>void;onAdd:(()=>void)|null;adding:boolean;signedIn:boolean;refreshable:boolean;connected?:boolean;toast:string;setRussian:(ru:boolean)=>void}){
  const {width}=useWindowDimensions(),wide=width>720,insets=useSafeAreaInsets();
  const [scope]=useState(createScreenRefresh),[refreshing,setRefreshing]=useState(false),lock=useRef(false);
  const refresh=async()=>{if(lock.current)return;lock.current=true;setRefreshing(true);try{await scope.run();}finally{lock.current=false;setRefreshing(false);}};
  const add=ru?'Сфотографировать чек':'Photograph a receipt';
  const item=(id:Tab)=>{const Icon=icons[id as keyof typeof icons],on=tab===id,color=on?tone.greenText:tone.soft;
    return <Tap key={id} label={tabTitle(id,ru)} selected={on} onPress={()=>onTab(id)} style={wide?{minHeight:48,flexDirection:'row',alignItems:'center',gap:12,paddingHorizontal:14,borderRadius:12,backgroundColor:on?tone.pale:'transparent'}:{flex:1,minHeight:60,alignItems:'center',justifyContent:'center',gap:4}}>
      {!wide&&<View style={{width:22,height:4,borderRadius:2,backgroundColor:on?tone.green:'transparent'}}/>}<Icon size={wide?20:22} color={color}/><Text numberOfLines={1} style={{fontSize:wide?15:12,fontWeight:on?'700':'600',color}}>{tabTitle(id,ru)}</Text></Tap>;};
  const half=Math.ceil(tabs.length/2),bar=signedIn&&!wide&&tabs.length>0;
  return <ScreenRefreshContext.Provider value={scope}><SafeAreaView edges={bar?['top','left','right']:['top','left','right','bottom']} style={{flex:1,backgroundColor:'#f4f7f5'}}><View style={{flex:1,flexDirection:'row'}}>
    {signedIn&&wide&&<View style={{width:248,backgroundColor:'#fff',borderRightWidth:1,borderColor:tone.border,padding:16,gap:6}}>
      <View style={{flexDirection:'row',alignItems:'center',gap:10,paddingHorizontal:8,paddingVertical:14}}><BrandMark size={32}/><Text style={{fontSize:22,fontWeight:'800',letterSpacing:-1,color:tone.ink}}>nestwise</Text></View>
      {onAdd&&<Tap label={add} disabled={adding} onPress={onAdd} style={{minHeight:52,borderRadius:14,backgroundColor:tone.green,flexDirection:'row',gap:10,alignItems:'center',justifyContent:'center',marginBottom:10}}><ReceiptText size={20} color="#fff"/><Text style={{color:'#fff',fontSize:16,fontWeight:'700'}}>{ru?'Добавить чек':'Add receipt'}</Text></Tap>}
      {tabs.map(item)}<View style={{flex:1}}/>
      <Tap label={tabTitle('settings',ru)} selected={tab==='settings'} onPress={()=>onTab('settings')} style={{minHeight:48,flexDirection:'row',alignItems:'center',gap:12,paddingHorizontal:14,borderRadius:12,backgroundColor:tab==='settings'?tone.pale:'transparent'}}><UserRound size={20} color={tone.soft}/><Text style={{fontSize:15,fontWeight:'600',color:tone.soft}}>{tabTitle('settings',ru)}</Text></Tap>
    </View>}
    <View style={{flex:1}}>
      <View style={{height:64,flexDirection:'row',alignItems:'center',gap:10,paddingHorizontal:wide?32:16,width:'100%',maxWidth:wide?860:undefined,alignSelf:'center'}}>{!(signedIn&&wide)&&<BrandMark size={30}/>}
        <Text accessibilityRole="header" numberOfLines={1} style={[type.title,{flexShrink:1}]}>{title}</Text>{connected!==undefined&&<View accessible accessibilityLabel={connected?(ru?'CRM подключена':'CRM connected'):(ru?'CRM не подключена':'CRM not connected')} style={{width:8,height:8,borderRadius:4,backgroundColor:connected?tone.green:tone.red}}/>}
        <View style={{flex:1}}/>{!signedIn&&<LanguageSwitch ru={ru} setRussian={setRussian}/>}{signedIn&&!wide&&<Tap label={tabTitle('settings',ru)} selected={tab==='settings'} onPress={()=>onTab('settings')} style={{width:44,height:44,borderRadius:22,backgroundColor:'#fff',borderWidth:1,borderColor:tone.border,alignItems:'center',justifyContent:'center'}}><UserRound size={20} color={tone.ink}/></Tap>}</View>
      <ScrollView keyboardShouldPersistTaps="handled" refreshControl={Platform.OS==='android'?<RefreshControl enabled={refreshable} refreshing={refreshing} onRefresh={()=>void refresh()} colors={[tone.green]}/>:undefined}
        contentContainerStyle={{paddingHorizontal:wide?32:16,paddingTop:4,paddingBottom:bar?56:40,gap:14,width:'100%',maxWidth:wide?860:undefined,alignSelf:'center'}}>{children}</ScrollView>
      {!!toast&&<View accessibilityRole="alert" accessibilityLiveRegion="polite" pointerEvents="none" style={{position:'absolute',left:16,right:16,bottom:bar?116+insets.bottom:24,alignItems:'center'}}><Text style={{backgroundColor:tone.ink,color:'#fff',fontSize:15,fontWeight:'600',paddingHorizontal:18,paddingVertical:13,borderRadius:14,overflow:'hidden'}}>{toast}</Text></View>}
      {bar&&<View style={{backgroundColor:'#fff',borderTopWidth:1,borderColor:tone.border,paddingBottom:Math.max(insets.bottom,8),paddingTop:6,paddingHorizontal:6,flexDirection:'row',alignItems:'flex-start'}}>
        {tabs.slice(0,half).map(item)}
        {onAdd&&<View style={{width:76,alignItems:'center'}}><Tap label={add} disabled={adding} onPress={onAdd} style={{width:64,height:64,marginTop:-30,borderRadius:32,backgroundColor:tone.green,borderWidth:4,borderColor:'#f4f7f5',alignItems:'center',justifyContent:'center',elevation:6}}><ReceiptText size={28} color="#fff"/></Tap><Text style={{fontSize:11,fontWeight:'600',color:tone.greenText,marginTop:2}}>{ru?'Чек':'Receipt'}</Text></View>}
        {tabs.slice(half).map(item)}
      </View>}
    </View></View></SafeAreaView></ScreenRefreshContext.Provider>;
}

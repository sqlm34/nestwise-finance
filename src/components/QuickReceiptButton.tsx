import React from 'react';
import {Pressable} from 'react-native';
import {ReceiptText} from 'lucide-react-native';
import {colors} from './ui';
export function QuickReceiptButton({label,disabled,onPress}:{label:string;disabled:boolean;onPress:()=>void}){
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled}} disabled={disabled} onPress={onPress} hitSlop={8}
    style={({pressed})=>({position:'absolute',right:20,bottom:24,width:64,height:64,borderRadius:32,backgroundColor:colors.green,alignItems:'center',justifyContent:'center',
      opacity:disabled?0.6:pressed?0.85:1,elevation:6,shadowColor:'#000',shadowOpacity:0.22,shadowRadius:8,shadowOffset:{width:0,height:3}})}>
    <ReceiptText size={32} color="#fff" strokeWidth={2}/>
  </Pressable>;
}

import React from 'react';
import {Image} from 'react-native';

const mark = require('../../assets/nestwise-mark.png');

export function BrandMark({size = 36}: {size?: number}) {
  return <Image source={mark} testID="nestwise-brand-mark" accessible={false} resizeMode="contain"
    style={{width:size,height:size,borderRadius:Math.round(size*0.24),flexShrink:0}}/>;
}

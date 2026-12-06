import {createContext,useContext} from 'react';
import type {createScreenRefresh} from './domain/screen-refresh';

export const ScreenRefreshContext=createContext<ReturnType<typeof createScreenRefresh>|null>(null);
export const useScreenRefresh=()=>useContext(ScreenRefreshContext)?.subscribe;

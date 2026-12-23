import {accountChoices} from '../domain/account-choices';
import type {Access,Selection} from '../domain/live-navigation';
export type MoneyAccount=Selection&{kind:'business'|'personal'|'family';writable:boolean;older:boolean;space:string};
export function moneyAccounts(access:Access):MoneyAccount[]{
  return access.workspaces.flatMap(space=>{const {older}=accountChoices(space);
    return space.accounts.filter(a=>a.currency==='USD').map(a=>({workspace:space.id,account:a.id,name:a.name,currency:a.currency,space:space.name,
      kind:space.kind??'business',writable:['owner','accountant'].includes(space.role),older:older.includes(a)}));
  }).sort((a,b)=>Number(a.older)-Number(b.older));
}

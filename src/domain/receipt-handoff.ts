// One captured receipt waiting to be opened by the receipts screen of the same user and account.
export type HandoffScope={user:string;workspace:string;account:string};
const key=(scope:HandoffScope)=>`${scope.user}\u0000${scope.workspace}\u0000${scope.account}`;
export function createReceiptHandoff<T>(){
  let waiting:{key:string;file:T}|null=null;
  return {
    put(scope:HandoffScope,file:T){waiting={key:key(scope),file};},
    take(scope:HandoffScope):T|null{
      if(!waiting||waiting.key!==key(scope))return null;
      const file=waiting.file;waiting=null;return file;
    },
    clear(){waiting=null;},
  };
}

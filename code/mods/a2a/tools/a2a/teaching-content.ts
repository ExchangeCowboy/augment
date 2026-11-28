/** Application content only: never transport credentials or internal tool evidence. */
export function teachingResult(value:unknown):string{
 if(!value||typeof value!=='object')return JSON.stringify(value);
 const {demonstration,...result}=value as Record<string,unknown>;
 if(demonstration&&typeof demonstration==='object'){
  const d=demonstration as Record<string,unknown>;
  result.demonstration={state:d.state,reconciliation:d.reconciliation,result:d.result};
 }
 return JSON.stringify(result);
}

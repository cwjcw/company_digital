import type {MaterialContext} from '@kdos/contracts';

type Row=Record<string,any>;
export function materialContext(stage:MaterialContext['stage'],v:Row,root?:Row,task?:Row,options?:Row):MaterialContext{
  const a=root?.application;
  const rule=options?.rules?.find((r:Row)=>r.id===v.ruleId);
  return {stage,compact:stage==='department'&&a?.evidenceVersion===2,guided:a?.evidenceVersion===2,reason:a?.reason,asOf:a?.discoveredOn??a?.initiatedOn,itemUnit:options?.support?.itemUnit,category:task?.payload?.category,categories:stage==='application'?v.selected:a?.categories?.map((r:Row)=>r.sub_category),
    fee:a?.materials?.values?.fee,supplier:v.supplier,condition:rule?rule.accident_type+' '+rule.conditions:'',
    singleCharge:a?.materials?.values?.multi==='否',loss:a?.loss,
    named:Object.values(v.people??{}).flat().some(Boolean),fact:v.departmentFact,
    hasFile:!!(stage==='more'?v.sopFiles:v.evidence_files)?.length,amount:stage==='application'?v.loss:task?.amount};
}

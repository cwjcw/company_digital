export const virtualExpense = {customers:'@NEW_CUSTOMER',orders:'@VIRTUAL_ORDER',items:'@VIRTUAL_ITEM'} as const;
export const virtualLabels = {customers:'新客户', orders:'虚拟订单', items:'虚拟品号'} as const;
export const expenseCenters:Record<string,string>={'品质原因':'QUALITY_CENTER','交期原因':'PLANNING_CENTER','客情维护':'CUSTOMER_CENTER','客户原因':'CUSTOMER_CENTER'};
export const expensePosts = {DIRECT:'直接责任人',TEAM_LEAD:'组长',SUPERVISOR:'主管',MANAGER:'经理',DIRECTOR:'总监',EXECUTIVE:'特助/副总'};
export const sopChoices = ['有明确规则，执行存在偏差','有明确规则，已按要求执行','规则缺失或不明确','尚未确认','不适用'];
export type Allocation={id:string;ratio:string};
export function scaled(value:unknown,precision:number){
  if(typeof value!=='string'||!new RegExp('^\\d{1,16}(?:\\.\\d{1,'+precision+'})?$').test(value))throw Error('请输入非负数字，最多'+precision+'位小数');
  const [integer,fraction='']=value.split('.');
  return BigInt(integer+fraction.padEnd(precision,'0'));
}
export function fixed(value:bigint,precision=2){
  const digits=value.toString().padStart(precision+1,'0');
  return digits.slice(0,-precision)+'.'+digits.slice(-precision);
}
export const sumMoney=(values:string[])=>fixed(values.reduce((sum,value)=>sum+scaled(value,2),0n));
/** Largest remainders. Ties are independent of browser locale and input order. */
function allocate(units:bigint,parts:{id:string;weight:bigint}[],denominator:bigint,precision:number){
  if(!parts.length||parts.some(p=>!p.id||p.weight<0n)||new Set(parts.map(p=>p.id)).size!==parts.length)throw Error('分摊对象缺失或重复');
  if(parts.reduce((n,p)=>n+p.weight,0n)!==denominator)throw Error('分摊比例合计必须为100%');
  const rows=parts.map(({id,weight})=>({id,value:units*weight/denominator,remainder:units*weight%denominator}));
  const rest=Number(units-rows.reduce((n,p)=>n+p.value,0n));
  rows.sort((a,b)=>Number(b.remainder-a.remainder)||(a.id<b.id?-1:1));
  return Object.fromEntries(rows.map((p,i)=>[p.id,fixed(p.value+(i<rest?1n:0n),precision)])) as Record<string,string>;
}
export function splitMoney(total:string,parts:Allocation[],precision=2,positive=false){
  const weights=parts.map(p=>({id:p.id,weight:scaled(p.ratio,precision)}));
  if(positive&&weights.some(p=>!p.weight))throw Error('分类比例必须大于0');
  return allocate(scaled(total,2),weights,100n*10n**BigInt(precision),2);
}
export function splitEvenly(total:string,ids:string[],precision=2){
  return allocate(scaled(total,precision),ids.map(id=>({id,weight:1n})),BigInt(ids.length),precision);
}
export function expenseLevel(loss:string){
  const amount=scaled(loss,2);
  if(!amount)throw Error('损失金额必须大于0');
  return amount<=1000000n?'一般事故':amount<=5000000n?'严重事故':amount<=10000000n?'重大事故':'特大事故';
}
export const requiresGeneralManager=(loss:string)=>scaled(loss,2)>500000n;
export function expenseChildNumber(parent:string,index:number){
  if(!Number.isSafeInteger(index)||index<1||index>99)throw Error('流水号超过两位容量');
  return parent+String(index).padStart(2,'0');
}
export function mappedUnit(role:string,receivingId:string,units:{id:string;parent_id:string|null;name:string}[],bindings:Record<string,string>){
  if(role==='DESIGN'&&bindings.RD_CENTER&&units.some(u=>u.id===bindings.RD_CENTER))return bindings.RD_CENTER;
  if(role==='QUALITY'&&bindings.QUALITY_CENTER){
    const index=[1,2,3,4].find(i=>bindings['RECEIVING_DIVISION_'+i]===receivingId);
    if(index){
      const name='一二三四'[index-1]+'部品管';
      const direct=units.filter(u=>u.parent_id===bindings.QUALITY_CENTER&&(u.name===name||u.name===name+'部'));
      return direct.length===1?direct[0]!.id:null;
    }
  }
  const department:Record<string,string>={PMC:'生管部',PRODUCTION:'生产部',MATERIALS:'资材部',TECHNOLOGY:'生技部'};
  if(!Object.hasOwn(department,role))return bindings['DEPARTMENT_ROLE_'+role]??null;
  const receiving=units.find(unit=>unit.id===receivingId);
  const prefix=receiving?.name.match(/^事业([一二三四]部)$/)?.[1];
  const found=units.filter(unit=>unit.parent_id===receivingId&&
    (unit.name===department[role]||prefix!==undefined&&unit.name===prefix+department[role]!));
  return found.length===1?found[0]!.id:null;
}

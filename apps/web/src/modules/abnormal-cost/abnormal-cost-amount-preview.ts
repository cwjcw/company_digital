import Decimal from 'decimal.js';

const Exact=Decimal.clone({precision:50,rounding:Decimal.ROUND_HALF_UP});
type Part={id:string;ratio:unknown};

/** UI preview; the Application Command independently validates and recalculates. */
export function allocationPreview(total:string|null,parts:Part[]):Record<string,string|null>{
  const empty=()=>Object.fromEntries(parts.map(part=>[part.id,null]));
  if(total==null)return empty();
  try{
    const amount=new Exact(total);
    const rows=parts.map(part=>{
      const ratio=part.ratio==null||part.ratio===''?null:new Exact(String(part.ratio));
      if(ratio&&(!ratio.isFinite()||ratio.lt(0)||ratio.gt(100)||ratio.decimalPlaces()>1))throw new Error('Invalid ratio');
      const exact=ratio==null?null:amount.mul(ratio);
      return {id:part.id,ratio,cents:exact?.floor()??null,remainder:exact?.minus(exact.floor())??null};
    });
    if(rows.length&&rows.every(row=>row.ratio!=null)&&rows.reduce((sum,row)=>sum.plus(row.ratio!),new Exact(0)).eq(100)){
      const remaining=amount.mul(100).minus(rows.reduce((sum,row)=>sum.plus(row.cents!),new Exact(0))).toNumber();
      rows.sort((a,b)=>b.remainder!.comparedTo(a.remainder!)||(a.id<b.id?-1:a.id>b.id?1:0));
      for(let i=0;i<remaining;i++)rows[i]!.cents=rows[i]!.cents!.plus(1);
      return Object.fromEntries(rows.map(row=>[row.id,row.cents!.div(100).toFixed(2)]));
    }
    return Object.fromEntries(rows.map(row=>[row.id,row.ratio==null?null:amount.mul(row.ratio).div(100).toFixed(2)]));
  }catch{return empty();}
}

export function judgmentPreview(base:unknown,ratio:unknown,companyRatio:unknown){
  const empty={loss:null,company:null,personnel:null};
  if(base==null||ratio==null||ratio==='')return empty;
  try{
    const loss=new Exact(String(base)).mul(String(ratio)).div(100).toDecimalPlaces(2).toFixed(2);
    if(companyRatio==null)return {...empty,loss};
    const company=new Exact(String(companyRatio));
    const split=allocationPreview(loss,[{id:'company',ratio:company.toFixed(1)},{id:'personnel',ratio:new Exact(100).minus(company).toFixed(1)}]);
    return {loss,company:split.company??null,personnel:split.personnel??null};
  }catch{return empty;}
}

export function costDisplay(value:unknown,scale=2):string{
  if(value==null||value==='')return '待计算';
  try{return new Exact(String(value)).toFixed(scale).replace(/\B(?=(\d{3})+(?!\d))/g,',');}catch{return '待计算';}
}

import {ManualReviewBook} from './manual-expense-review';
import {firstPrompt} from './expense-first-review';
import {expenseAmounts,expenseDay,incidentStages,incidentEvents} from '@kdos/contracts';
import {advicePrompt,ruleSql} from './expense-suggestion';
import {Injectable} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {DataSource,type EntityManager} from 'typeorm';
import {AiCallError,type AiCompletion,type AiModelClient} from '../../integrations/ai/ai-model.client';
import {instructions,type PreviewInput} from './classified.preview';

const previewKeys='fact,fee,kind,x';
const contextKeys=['stage','event','quantity','discovered','shipped','itemCount','loss','estimated'];

// The relay transports JSON. Validate the actual wire shape, including optional
// dates serialized as null, before handing any evidence to the model.
export function validPreviewItem(item:PreviewInput,advice:boolean){
  if(!item||!Number.isSafeInteger(item.x)||[item.fact,item.kind,item.fee].some(s=>typeof s!=='string'||s.length>4096||/https?:|www\\./i.test(s)))return false;
  const keys=Object.keys(item).sort().join();
  if(keys===previewKeys)return true;
  if(!advice||keys!=='context,'+previewKeys||!('context' in item))return false;
  const raw=item.context;
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>!contextKeys.includes(k)))return false;
  const c=raw as Record<string,unknown>;
  if(typeof c.stage!=='string'||!incidentStages.includes(c.stage)||typeof c.event!=='string'||!incidentEvents.includes(c.event))return false;
  if(c.quantity!==undefined&&(!Number.isSafeInteger(c.quantity)||Number(c.quantity)<0||Number(c.quantity)>2147483647))return false;
  if(!Number.isSafeInteger(c.itemCount)||Number(c.itemCount)<0||Number(c.itemCount)>200)return false;
  if([c.discovered,c.shipped].some(v=>v!=null&&(typeof v!=='string'||expenseDay(v)!==v)))return false;
  if(typeof c.estimated!=='string'||typeof c.loss!=='string')return false;
  try{expenseAmounts(c.estimated,c.loss);return true;}catch{return false;}
}

function scoped<T>(db:DataSource,tenant:string,fn:(m:EntityManager)=>Promise<T>){
  return db.transaction(async m=>{
    await m.query("SELECT set_config('app.tenant_id',$1,true)",[tenant]);
    return fn(m);
  });
}
type RequestRow={id:string;inputs:PreviewInput[]|{advice:PreviewInput[];first?:boolean};repair:boolean};
@Injectable()
export class PreviewRelay{
  readonly reviews=new ManualReviewBook();
  constructor(private readonly db:DataSource){}
  async complete(tenant:string,inputs:PreviewInput[],repair=false,advice=false,first=false):Promise<AiCompletion>{
    const id=randomUUID(),start=Date.now();
    await scoped(this.db,tenant,async m=>{
      await m.query("DELETE FROM expense_preview_requests WHERE tenant_id=$1 AND created_at<now()-interval '5 minutes'",[tenant]);
      await m.query('INSERT INTO expense_preview_requests(tenant_id,id,inputs,repair) VALUES($1,$2,$3::jsonb,$4)',[tenant,id,JSON.stringify(advice?{advice:inputs,...(first?{first:true}:{})}:inputs),repair]);
    });
    while(Date.now()-start<112000){
      await delay(800);
      const [row]=await scoped(this.db,tenant,m=>m.query(`WITH done AS (
        DELETE FROM expense_preview_requests WHERE tenant_id=$1 AND id=$2 AND result IS NOT NULL RETURNING result)
        SELECT result FROM done`,[tenant,id]));
      if(row){
        if(row.result.error)throw new AiCallError(row.result.error);
        return row.result;
      }
    }
    throw new AiCallError('AI_TIMEOUT');
  }
}

// Called only by the existing dedicated worker. No model keys or arbitrary prompts in HTTP.
export class PreviewConsumer{
  private active=0;
  private claiming=false;
  async pump(db:DataSource,tenant:string,client:()=>AiModelClient,failed:()=>void){
    if(this.active>=4||this.claiming)return;
    this.claiming=true;
    try{
      const rows:RequestRow[]=await scoped(db,tenant,m=>m.query(`WITH picked AS (
        SELECT id FROM expense_preview_requests WHERE tenant_id=$1 AND claimed_at IS NULL
        AND created_at>now()-interval '18 seconds' ORDER BY created_at LIMIT $2 FOR UPDATE SKIP LOCKED),
        taken AS (UPDATE expense_preview_requests r SET claimed_at=now() FROM picked p
          WHERE r.id=p.id AND r.tenant_id=$1 RETURNING r.id,r.inputs,r.repair) SELECT * FROM taken`,[tenant,4-this.active]));
      for(const row of rows){
        this.active++;
        void this.process(db,tenant,row,client).catch(failed).finally(()=>{this.active--;});
      }
    }finally{this.claiming=false;}
  }
  private async process(db:DataSource,tenant:string,row:RequestRow,client:()=>AiModelClient){
    let result;
    try{
      const advise=!Array.isArray(row.inputs);
      const items=Array.isArray(row.inputs)?row.inputs:row.inputs.advice;
      if(!Array.isArray(items)||!items.length||items.length>8||items.some(v=>!validPreviewItem(v,advise)))
        throw new AiCallError('AI_EVIDENCE_UNAVAILABLE');
      const fix=row.repair?'上次校验失败，请逐字引用原文，核对序号及枚举。':'';
      const choose=!Array.isArray(row.inputs)&&row.inputs.first?firstPrompt:advicePrompt;
      const prompt=advise?choose(await scoped(db,tenant,m=>m.query(ruleSql,[tenant]))):instructions;
      result=await client().complete('kdos-abnormal-judge',prompt+fix,items);
    }catch(e){result={error:e instanceof AiCallError?e.code:'AI_PROVIDER_UNAVAILABLE'};}
    await scoped(db,tenant,m=>m.query('UPDATE expense_preview_requests SET result=$3::jsonb WHERE tenant_id=$1 AND id=$2 AND result IS NULL',[tenant,row.id,JSON.stringify(result)]));
  }
}

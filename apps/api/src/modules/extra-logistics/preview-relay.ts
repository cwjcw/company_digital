import {advicePrompt,ruleSql} from './expense-suggestion';
import {Injectable} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {DataSource,type EntityManager} from 'typeorm';
import {AiCallError,type AiCompletion,type AiModelClient} from '../../integrations/ai/ai-model.client';
import {instructions,type PreviewInput} from './classified.preview';

function scoped<T>(db:DataSource,tenant:string,fn:(m:EntityManager)=>Promise<T>){
  return db.transaction(async m=>{
    await m.query("SELECT set_config('app.tenant_id',$1,true)",[tenant]);
    return fn(m);
  });
}
type RequestRow={id:string;inputs:PreviewInput[]|{advice:PreviewInput[]};repair:boolean};
@Injectable()
export class PreviewRelay{
  constructor(private readonly db:DataSource){}
  async complete(tenant:string,inputs:PreviewInput[],repair=false,advice=false):Promise<AiCompletion>{
    const id=randomUUID(),start=Date.now();
    await scoped(this.db,tenant,async m=>{
      await m.query("DELETE FROM expense_preview_requests WHERE tenant_id=$1 AND created_at<now()-interval '5 minutes'",[tenant]);
      await m.query('INSERT INTO expense_preview_requests(tenant_id,id,inputs,repair) VALUES($1,$2,$3::jsonb,$4)',[tenant,id,JSON.stringify(advice?{advice:inputs}:inputs),repair]);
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
      if(!Array.isArray(items)||!items.length||items.length>8||items.some(v=>!v||!Number.isSafeInteger(v.x)||
        Object.keys(v).sort().join()!=='fact,fee,kind,x'||[v.fact,v.kind,v.fee].some(s=>typeof s!=='string'||s.length>4096||/https?:|www\./i.test(s))))
        throw new AiCallError('AI_EVIDENCE_UNAVAILABLE');
      const fix=row.repair?'上次校验失败，请逐字引用原文，核对序号及枚举。':'';
      const prompt=advise?advicePrompt(await scoped(db,tenant,m=>m.query(ruleSql,[tenant]))):instructions;
      result=await client().complete('kdos-abnormal-judge',prompt+fix,items);
    }catch(e){result={error:e instanceof AiCallError?e.code:'AI_PROVIDER_UNAVAILABLE'};}
    await scoped(db,tenant,m=>m.query('UPDATE expense_preview_requests SET result=$3::jsonb WHERE tenant_id=$1 AND id=$2 AND result IS NULL',[tenant,row.id,JSON.stringify(result)]));
  }
}

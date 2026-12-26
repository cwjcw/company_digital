import {BadRequestException, ConflictException, ForbiddenException, Injectable} from '@nestjs/common';
import {createHash} from 'node:crypto';
import type {EntityManager} from 'typeorm';
import {AiModelClient} from '../../integrations/ai/ai-model.client';
import {AbnormalExpenseBasicsApplication} from './abnormal-expense-basics.application';
import type {ExpenseActor as Actor,ExpenseRow as Row} from './abnormal-expense.policy';
import {instructions,validate,type Preview} from './classified.preview';
import {qualityDestination,qualityDirector,qualityReviewRequired} from './classified.quality';
import {resolveFunctionalLeader} from '../organization-directory/department-approval-resolver';
import {sameApprover} from './approval-merge';

export const historyBatch='HIST-20261218';
const digest=(text:string)=>createHash('sha256').update(text).digest('hex');
// Only the reviewed source bundle and independently masked inputs can be ingested.
const manifest='c27df0798d1d1b85b5805f5b00dc757f63d2e9d44f362b5110724d3d4890b826';
export function verifiedChunk(data:Row):Row[]{
  const {part,hashes,chunk}=data;
  if(!Number.isInteger(part)||part<0||part>=144||!Array.isArray(hashes)||hashes.length!==144||
    !hashes.every(h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h))||digest(hashes.join(''))!==manifest||
    typeof chunk!=='string'||digest(chunk)!==hashes[part])throw new BadRequestException('历史来源校验失败');
  return JSON.parse(chunk);
}
export function authorizeHistory(actor:Actor){
  if(!actor.isSystemAdmin||!actor.userId||!actor.abnormalExpenseTestMode||
    process.env.KDOS_ABNORMAL_TEST_MODE_ENABLED!=='true')throw new ForbiddenException('仅限授权测试管理员');
}
export async function scopeHistory(m:EntityManager,actor:Actor){
  authorizeHistory(actor);
  await m.query("SELECT set_config('app.history_operator',$1,true)",[actor.userId]);
  return [actor.tenantId,actor.userId,historyBatch];
}
export function compareDirections(source:Row,result:Preview){
  const dirs:string[]=source.analysis.directions;
  if(result.direction==='待核')return 'AI 待核';
  if(!dirs.length)return '原方向不明';
  if(source.departments.some((v:Row)=>!v.direction))return '原方向不全';
  const selected=[result.direction,result.secondary].filter(v=>v!=='无');
  const common=selected.filter(v=>dirs.includes(v)).length;
  return !common?'方向不同':common===dirs.length&&common===selected.length?'方向相同':'部分相同';
}
export function stageOf(p?:Preview){
  return !p?'技术失败':p.direction==='待核'?'预判待补证':'申请待补充';
}
const filter='tenant_id=$1 AND owner_id=$2 AND batch=$3';
@Injectable()
export class HistoryRunApplication{
  private active=0;
  constructor(private basics:AbnormalExpenseBasicsApplication,private ai:AiModelClient){}
  private tx<T>(actor:Actor,work:(m:EntityManager,args:unknown[])=>Promise<T>){
    authorizeHistory(actor);
    return this.basics.transaction(actor,async m=>work(m,await scopeHistory(m,actor)));
  }
  async load(actor:Actor,data:Row){
    authorizeHistory(actor);
    const records=verifiedChunk(data);
    return this.tx(actor,async(m,args)=>{
      const roles:Row[]=await m.query(`SELECT role_code,department_id FROM abnormal_workflow_roles
          WHERE tenant_id=$1 AND is_enabled AND deleted_at IS NULL`,[actor.tenantId]);
      const routes=new Map<string,Row>();
      for(const doc of records){
        const {application:f,analysis:{route}}=doc;
        const key=f.kind+f.receiving;
        if(!route.blocked&&!routes.has(key)){
          const division='一二三四'.indexOf(f.receiving?.[2])+1;
          const role=(name:string)=>roles.find(r=>r.role_code===name)?.department_id;
          const received=role('RECEIVING_DIVISION_'+division);
          const unit=f.kind==='品质'?(received?await qualityDestination(m,actor.tenantId,received):null)?.unitId:role('PLANNING_CENTER');
          const leader=unit?await resolveFunctionalLeader(m,actor.tenantId,unit):null;
          const boss=f.kind==='品质'?await qualityDirector(m,actor.tenantId):null;
          routes.set(key,{leader:leader?.display_name,path:leader?.path.map(v=>v.name)??[],boss:boss?.display_name,
            same:sameApprover(leader?.id,leader?.id,boss?.id)});
        }
        const match=routes.get(key);
        route.director=f.kind==='品质'&&qualityReviewRequired(f.price);
        route.path=route.blocked?[]:match?.path??[];
        route.leader=route.blocked?null:match?.leader??null;
        route.reviewer=route.director&&!route.blocked?match?.boss??null:null;
        route.merged=!!(route.director&&!route.blocked&&match?.same);
        doc.checks={missing:['异常发生部门','异常发现日期'],orderVerified:false};
      }
      const matches:Row[]=await m.query(`SELECT DISTINCT s->>'no' as no FROM jsonb_array_elements($1::jsonb) s
        JOIN mps_order_allocations o ON o.tenant_id=$2 AND o.customer_code=btrim(s#>>'{application,client}')
        AND o.order_number=btrim(s#>>'{application,order}') AND o.item_code=btrim(s#>>'{application,item}')`,
        [JSON.stringify(records),actor.tenantId]);
      for(const doc of records)doc.checks.orderVerified=matches.some(r=>r.no===doc.no);
      const saved=await m.query(`INSERT INTO expense_history_run(tenant_id,owner_id,batch,source_no,seq,source)
        SELECT $1,$2,$3,s->>'no',(s#>>'{input,x}')::int,s FROM jsonb_array_elements($4::jsonb) s
        ON CONFLICT(tenant_id,batch,seq) DO NOTHING RETURNING id`,[...args,JSON.stringify(records)]);
      if(saved.length)await this.basics.auditIn(m,actor,'extra-logistics-expenses',saved[0].id,'history.import',null,{batch:historyBatch,part:data.part,count:saved.length},'import');
      return {added:saved.length};
    });
  }
  list(actor:Actor){
    return this.tx(actor,async(m,args)=>{
      const rows:Row[]=await m.query(`SELECT h.id,h.source,h.preview,h.stage,h.version,h.root_id,e.document_no,e.status,h.attempts,h.updated_at,h.runs
        FROM expense_history_run h LEFT JOIN classified_expenses e ON e.id=h.root_id AND e.tenant_id=h.tenant_id AND e.test_batch_id IS NOT NULL
        WHERE h.tenant_id=$1 AND h.owner_id=$2 AND h.batch=$3 ORDER BY h.source_no`,args);
      return rows.map(({source,preview,...state})=>({...source,preview,run:state,
        analysis:{...source.analysis,verdict:preview?compareDirections(source,preview):state.stage}}));
    });
  }
  async run(actor:Actor,seqs:number[]){
    authorizeHistory(actor);
    if(!Array.isArray(seqs)||!seqs.length||seqs.length>8||!seqs.every(Number.isSafeInteger)||new Set(seqs).size!==seqs.length)
      throw new BadRequestException('每批限一至八个历史序号');
    if(this.active>=4)throw new ConflictException('并发已满');
    this.active++;
    try{
      const chosen:Row[]=await this.tx(actor,async(m,args)=>m.query(`WITH picked AS (
        SELECT id FROM expense_history_run WHERE ${filter} AND seq=ANY($4::int[]) AND root_id IS NULL AND preview IS NULL
        AND attempts<3 AND (stage IN ('待预判','技术失败') OR (stage='预判中' AND updated_at<now()-interval '4 minutes'))
        ORDER BY seq FOR UPDATE SKIP LOCKED), claimed AS (
        UPDATE expense_history_run h SET stage='预判中',updated_at=now(),attempts=attempts+1,version=version+1 FROM picked
        WHERE h.id=picked.id RETURNING h.seq,h.source->'input' input,h.version,h.attempts) SELECT * FROM claimed ORDER BY seq`,[...args,seqs]));
      if(!chosen.length)return [];
      const started=Date.now(),usage:Row={};let results:unknown[]=[];
      try{
        const fix=chosen.some(s=>s.attempts>1)?'上次校验失败，请逐字引用原文，核对序号及枚举。':'';
        const call=await this.ai.complete('kdos-abnormal-judge',instructions+fix,chosen.map(v=>v.input));
        if(call.modelId!=='deepseek-flash')throw new Error('model');
        Object.assign(usage,{provider:call.provider,model:call.modelId,input:call.inputTokens,output:call.outputTokens});
        const rows=(call.content as {r?:unknown[]})?.r;
        if(Array.isArray(rows))results=rows;
      }catch(e){
        const code=String((e as Row)?.code);
        usage.error=/^AI_[A-Z_]+$/.test(code)?code:'AI_UNAVAILABLE';
      }
      const at=new Date().toISOString(),ms=Date.now()-started;
      return this.tx(actor,async(m,args)=>{
        const response:Row[]=[];
        for(const job of chosen){
          const found=results.filter(s=>Array.isArray(s)&&s[0]===job.seq);
          const valid=found.length===1?validate(job.input,found[0]):undefined;
          const result=valid&&valid.materials.length?{...valid,model:usage.model,at}:null;
          const stage=stageOf(result??undefined);
          const record={...usage,at,ms,seqs:chosen.map(s=>s.seq),error:result?null:usage.error??'VALIDATION'};
          const [row]=await m.query(`WITH changed AS (UPDATE expense_history_run SET stage=$6,preview=$7::jsonb,version=version+1,
              updated_at=now(),runs=runs||jsonb_build_array($8::jsonb)
              WHERE ${filter} AND seq=$4 AND version=$5 AND stage='预判中' RETURNING id) SELECT id FROM changed`,
            [...args,job.seq,job.version,stage,result?JSON.stringify(result):null,JSON.stringify(record)]);
          if(!row)throw new ConflictException('历史预判版本变化');
          await this.basics.auditIn(m,actor,'extra-logistics-expenses',row.id,'history.preview',null,{seq:job.seq,stage,...record});
          response.push({seq:job.seq,stage,ms,error:record.error});
        }
        return response;
      });
    }finally{this.active--;}
  }
}

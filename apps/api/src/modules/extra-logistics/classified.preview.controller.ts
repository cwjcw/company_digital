import {logisticsAssert,logisticsWriteFields} from './extra-logistics.policy';
import {checkAdvice,ruleSql} from './expense-suggestion';
import {expenseLevel,expenseDay,intakeValue} from '@kdos/contracts';
import {Body, ConflictException, Controller, ForbiddenException, Header, Param, Post, Req, ServiceUnavailableException, UseGuards} from '@nestjs/common';
import type {Request} from 'express';
import {AuthGuard} from '../../auth';
import {PreviewRelay} from './preview-relay';
import {expenseActor} from './abnormal-expense-basics.controller';
import {expenseAdmin, type ExpenseActor, type ExpenseRow} from './abnormal-expense.policy';
import {ClassifiedApplication} from './classified.application';
import {ClassifiedQuery} from './classified.query';
import {checked,only} from './classified.domain';

function maskedInput(a:ExpenseRow) {
  let fact = String(a.reason);
  if(a.intake?.impact)fact+='，'+a.intake.impact;
  for (const token of [a.initiator,a.shop_name,a.customer_code,a.order_number,a.documentNo,...(a.item_codes??[])]) {
    if (token) fact = fact.split(String(token)).join('□');
  }
  const cleaned = fact.replace(/(?:https?:\/\/|www\.)\S+|\S+@\S+/gi,'□')
    .replace(/[^，。；,;\n]{0,30}(?:有限公司|公司|专卖店|先生|女士|总监|经理)/g,'□')
    .split(/[，。；,;\n]/).filter(s=>!/(承担|扣罚|分摊|判责|电话|姓名|地址|判定为)/.test(s))
    .join('，').replace(/[^一-龥，。、；：（）！？]+/g,'□');
  const factText = cleaned.replace(/□+/g,'□');
  const kind = a.categories.map((item:ExpenseRow)=>item.sub_category).join('、');
  const fee = String(a.materials?.values?.fee??'').replace(/[^一-龥]/g,'').slice(0,24);
  const context=a.intake?{stage:a.intake.stage,event:a.intake.event,quantity:Number.isSafeInteger(a.quantity)?a.quantity:undefined,
    discovered:expenseDay(a.discoveredOn),shipped:expenseDay(a.shipping_on),itemCount:a.item_codes?.length,
    loss:a.loss,estimated:a.estimatedLoss}:undefined;
  return {x:1,kind,fee,...(context?{context}:{}),fact:factText.replace(/[^一-龥]/g,'').length>=4?factText:'描述不足'};
}

@Controller('abnormal-expense/classified')
@UseGuards(AuthGuard)
export class ClassifiedPreviewController {
  private readonly pending = new Set<string>();
  constructor(private readonly app:ClassifiedApplication, private readonly query:ClassifiedQuery,
    private readonly ai:PreviewRelay) {}

  private async allowed(id:string, revision:number, actor:ExpenseActor) {
    const doc=await this.query.detail(id,actor);
    if (!actor.userId || (doc.test_batch_id && !actor.abnormalExpenseTestMode) ||
      !doc.tasks.some((t:ExpenseRow)=>t.kind==='DEPARTMENT'&&['PENDING','CONFIG','MAPPING'].includes(t.status)
       && !t.payload.qualityReview?.pending && (expenseAdmin(actor) || t.action==='DEPARTMENT' || t.action==='MAP')))
      throw new ForbiddenException('仅待判定的部门经办人或异常费用管理员可发起预判');
    if (doc.status!=='ACTIVE'||doc.revision!==revision) throw new ConflictException('请刷新单据后重试');
    return doc;
  }

  @Post('suggest')
  @Header('Cache-Control','private, no-store')
  async suggest(@Body() body:ExpenseRow,@Req() req:Request & {user:any;requestId:string}){
    const actor=expenseActor(req);
    logisticsAssert(actor,'create');
    only(body,['reason','loss','fee','shop_name','customer_code','order_number','item_codes','intake','quantity','discoveredOn','shipping_on','estimatedLoss']);
    logisticsWriteFields(actor,{description:body.reason,actual_amount:body.loss,subcategory_id:[]},true);
    checked(()=>expenseLevel(body.loss));
    if(body.intake){
      body.intake=checked(()=>intakeValue(body.intake));
      checked(()=>expenseLevel(body.estimatedLoss));
    }
    if(typeof body.reason!=='string'||body.reason.trim().length<4||body.reason.length>4000||
       !Array.isArray(body.item_codes)||body.item_codes.length>200||body.item_codes.some((v:unknown)=>typeof v!=='string'))
      throw new ConflictException('请先核实异常描述及图号');
    const key=actor.tenantId+'/'+actor.userId+'/suggest';
    if(this.pending.has(key))throw new ConflictException('正在生成建议');
    this.pending.add(key);
    try{
      const input=maskedInput({...body,initiator:req.user.display_name??req.user.displayName,categories:[],materials:{values:{fee:''}}});
      if(input.fact==='描述不足')throw new ConflictException('请补充异常发生经过');
      const call=await this.ai.complete(actor.tenantId,[input],false,true);
      const rows=(call.content as {r?:unknown[]})?.r;
      const rules=await this.app.basics.transaction(actor,m=>m.query(ruleSql,[actor.tenantId]));
      const result=Array.isArray(rows)&&rows.length===1&&checkAdvice(input,rows[0],rules,body.loss);
      if(!result||call.modelId!=='deepseek-flash')throw new ServiceUnavailableException('分类建议未通过校验，请重试');
      if(body.intake)return {...result,rule:undefined,posts:undefined};
      return result;
    }finally{this.pending.delete(key);}
  }
  @Post(':id/preview')
  @Header('Cache-Control','private, no-store')
  async preview(@Param('id') id:string,@Body() body:{revision:number},
    @Req() req:Request & {user:any;requestId:string}) {
    const actor=expenseActor(req);
    const doc=await this.allowed(id,body.revision,actor);
    if (doc.application.aiPreview) return doc.application.aiPreview;
    const key=[actor.tenantId,id.toLowerCase(),doc.revision].join('/');
    if (this.pending.has(key)) throw new ConflictException('该版本正在预判，请稍后刷新');
    this.pending.add(key);
    try {
      const input=maskedInput(doc.application);
      const call=await this.ai.complete(actor.tenantId,[input],false,true);
      const rows=(call.content as {r?:unknown[]})?.r;
      const rules=await this.app.basics.transaction(actor,m=>m.query(ruleSql,[actor.tenantId]));
      const result=Array.isArray(rows)&&rows.length===1&&checkAdvice(input,rows[0],rules,doc.loss);
      if (!result||call.modelId!=='deepseek-flash') throw new ServiceUnavailableException('预判结果校验失败，请重试');
      const snapshot={...result,model:call.modelId,at:call.finishedAt};
      await this.allowed(id,body.revision,actor);
      return this.app.basics.transaction(actor,async m=>{
        const [written]=await m.query(`UPDATE classified_expenses e SET
          application=jsonb_set(application,'{aiPreview}',$5::jsonb), version=version+1,
          updated_at=now(),updated_by=$6
          WHERE e.tenant_id=$1 AND e.id=$2 AND e.revision=$3 AND e.version=$4
          AND e.status='ACTIVE' AND NOT application ? 'aiPreview'
          AND (e.test_batch_id IS NULL OR EXISTS (SELECT 1 FROM abnormal_expense_test_batches b
            WHERE b.tenant_id=e.tenant_id AND b.id=e.test_batch_id AND b.status='OPEN'))
          AND EXISTS (SELECT 1 FROM classified_tasks t WHERE t.tenant_id=e.tenant_id AND t.root_id=e.id
            AND t.revision=e.revision AND t.kind='DEPARTMENT' AND t.status IN ('CONFIG','PENDING','MAPPING')
            AND t.payload#>>'{qualityReview,pending}' IS DISTINCT FROM 'true'
            AND ($7::boolean OR t.assignee_id::text=$6)) RETURNING id`,
          [actor.tenantId,id,doc.revision,doc.version,JSON.stringify(snapshot),actor.userId,expenseAdmin(actor)]);
        if (!written) throw new ConflictException('单据已更新，请刷新查看');
        await this.app.basics.auditIn(m,actor,'extra-logistics-expenses',id,'classified.preview',null,{
          revision:doc.revision,model:call.modelId,at:call.finishedAt,input:call.inputTokens,output:call.outputTokens
        });
        return snapshot;
      });
    } finally {this.pending.delete(key);}
  }
}

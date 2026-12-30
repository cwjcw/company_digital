import {firstAdvice,maskedInput} from './expense-first-review';
import {logisticsAssert,logisticsWriteFields} from './extra-logistics.policy';
import {checkAdvice,ruleSql} from './expense-suggestion';
import {expenseAmounts,expenseLevel,intakeValue} from '@kdos/contracts';
import {Body, ConflictException, Controller, ForbiddenException, Header, Param, Post, Req, ServiceUnavailableException, UseGuards} from '@nestjs/common';
import type {Request} from 'express';
import {AuthGuard} from '../../auth';
import {PreviewRelay} from './preview-relay';
import {expenseActor} from './abnormal-expense-basics.controller';
import {expenseAdmin, type ExpenseActor, type ExpenseRow} from './abnormal-expense.policy';
import {ClassifiedApplication} from './classified.application';
import {ClassifiedQuery} from './classified.query';
import {checked,only} from './classified.domain';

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
    only(body,['reason','loss','fee','shop_name','customer_code','order_number','item_codes','sales_delivery_id','intake','quantity','discoveredOn','shipping_on','estimatedLoss']);
    logisticsWriteFields(actor,{description:body.reason,actual_amount:body.loss,subcategory_id:[]},true);
    checked(()=>expenseLevel(body.loss));
    if(body.intake){
      body.intake=checked(()=>intakeValue(body.intake));
      Object.assign(body,checked(()=>expenseAmounts(body.estimatedLoss,body.loss)));
    }
    if(typeof body.reason!=='string'||body.reason.trim().length<4||body.reason.length>4000||
       !Array.isArray(body.item_codes)||body.item_codes.length>200||body.item_codes.some((v:unknown)=>typeof v!=='string'))
      throw new ConflictException('请先核实异常描述及图号');
    const key=actor.tenantId+'/'+actor.userId+'/suggest';
    if(this.pending.has(key))throw new ConflictException('正在生成建议');
    this.pending.add(key);
    try{
      // Resolve the same source fields as submission, releasing the transaction before inference.
      const input=await this.app.basics.transaction(actor,async m=>{
        const [user]=await m.query('SELECT display_name FROM users WHERE id=$1 AND tenant_id=$2',[actor.userId,actor.tenantId]);
        if(!user)throw new ForbiddenException('当前申请人不可用');
        const delivery=body.sales_delivery_id?await this.app.sales.currentIn(m,body.sales_delivery_id,body,actor,true,false):null;
        return maskedInput({...body,quantity:body.quantity??0,reason:body.reason.trim(),initiator:user.display_name,
          documentNo:delivery?.documentNo,shipping_on:delivery?.shippingOn,categories:[],materials:{values:{fee:''}}});
      });
      if(input.fact==='描述不足')throw new ConflictException('请补充异常发生经过');
      const call=await this.ai.complete(actor.tenantId,[input],false,true,true);
      const rows=(call.content as {r?:unknown[]})?.r;
      const rules=await this.app.basics.transaction(actor,m=>m.query(ruleSql,[actor.tenantId]));
      const result=Array.isArray(rows)&&rows.length===1&&firstAdvice(input,rows[0],rules,body.loss);
      if(!result||call.modelId!=='deepseek-flash')throw new ServiceUnavailableException('分类建议未通过校验，请重试');
      const manualReview=this.ai.reviews.save(actor,body,input,rows[0],call.finishedAt);
      return {...result,manualReview,rule:undefined,posts:undefined,policyEvidence:undefined,basis:undefined};
    }finally{this.pending.delete(key);}
  }
  @Post(':id/department-advice')
  @Header('Cache-Control','private, no-store')
  async department(@Param('id') id:string,@Body() body:ExpenseRow,@Req() req:Request & {user:any;requestId:string}){
    const actor=expenseActor(req);
    only(body,['taskId','revision','version','facts']);
    const load=async()=>{
      const doc=await this.allowed(id,body.revision,actor);
      const task=doc.tasks.find((t:ExpenseRow)=>t.id===body.taskId&&t.kind==='DEPARTMENT'&&t.action==='DEPARTMENT'&&
        t.version===body.version&&t.status==='PENDING'&&!t.payload.qualityReview?.pending);
      if(!doc.canPreview||!task)throw new ForbiddenException('当前任务不可判定，请刷新后核对经办人及版本');
      return {doc,task};
    };
    const {doc,task}=await load();
    const facts=body.facts??{};
    if(typeof facts!=='object'||Array.isArray(facts))throw new ConflictException('补充材料格式无效');
    const labels:Record<string,string>={qstep:'工序批次',qobs:'缺陷记录',qinspect:'检验记录',qjob:'返工记录',qrework:'返工情况',
      tlink:'交接与增费',reviewBasis:'核实事实',supplier:'涉及外部单位'};
    only(facts,Object.keys(labels));
    const additions:string[]=[];
    for(const [k,label] of Object.entries(labels)){
      const v=facts[k];
      if(v==null||v==='')continue;
      if(typeof v!=='string'||v.length>2000||k==='supplier'&&v!=='是')throw new ConflictException('请核对补充材料');
      if(v.trim()&&(k==='supplier'||!doc.application.reason.includes(v.trim())))additions.push(label+'：'+(k==='supplier'?'供应商':v.trim()));
    }
    const input=maskedInput({...doc.application,reason:[doc.application.reason,...additions].join('，'),
      categories:[{sub_category:task.payload.category}],loss:task.amount});
    if(input.fact==='描述不足'||input.fact.length>4096)throw new ConflictException('请简要补充实际经过、检验或交接记录后再判定');
    const key=[actor.tenantId,actor.userId,task.id,'department'].join('/');
    if(this.pending.has(key))throw new ConflictException('本任务正在判定');
    this.pending.add(key);
    try{
      const call=await this.ai.complete(actor.tenantId,[input],false,true,true);
      const rows=(call.content as {r?:unknown[]})?.r;
      await load();
      const rules=await this.app.basics.transaction(actor,m=>m.query(ruleSql,[actor.tenantId]));
      const result=Array.isArray(rows)&&rows.length===1&&firstAdvice(input,rows[0],rules,task.amount);
      if(!result||call.modelId!=='deepseek-flash')throw new ServiceUnavailableException('本次未通过原文校验，请核对事实后再判定');
      const same=doc.application.categories.length===1&&result.categories[0]?.name===task.payload.category;
      const safe=same&&!facts.supplier;
      return {...result,stage:'DEPARTMENT',rule:safe?result.rule:undefined,
        materials:facts.supplier?['已填写供应商，请核对合同、维修承接与追偿依据，暂不采用内部比例']:same?result.materials:['请先核对本分类的独立费用及发生经过',...result.materials]};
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

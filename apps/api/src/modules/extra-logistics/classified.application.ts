import {PreviewRelay} from './preview-relay';
import {firstAdvice,isDesignReview,maskedInput} from './expense-first-review';
import {OBJECT_STORAGE,type ObjectStorage} from '../../storage/object-storage';
import {applicableDuties,dutyCatalog,dutyReport} from './expense-duties';
import {expenseAmounts,intakeValue} from '@kdos/contracts';
import {historicalDivision,routeProblem,ruleSql} from './expense-suggestion';
import { Inject, Optional, BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { EntityManager as Manager } from 'typeorm';
import { expenseDay,evidenceVersion,localDutySummary,validateMaterials,expenseCenters,expenseChildNumber,expenseLevel,fixed,scaled,splitMoney,sumMoney,virtualExpense,sopChoices,requiresGeneralManager } from '@kdos/contracts';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import { expenseDate,expenseText,expenseUuid } from './abnormal-expense-basics.domain';
import { expenseAdmin, type ExpenseActor as Actor, type ExpenseRow as Row } from './abnormal-expense.policy';
import { logisticsAssert,logisticsWriteFields } from './extra-logistics.policy';
import { approvalField,approvalResourceGrant } from './extra-logistics-approval.policy';
import { ExtraLogisticsApplication } from './extra-logistics.application';
import { ExtraLogisticsSalesQuery } from './extra-logistics-sales.query';
import { resolveDepartmentApprover, resolveFunctionalLeader } from '../organization-directory/department-approval-resolver';
import { NotificationService } from '../notifications/notification.service';
import { EXTRA_LOGISTICS_EVENT } from '../notifications/notification-event.registry';
import { allocatePersonnel,appealAlreadyFiled,canAppeal,checked,departmentAmounts,humanAllocation,only,positions,reconcile } from './classified.domain';

import {receiptFor} from './history-ai';
import {scopeHistory} from './history-run.application';
import {sameApprover} from './approval-merge';
import {researchDestination,qualityDestination, qualityDirector, qualityReviewRequired} from './classified.quality';

const day=(at:Date=new Date())=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(at);
// Single operator, one pre-authorized idempotency receipt, isolated from the shared batch clock.
function station(root:Row){return !!root.test_batch_id&&typeof root.application?.acceptanceAt==='string';}
const resource='extra-logistics-expenses';
export function taskAccess(actor:Actor,write=false){
  const action=write?'update':'read';
  if(expenseAdmin(actor))return;
  const explicit=approvalResourceGrant(actor,action);
  if(explicit&&!actor.tableDataScopes?.some(s=>s.resource==='extra-logistics-approval-tasks'&&s.scope==='ALL'&&(!s.actions||s.actions.includes(action))))
    throw new ForbiddenException('当前审批数据范围不支持此任务');
  const keys=write?['responsibility_decisions','opinion']:['document_no','actual_amount','description','customer_code','order_number','item_codes','departments','personnel','product_files','evidence_files','sop_files','responsibility_decisions','opinion'];
  if(!keys.every(key=>approvalField(actor,key,action)))throw new ForbiddenException('缺少判定必需字段权限');
}
export async function configured(m:Manager,tenant:string,role:string){
  const [binding]=await m.query(`SELECT r.department_id,r.version,u.id FROM abnormal_workflow_roles r
    LEFT JOIN users u ON u.id::text=r.user_ids->>0 AND jsonb_array_length(r.user_ids)=1 AND u.enabled AND u.tenant_id=r.tenant_id
    WHERE r.tenant_id=$1 AND r.role_code=$2 AND r.deleted_at IS NULL AND r.is_enabled`,[tenant,role]);
  return binding as Row|undefined;
}
// A preview conveys no authority to assign. Re-read and lock the binding in the command.
export async function assignmentTarget(m:Manager,tenant:string,task:Row,lock=false){
  const departmental=['DEPARTMENT','PERSONAL'].includes(task.kind);
  const [binding]=task.kind==='PERSONAL'?[]:await m.query(`SELECT r.department_id,r.version,r.user_ids FROM abnormal_workflow_roles r
    WHERE r.tenant_id=$1 AND r.role_code=$2 AND r.is_enabled AND r.deleted_at IS NULL ${lock?'FOR SHARE OF r':''}`,[tenant,task.payload.role]);
  const route=task.payload.qualityRoute;
  const pendingDirector=task.payload.qualityReview?.pending;
  const functional=task.kind==='DEPARTMENT'&&!!(route||task.payload.functional);
  const destination=route&&!pendingDirector?await qualityDestination(m,tenant,route.receivingId):null;
  const unit=task.payload.research?await researchDestination(m,tenant):destination?destination.unitId:task.kind==='DEPARTMENT'?binding?.department_id:task.kind==='PERSONAL'?task.unit_id:null;
  const [department]=unit?await m.query('SELECT name FROM organization_units WHERE id=$1 AND enabled',[unit]):[];
  const approver=pendingDirector?await qualityDirector(m,tenant)
    :functional?await resolveFunctionalLeader(m,tenant,unit)
    :department?await resolveDepartmentApprover(m,tenant,unit):null;
  const id=departmental?approver?.id:binding?.user_ids?.length===1?binding.user_ids[0]:null;
  const [recipient]=id?await m.query(`SELECT id,display_name FROM users WHERE tenant_id=$1 AND id::text=$2 AND enabled ${lock?'FOR SHARE':''}`,[tenant,id]):[];
  const prior=task.payload.LIU_LIQIU;
  const merged=pendingDirector&&route?.requiresDirector&&!!task.payload.qualityReview.submittedAt
    ?sameApprover(task.payload.qualityReview.operator,task.payload.qualityReview.submittedBy,recipient?.id)
    :task.kind==='REVIEW'&&task.payload.role==='GENERAL_MANAGER'&&sameApprover(prior?.owner,prior?.actor,recipient?.id);
  return {approver,preview:{merged,
    department:department?.name??null,unitId:department?unit:null,departmental,functional,
    matchedDepartment:approver&&'departmentName' in approver?approver.departmentName:null,
    levelsUp:approver&&'levelsUp' in approver?approver.levelsUp:null,
    recipient:recipient?.display_name??null,recipientId:recipient?.id??null,
    roleVersion:binding?.version??null,departmentVersion:approver?.department_version??null
  }};
}
const label:Record<string,string>={DEPARTMENT:'部门责任判定',PERSONAL:'个人费用判定',FINAL:'拟判定结果',APPEAL:'申诉审批',REVIEW:'整单责任汇总审批'};
@Injectable()
export class ClassifiedApplication {
  constructor(readonly basics:AbnormalExpenseBasicsApplication,readonly app:ExtraLogisticsApplication,
    readonly sales:ExtraLogisticsSalesQuery,readonly notices:NotificationService,@Optional() @Inject(OBJECT_STORAGE) private readonly dutyStore?:ObjectStorage,
    @Optional() @Inject(PreviewRelay) private readonly relay?:PreviewRelay){}
  catalog(tenant:string){return dutyCatalog(this.dutyStore,tenant);}
  async testMode(actor:Actor){
    if(!actor.abnormalExpenseTestMode||!actor.userId)throw new ForbiddenException('当前账号未启用异常费用测试模式');
    return this.basics.transaction(actor,async m=>{
      const [batch]=await m.query("SELECT id,batch_code,status,test_clock_at,created_at,closed_at,version FROM abnormal_expense_test_batches WHERE tenant_id=$1 AND status='OPEN'",[actor.tenantId]);
      return {enabled:process.env.KDOS_ABNORMAL_TEST_MODE_ENABLED==='true',history:!!actor.isSystemAdmin,batch:batch??null};
    });
  }
  async openTestBatch(actor:Actor){
    if(!actor.abnormalExpenseTestMode||!actor.userId)throw new ForbiddenException('当前账号未启用异常费用测试模式');
    return this.basics.transaction(actor,async m=>{
      await m.query("SELECT pg_advisory_xact_lock(hashtextextended($1,17974008))",[actor.tenantId]);
      const [existing]=await m.query("SELECT id,batch_code,status,test_clock_at,created_at,closed_at,version FROM abnormal_expense_test_batches WHERE tenant_id=$1 AND status='OPEN' FOR UPDATE",[actor.tenantId]);
      if(existing)return {batch:existing,created:false};
      const [{id}]=await m.query('SELECT uuidv7() AS id');
      const stamp=new Date().toISOString().replace(/[-:TZ.]/g,'').slice(0,14),batchCode=`TEST-${stamp}`;
      const [batch]=await m.query(`INSERT INTO abnormal_expense_test_batches(tenant_id,id,batch_code,created_by)
        VALUES($1,$2::uuid,$3,$4::uuid) RETURNING id,batch_code,status,test_clock_at,created_at,closed_at,version`,[actor.tenantId,id,batchCode,actor.userId]);
      await this.basics.auditIn(m,actor,'abnormal-expense-test-batches',id,'abnormal_expense.test_batch_opened',null,{batchCode,status:'OPEN'});
      return {batch,created:true};
    });
  }
  async setTestClock(id:string,raw:unknown,expectedVersion:number,actor:Actor){
    if(!actor.abnormalExpenseTestMode||!actor.userId)throw new ForbiddenException('当前账号未启用异常费用测试模式');
    if(typeof raw!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(raw)||!Number.isSafeInteger(expectedVersion))throw new BadRequestException('测试时钟或版本无效');
    const next=new Date(raw);if(!Number.isFinite(next.getTime())||next.getTime()>Date.now()+365*86400000)throw new BadRequestException('测试时钟最多可推进一年');
    return this.basics.transaction(actor,async m=>{
      const [batch]=await m.query("SELECT * FROM abnormal_expense_test_batches WHERE tenant_id=$1 AND id=$2::uuid AND status='OPEN' FOR UPDATE",[actor.tenantId,expenseUuid(id)]);
      if(!batch)throw new NotFoundException('开放测试批次不存在');
      if(batch.version!==expectedVersion)throw new ConflictException('测试批次已更新，请刷新');
      if(next.getTime()<new Date(batch.test_clock_at).getTime())throw new BadRequestException('测试时钟只允许向前推进');
      const [updated]=await m.query(`UPDATE abnormal_expense_test_batches SET test_clock_at=$3::timestamptz,version=version+1
        WHERE tenant_id=$1 AND id=$2::uuid AND status='OPEN' AND version=$4 RETURNING id,batch_code,status,test_clock_at,created_at,closed_at,version`,[actor.tenantId,id,next.toISOString(),expectedVersion]);
      if(!updated)throw new ConflictException('测试批次已更新，请刷新');
      await this.basics.auditIn(m,actor,'abnormal-expense-test-batches',id,'abnormal_expense.test_clock_advanced',{testClockAt:batch.test_clock_at},{testClockAt:updated.test_clock_at});
      return {batch:updated};
    });
  }
  async closeTestBatch(id:string,expectedVersion:number,actor:Actor){
    if(!actor.abnormalExpenseTestMode||!actor.userId)throw new ForbiddenException('当前账号未启用异常费用测试模式');
    return this.basics.transaction(actor,async m=>{
      const [batch]=await m.query(`UPDATE abnormal_expense_test_batches SET status='CLOSED',closed_at=clock_timestamp(),version=version+1
        WHERE tenant_id=$1 AND id=$2::uuid AND status='OPEN' AND version=$3 RETURNING id,batch_code,status,test_clock_at,created_at,closed_at,version`,[actor.tenantId,expenseUuid(id),expectedVersion]);
      if(!batch)throw new ConflictException('测试批次不存在、已关闭或版本已变化');
      await this.basics.auditIn(m,actor,'abnormal-expense-test-batches',id,'abnormal_expense.test_batch_closed',{status:'OPEN'},{status:'CLOSED',testClockAt:batch.test_clock_at});
      return {batch};
    });
  }
  async notify(m:Manager,actor:Actor,root:Row,task:Row,kind='ASSIGNED',target=task.assignee_id,mergedRecipients?:number,summary?:string){
    if(root.test_batch_id&&root.application?.silentRun)return;
    if(station(root)&&(!summary||kind!=='COMPLETED'))return;
    if(!target){
      const admins:Row[]=await m.query(`SELECT DISTINCT u.id FROM users u JOIN administrator_grants g ON g.tenant_id=u.tenant_id AND g.user_id=u.id
        WHERE u.enabled AND u.tenant_id=$1 AND (g.system_admin OR g.module_codes ? 'abnormal-expense')`,[actor.tenantId]);
      for(const admin of admins)await this.notify(m,actor,root,task,'CONFIG_ERROR',admin.id);
      return;
    }
    const title=task.status==='MANUAL'?'判责待人工核验':task.status==='FAILED'?'判责任务需重试':kind==='RETRACTED'?'异常费用状态已变更':kind==='RECONFIRM'?'判定结果已更新':kind==='CONFIG_ERROR'?'审批人待配置':kind==='COMPLETED'?'异常费用已归档':kind==='RESULT'?'申诉已处理':label[task.kind];
    const message=task.kind==='FINAL'&&kind==='ASSIGNED'?`${task.number} ${task.payload.label} 拟承担${task.amount}元，尚未生效。送达后5个自然日内可申诉，截止时间见详情。`:kind==='RECONFIRM'?
      task.number+' 判定已更新。原承担 '+task.payload.previousAmount+' 元，现承担 '+task.amount+' 元。原申诉期限不变，详情见单据。':'请登录查看获权详情。';
    const link=(process.env.PUBLIC_WEB_URL??process.env.WEB_BASE_URL??'https://knplan.cuixiaoyuan.cn').replace(/\/$/,'')+'/abnormal-expense/extra-logistics?case='+root.id;
    await this.notices.enqueueEvent(actor.tenantId,{eventType:EXTRA_LOGISTICS_EVENT,channel:'WECHAT_WORK',createdBy:actor.userId,
      dedupKey:['v62',root.id,root.version,task.id,task.version,kind,target].join(':'),payload:{classified:true,expenseId:root.id,taskId:task.id,taskVersion:task.version,
        contentVersion:root.revision,kind,recipientId:target,documentNo:root.document_no,title:summary?'异常费用补充材料验收结果':title,message:summary??message,stage:label[task.kind],dueAt:'见详情',link,
        ...(root.test_batch_id?{testBatchId:root.test_batch_id,...(mergedRecipients?{mergedRecipients}: {})}: {})}},m);
  }
  async issue(m:Manager,actor:Actor,root:Row,input:Row){
    let testOwner:string|null=null;
    // An unstaffed FINAL is an unallocated amount, never an approval assignment.
    const simulateMissingApprover=!input.payload?.aiOnly&&!input.payload?.functional&&!input.assignee&&input.kind!=='FINAL'&&Boolean(root.test_batch_id);
    if(simulateMissingApprover){const [batch]=await m.query("SELECT created_by FROM abnormal_expense_test_batches WHERE tenant_id=$1 AND id=$2::uuid",[actor.tenantId,root.test_batch_id]);testOwner=batch?.created_by??null;}
    const testAssigned=simulateMissingApprover&&Boolean(testOwner||actor.abnormalExpenseTestMode);
    const recipient=input.assignee??(testAssigned?testOwner??actor.userId:null);
    const [priorDelivery]=input.kind==='FINAL'&&recipient?await m.query(`SELECT
      CASE WHEN $5::uuid IS NOT NULL THEN COALESCE(test_delivered_at,delivered_at) ELSE delivered_at END delivered_at,
      CASE WHEN $5::uuid IS NOT NULL THEN COALESCE(test_deadline,deadline) ELSE deadline END deadline,amount FROM classified_tasks
      WHERE tenant_id=$1 AND root_id=$2 AND unit_id=$3 AND assignee_id=$4 AND kind='FINAL'
        AND (CASE WHEN $5::uuid IS NOT NULL THEN COALESCE(test_delivered_at,delivered_at) ELSE delivered_at END) IS NOT NULL
      ORDER BY 1 LIMIT 1`,[actor.tenantId,root.id,input.unitId,recipient,root.test_batch_id??null]):[];
    const [task]=await m.query(`INSERT INTO classified_tasks(tenant_id,root_id,revision,kind,number,parent_id,category_id,unit_id,assignee_id,status,amount,ratio,payload,created_by,updated_by,decision_version,delivered_at,deadline,test_delivered_at,test_deadline)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::uuid,$14::text,$15,$16,$17,$18,$19) RETURNING *`,
      [actor.tenantId,root.id,root.revision,input.kind,input.number,input.parentId??null,input.categoryId??null,input.unitId??null,recipient,
        input.status??(recipient?'PENDING':'CONFIG'),input.amount,input.ratio??null,JSON.stringify({...input.payload,...(testAssigned?{testAssignment:{assignedToBatchOwner:recipient,createdBy:actor.userId,unconfiguredApprover:true,representedRole:input.payload?.role??input.kind}}:{})}),actor.userId,input.decisionVersion??1,
        root.test_batch_id?null:priorDelivery?.delivered_at??null,root.test_batch_id?null:priorDelivery?.deadline??null,
        root.test_batch_id?priorDelivery?.delivered_at??null:null,root.test_batch_id?priorDelivery?.deadline??null:null]);
    await this.basics.auditIn(m,actor,resource,task.id,'classified.issued',null,{root:root.id,revision:root.revision,kind:task.kind,number:task.number,assignee:recipient,status:task.status});
    if(priorDelivery){
      await this.notify(m,actor,root,{...task,payload:{...task.payload,previousAmount:priorDelivery.amount}},'RECONFIRM');
    }else if(recipient||task.status==='CONFIG')await this.notify(m,actor,root,task);
    return task as Row;
  }
  async files(m:Manager,ids:unknown,purpose:string,actor:Actor,rootId:string){
    if(!Array.isArray(ids)||ids.length>50||new Set(ids).size!==ids.length)throw new BadRequestException('附件清单无效');
    if(!ids.length)return [];
    const rows=await m.query(`WITH linked AS (UPDATE extra_logistics_attachments SET classified_id=$1 WHERE tenant_id=$2 AND id=ANY($3::uuid[])
      AND purpose=$4 AND created_by=$5 AND expense_id IS NULL AND (classified_id IS NULL OR classified_id=$1) RETURNING id,name) SELECT * FROM linked`,
      [rootId,actor.tenantId,ids.map(id=>expenseUuid(id)),purpose,actor.userId]);
    if(rows.length!==ids.length)throw new ForbiddenException('附件用途或归属不符');
    return rows;
  }
  async submit(request:Row,key:unknown,actor:Actor,revision?:{id:string;version:number}){
    const body:Row=JSON.parse(JSON.stringify(request));
    logisticsAssert(actor,'create');
    if(revision&&!Number.isSafeInteger(revision.version))throw new BadRequestException('缺少原申请版本');
    only(body,['departmentId','receivingId','occurrenceId','discoveredOn','loss','estimatedLoss','manualReview','intake','quantity','reason','customer_code','order_number','item_codes','sales_delivery_id','shop_name','product_files','evidence_files','categories','materials','testAcceptance','historyId','historyVersion','historyCopy']);
    logisticsWriteFields(actor,{initiator_department_id:body.departmentId,receiving_department_id:body.receivingId,actual_amount:body.loss,...(body.intake?{estimated_amount:body.estimatedLoss}:{}),
      description:body.reason,customer_code:body.customer_code,order_number:body.order_number,item_codes:body.item_codes,quantity:body.quantity,subcategory_id:body.categories,
      ...Object.fromEntries(['sales_delivery_id','shop_name','product_files','evidence_files'].filter(k=>body[k]!=null).map(k=>[k,body[k]]))},true);
    return this.basics.transaction(actor,async m=>{
      const receipt=await this.basics.receiptIn(m,actor,key,{action:'v62.submit',body,revision},async()=>{
      const tenant=actor.tenantId,units=(await this.app.organizationIn(m)).filter(u=>u.enabled);
      let testBatch:Row|null=null;
      if(actor.abnormalExpenseTestMode){
        [testBatch]=await m.query("SELECT id,test_clock_at FROM abnormal_expense_test_batches WHERE tenant_id=$1 AND status='OPEN' FOR SHARE",[tenant]);
        if(!testBatch)throw new ConflictException('请先在测试模式中开启测试批次');
      }
      if(body.testAcceptance!==undefined&&(
        body.testAcceptance!==true||revision||!testBatch||!actor.isSystemAdmin||!actor.userId||
        !process.env.KDOS_ABNORMAL_ACCEPTANCE_RECEIPT||key!==process.env.KDOS_ABNORMAL_ACCEPTANCE_RECEIPT||
        process.env.KDOS_ABNORMAL_MATERIALS_ENABLED!=='true'))throw new ForbiddenException('未授权本次站内验收');
      let historical:Row|undefined;
      const copy=body.historyCopy===true;
      if(body.historyCopy!==undefined&&!copy)throw new BadRequestException('历史补证标记无效');
      if(copy||body.historyId!==undefined||body.historyVersion!==undefined){
        if(!testBatch||revision||body.testAcceptance!==undefined||!Number.isSafeInteger(body.historyVersion))throw new ForbiddenException('仅限历史批次');
        const params=await scopeHistory(m,actor);
        [historical]=await m.query(`SELECT * FROM expense_history_run WHERE tenant_id=$1 AND owner_id=$2 AND batch=$3 AND id=$4
          AND version=$5 AND (($6::boolean AND (source ? 'aiFlow' OR source ? 'sampleReview') AND stage IN ('申请阶段','部门判定','个人判定'))
          OR (NOT $6::boolean AND root_id IS NULL AND NOT (source ? 'aiFlow') AND stage IN ('预判待补证','申请待补充','申请阶段'))) FOR UPDATE`,[...params,expenseUuid(body.historyId),body.historyVersion,copy]);
        if(!historical?.preview)throw new ConflictException('记录已更新或尚未预判');
        if(historical.source.sampleReview&&(!copy||historical.source.sampleReview.id!==historical.id||
          historical.source.sampleReview.batch!==testBatch.id||historical.root_id||body.reason!==historical.source.application.fact))
          throw new ConflictException('仅允许按核对的原始资料创建一次测试申请');
        if(copy){
          const f=historical.source.application;
          if(process.env.KDOS_ABNORMAL_MATERIALS_ENABLED!=='true'||!body.reason?.startsWith(f.fact??'')||
            historical.source.aiFlow?.closed)throw new ConflictException('仅支持保留原始描述的待补证单');
          const [prior]=await m.query("SELECT document_no FROM classified_expenses WHERE tenant_id=$1 AND test_batch_id=$2 AND application->>'evidenceSource'=$3 AND status='ACTIVE' LIMIT 1",[tenant,testBatch.id,historical.id]);
          if(prior)throw new ConflictException('本批已有补证单 '+prior.document_no+'，请继续原任务');
        }
        if(historical.stage==='预判待补证'&&(!body.reason?.startsWith(historical.source.application.fact??'')||
          body.reason.trim().length<=String(historical.source.application.fact??'').trim().length))
          throw new BadRequestException('请保留原异常描述并追加核实后的证据');
      }
      const [user]=await m.query('SELECT display_name,department_paths FROM users WHERE id=$1 AND tenant_id=$2',[actor.userId,tenant]);
      const unit=(id:string)=>{const row=units.find(u=>u.id===expenseUuid(id));if(!row)throw new BadRequestException('部门不存在或已停用');return row;};
      if(!testBatch&&!user.department_paths.some((path:string[])=>JSON.stringify(path)===JSON.stringify(unit(body.departmentId).path)))throw new ForbiddenException('请选择本人所属部门');
      const receiving=unit(body.receivingId),occurrence=unit(body.occurrenceId);
      const intake=body.intake!==undefined?checked(()=>intakeValue(body.intake)):undefined;
      if(!intake&&body.estimatedLoss!==undefined)throw new BadRequestException('请填写异常环节和偏差');
      if(intake&&body.materials!==undefined)throw new BadRequestException('新版申请无需提交旧版费用凭证字段');
      const amountsInput=intake?checked(()=>expenseAmounts(body.estimatedLoss,body.loss)):undefined;
      const loss=amountsInput?.loss??checked(()=>fixed(scaled(body.loss,2))),severity=checked(()=>expenseLevel(loss)),date=day(testBatch?new Date(testBatch.test_clock_at):new Date());
      const levels=await m.query(`SELECT id,severity_name FROM incident_severity_levels WHERE tenant_id=$1 AND is_enabled AND deleted_at IS NULL AND
        ($2>amount_min OR ($2=amount_min AND include_min)) AND (amount_max IS NULL OR $2<amount_max OR ($2=amount_max AND include_max))`,[tenant,loss]);
      if(levels.length!==1||levels[0].severity_name+'事故'!==severity)throw new ConflictException('事故级别配置不一致');
      const quantity=body.quantity??0;
      if(!Number.isSafeInteger(quantity)||quantity<0||quantity>2147483647)throw new BadRequestException('数量必须为非负整数');
      const customer=expenseText(body.customer_code,'客户',128,true)!,order=expenseText(body.order_number,'销售订单号',128,true)!;
      if(!Array.isArray(body.item_codes)||!body.item_codes.length||body.item_codes.length>200)throw new BadRequestException('请选择产品图号');
      const items=body.item_codes.map((v:unknown)=>expenseText(v,'图号',128,true)!);
      if(new Set(items).size!==items.length)throw new BadRequestException('图号重复');
      let historicalReference=false;
      if(order===virtualExpense.orders){
        if(items.some((v:string)=>v!==virtualExpense.items)||body.sales_delivery_id)throw new BadRequestException('虚拟订单只能使用虚拟品号且不能关联销货单');
        if(customer!==virtualExpense.customers&&!(await m.query('SELECT 1 FROM mps_order_allocations WHERE tenant_id=$1 AND customer_code=$2 LIMIT 1',[tenant,customer])).length)throw new BadRequestException('客户不存在');
      }else{
        const lines:Row[]=await m.query('SELECT item_code FROM mps_order_allocations WHERE tenant_id=$1 AND customer_code=$2 AND order_number=$3',[tenant,customer,order]);
        if(customer===virtualExpense.customers||!lines.length||items.some((v:string)=>v!==virtualExpense.items&&!lines.some(l=>l.item_code===v))){
          // The original order may predate the planning system. Only the exact signed
          // source can be retained as an unverified reference in a silent test copy.
          const original=copy&&testBatch?historical?.source.application:undefined;
          if(!original||customer!==original.client?.trim()||order!==original.order?.trim()||items.length!==1||
            items[0]!==original.item?.trim()||customer===virtualExpense.customers||items[0]===virtualExpense.items)
            throw new BadRequestException('订单或图号归属错误');
          historicalReference=true;
        }
      }
      const delivery=body.sales_delivery_id?await this.sales.currentIn(m,body.sales_delivery_id,body,actor):null;
      if(revision){
        const [record]=await m.query("SELECT test_batch_id,application->>'acceptanceAt' AS station FROM classified_expenses WHERE tenant_id=$1 AND id=$2 AND initiator_id=$3 AND status='RETURNED' AND version=$4",[tenant,expenseUuid(revision.id),actor.userId,revision.version]);
        if(!record||record.station||record.test_batch_id&&!actor.abnormalExpenseTestMode)throw new ConflictException('请核对原申请及退回版本');
      }
      if(!expenseDay(expenseDate(body.discoveredOn),day()))throw new BadRequestException('请核对发现日期，不能使用占位日期或未来日期');
      if(!Array.isArray(body.categories)||body.categories.length>4||(!intake&&!body.categories.length))
        throw new BadRequestException('请核对分类');
      const input=maskedInput({reason:expenseText(body.reason,'异常发生原因',4000,true),initiator:user.display_name,
        customer_code:customer,order_number:order,item_codes:items,shop_name:body.shop_name,documentNo:delivery?.documentNo,
        quantity,loss,estimatedLoss:amountsInput?.estimatedLoss,intake,discoveredOn:body.discoveredOn,shipping_on:delivery?.shippingOn,categories:[]});
      const captured=this.relay?.reviews.get(actor,body,input);
      if(!captured)throw new ConflictException('请先点击“AI 判定”。资料已变更或结果过期时请重新判定，尚未派单');
      const rules=await m.query(ruleSql+' FOR SHARE',[tenant]);
      const advice=firstAdvice(input,captured.row,rules,loss);
      if(!advice)throw new ConflictException('AI 预判未通过事实校验，未派单，请重试');
      const automatic=intake&&Array.isArray(body.categories)&&!body.categories.length;
      let selection=body.categories;
      if(automatic){
        if(!advice.categories.length)throw new BadRequestException('AI 无法确定分类，请选择核查类别或补充异常经过');
        const [category]=await m.query("SELECT id FROM abnormal_expense_categories WHERE tenant_id=$1 AND major_category_code='EXTRA_LOGISTICS' AND sub_category=$2 AND is_enabled AND deleted_at IS NULL FOR SHARE",[tenant,advice.categories[0]!.name]);
        if(!category)throw new ConflictException('建议分类未启用，请核对');
        selection=[{id:category.id,ratio:'100'}];
      }
      if(!Array.isArray(selection)||selection.length<1||selection.length>4)throw new BadRequestException('请选择1至4个分类');
      const parts=selection.map((c:Row)=>{only(c,['id','ratio']);return {id:expenseUuid(c.id),ratio:c.ratio??(selection.length===1?'100':null)};});
      const amounts=checked(()=>splitMoney(loss,parts,2,true));
      const categories:Row[]=await m.query("SELECT id,sub_category,version FROM abnormal_expense_categories WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND is_enabled AND deleted_at IS NULL AND major_category_code='EXTRA_LOGISTICS' ORDER BY id FOR SHARE",[tenant,parts.map((c:Row)=>c.id)]);
      if(categories.length!==parts.length||categories.some(c=>!Object.hasOwn(expenseCenters,c.sub_category)))throw new BadRequestException('异常分类无效');
      const application:Row={initiator:user.display_name,initiatedOn:date,departmentId:body.departmentId,department:unit(body.departmentId).pathLabel,
        receivingId:receiving.id,receiving:receiving.pathLabel,occurrenceId:occurrence.id,occurrence:occurrence.pathLabel,discoveredOn:expenseDate(body.discoveredOn),
        loss,...(intake?{intake,estimatedLoss:amountsInput!.estimatedLoss}:{}),severity,quantity,reason:expenseText(body.reason,'异常发生原因',4000,true),customer_code:customer,order_number:order,item_codes:items,
        shop_name:expenseText(body.shop_name,'店铺名称',200),sales_delivery_id:delivery?.id,documentNo:delivery?.documentNo,shipping_on:delivery?.shippingOn??null,
        categories:categories.map(c=>({...c,ratio:parts.find((p:Row)=>p.id===c.id)!.ratio,amount:amounts[c.id]}))};
      if(body.testAcceptance===true||historical){
        application.acceptanceAt=new Date(testBatch!.test_clock_at).toISOString();
        application.silentRun=true;
      }
      if(historical){
        if(historical.source.application.price!==loss||(intake?amountsInput!.estimatedLoss!==loss:body.materials?.values?.basis!=='预估'))throw new BadRequestException('历史核查须保留原预估金额');
        application.historyNo=historical.source_no;
        if(copy){
          application.evidenceSource=historical.id;
          const f=historical.source.application;
          application.historyDay=expenseDay(f.day);
          application.historyReference={orderUnmatched:historicalReference,delivery:f.delivery,statedDay:expenseDay(f.shipped,application.historyDay)};
          if(delivery&&delivery.documentNo!==f.delivery)throw new BadRequestException('请核对历史销货单号，不得关联其他单据');
        }
      }
      const sameCategory=categories.length===1&&advice.categories[0]?.name===categories[0].sub_category;
      const research=isDesignReview(advice,input.fact,intake?.stage);
      if(research&&!categories.some(c=>c.sub_category==='品质原因'))throw new ConflictException('设计源头异常请核对品质原因分类，未派单');
      application.aiPreview={...advice,at:captured.at,rule:sameCategory?advice.rule:undefined,
        categorySource:automatic?'AUTO':'CONFIRMED',research};
      let useMaterials=!revision&&process.env.KDOS_ABNORMAL_MATERIALS_ENABLED==='true';
      let root!:Row;
      if(revision){
        const [before]=await m.query("SELECT * FROM classified_expenses WHERE tenant_id=$1 AND id=$2 AND initiator_id=$3 AND status='RETURNED' AND version=$4 FOR UPDATE",
          [tenant,expenseUuid(revision.id),actor.userId,revision.version]);
        if(before?.test_batch_id&&actor.abnormalExpenseTestMode!==true)throw new ForbiddenException('测试单仅限测试操作员修订');
        if(!before)throw new ConflictException('仅原申请人可按最新退回版本重新提交');
        if(station(before))throw new ConflictException('站内验收不可转为普通申请');
        if(!!before.application.intake!==!!intake)throw new ConflictException('请按原申请表版本修订');
        useMaterials=before.application.materials?.version===1;
        if(before.application.evidenceVersion===evidenceVersion)application.evidenceVersion=evidenceVersion;
        application.initiatedOn=before.application.initiatedOn;
        application.initiator=before.application.initiator;
        [root]=await m.query(`WITH changed AS (UPDATE classified_expenses SET revision=revision+1,status='ACTIVE',version=version+1,
          previous_applications=previous_applications||jsonb_build_array(jsonb_build_object('revision',revision,'application',application,'lifecycle',lifecycle)),
          loss=$3,lifecycle=NULL,archived_at=NULL,updated_at=now(),updated_by=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *) SELECT * FROM changed`,
          [tenant,before.id,loss,actor.userId]);
      }else{
      const [counter]=await m.query(`INSERT INTO extra_logistics_daily_counters(tenant_id,business_date,last_number) VALUES($1,$2,1)
        ON CONFLICT(tenant_id,business_date) DO UPDATE SET last_number=extra_logistics_daily_counters.last_number+1 WHERE extra_logistics_daily_counters.last_number<999 RETURNING last_number`,[tenant,date]);
      if(!counter)throw new ConflictException('当天流水号已用完');
      const number='YCWL'+date.replaceAll('-','')+String(counter.last_number).padStart(3,'0');
        [root]=await m.query(`INSERT INTO classified_expenses(tenant_id,initiator_id,loss,document_no,application,created_by,updated_by,test_batch_id)
        VALUES($1,$2::uuid,$3,$4,$5::jsonb,$2::uuid,$2::text,$6::uuid) RETURNING *`,[tenant,actor.userId,loss,number,JSON.stringify(application),testBatch?.id??null]);
      }
      if(historical&&(!copy||historical.source.sampleReview)){
        await m.query("UPDATE expense_history_run SET root_id=$1,stage='已转申请',updated_at=now(),version=version+1 WHERE id=$2 AND tenant_id=$3",
          [root.id,historical.id,tenant]);
      }
      const number=root.document_no;
      application.product_files=await this.files(m,body.product_files??[],'PRODUCT',actor,root.id);
      application.evidence_files=await this.files(m,body.evidence_files??[],'EVIDENCE',actor,root.id);
      if(useMaterials){
        if(!revision)application.evidenceVersion=evidenceVersion;
        const materials:ReturnType<typeof validateMaterials>=intake?{version:1,groups:[],extra:[],values:{basis:!historical&&loss!==application.estimatedLoss?'实际':'预估'}}:
          checked(()=>validateMaterials({stage:'application',amount:loss,categories:categories.map(c=>c.sub_category),hasFile:application.evidence_files.length>0},body.materials));
        if(revision){
          const [previous]=await m.query('SELECT application FROM classified_expenses WHERE tenant_id=$1 AND id=$2',[tenant,root.id]);
          const oldLines=previous.application.materials?.values?.mlines??[];
          if(oldLines.length>(materials.values.mlines?.length??0))throw new BadRequestException('修订不能删除已保存的分项凭证');
        }
        application.materials=materials;
      }else if(body.materials!==undefined)throw new BadRequestException('该版本未启用补充材料');
      await m.query('UPDATE classified_expenses SET application=$3::jsonb WHERE tenant_id=$1 AND id=$2',[tenant,root.id,JSON.stringify(application)]);
      for(const [i,c] of application.categories.entries()){
        const rd=research&&c.sub_category==='品质原因';
        const role=rd?'RD_CENTER':expenseCenters[c.sub_category]!;
        const binding=await configured(m,tenant,role);
        const route=role==='QUALITY_CENTER' && process.env.KDOS_QUALITY_DIVISION_ROUTING==='true'
          ?await qualityDestination(m,tenant,receiving.id):null;
        const unitId=rd?await researchDestination(m,tenant):route?.division?route.unitId:binding?.department_id;
        const approver=await resolveFunctionalLeader(m,tenant,unitId);
        await this.issue(m,actor,root,{kind:'DEPARTMENT',number:expenseChildNumber(number,i+1),unitId,assignee:approver?.id,
          categoryId:c.id,amount:c.amount,ratio:c.ratio,payload:{category:c.sub_category,role,approver,functional:true,...(rd?{research:true}:{}),
            ...(route?.division?{qualityRoute:{...route,requiresDirector:qualityReviewRequired(c.amount)}}:{})}});
      }
      await this.basics.auditIn(m,actor,resource,root.id,'classified.submitted',null,application);
      return {id:root.id,number};
      });
      if(!receipt.repeated)return receipt;
      const [same]=await m.query('SELECT id,document_no AS number FROM classified_expenses WHERE tenant_id=$1 AND id=$2 AND initiator_id=$3',[actor.tenantId,receipt.id,actor.userId]);
      if(!same)throw new ConflictException('申请回执不存在');
      return same as Row;
    });
  }
  async historicalAssessment(id:string,body:Row,actor:Actor){
    logisticsAssert(actor,'create');
    return this.basics.transaction(actor,async m=>{
      const args=await scopeHistory(m,actor);
      const tenant=actor.tenantId;
      const [h]=await m.query('SELECT * FROM expense_history_run WHERE tenant_id=$1 AND owner_id=$2 AND batch=$3 AND id=$4 FOR UPDATE',[...args,expenseUuid(id)]);
      if(!h||h.preview?.model!=='deepseek-flash')throw new ConflictException('历史申请或预判不存在');
      const flow=receiptFor(body,h.source);
      if(h.source.aiFlow)return {id:h.root_id,stage:h.stage,duplicate:true};
      if(h.version!==body.version)throw new ConflictException('原单版本已变化');
      const [batch]=await m.query("SELECT id FROM abnormal_expense_test_batches WHERE tenant_id=$1 AND created_by=$2 AND status='OPEN' FOR SHARE",[tenant,actor.userId]);
      if(!batch)throw new ForbiddenException('测试批次未开放');
      let stage='申请阶段';
      const block=routeProblem(h.source,h.preview);
      if(!h.root_id){
        if(!block||flow.closed)throw new ConflictException('请先分发部门表');
        flow.missing=block+'。'+flow.review.need;
      }else{
        const [root]=await m.query('SELECT * FROM classified_expenses WHERE tenant_id=$1 AND id=$2 AND test_batch_id=$3 AND initiator_id=$4 FOR UPDATE',[tenant,h.root_id,batch.id,actor.userId]);
        if(!root||!root.application.historySample||!root.application.silentRun||root.application.historyNo!==h.source_no||
          root.application.aiFlow||root.status!=='ACTIVE'||root.revision!==1||root.version!==1||block||
          root.loss!==h.source.application.price)throw new ConflictException('非本批原始静默单');
        const tasks:Row[]=await m.query('SELECT * FROM classified_tasks WHERE tenant_id=$1 AND root_id=$2 FOR UPDATE',[tenant,root.id]);
        const t=tasks[0];
        if(tasks.length!==1||!t||t.kind!=='DEPARTMENT'||t.status!=='PENDING'||t.version!==1||t.amount!==root.loss||
          t.payload.category!==h.preview.categories[0]?.name)throw new ConflictException('已处理或多分类，不覆盖');
        const division=historicalDivision(root.application.receiving);
        if(division){
          const unit=(await configured(m,tenant,'RECEIVING_DIVISION_'+division))?.department_id;
          if(!unit||root.application.receivingId&&unit!==root.application.receivingId)throw new ConflictException('接单配置已变化');
          root.application.receivingId=unit;
          flow.division='事业'+'一二三四'[division-1]+'部';
        }
        stage=flow.closed?'已完成':flow.clear?'个人判定':'部门判定';
        const update=[tenant,t.id,flow.clear?'DONE':'AI_EVIDENCE',JSON.stringify({aiAssessment:flow.department,aiReview:flow.review}),actor.userId];
        await m.query(`UPDATE classified_tasks SET status=$3,payload=payload||$4::jsonb,updated_at=now(),updated_by=$5,version=version+1 WHERE tenant_id=$1 AND id=$2`,update);
        if(flow.clear){
          const person=await this.issue(m,actor,root,{kind:'PERSONAL',parentId:t.id,number:root.document_no+'-P01',amount:root.loss,
            status:flow.closed?'DONE':'AI_EVIDENCE',payload:{aiOnly:true,aiAssessment:flow.personal,aiReview:flow.verify,posts:[],personalAmount:flow.closed?'0.00':null}});
          await this.issue(m,actor,root,{kind:'REVIEW',parentId:person.id,number:root.document_no+'-R01',amount:root.loss,
            status:'DONE',payload:{aiOnly:true,aiAssessment:flow.decision,conclusion:flow.conclusion}});
        }
        root.application.aiFlow=flow;
        await m.query(`UPDATE classified_expenses SET application=$3::jsonb,version=version+1,updated_by=$4,updated_at=now(),
         status=CASE WHEN $5 THEN 'ARCHIVED' ELSE 'ACTIVE' END,archived_at=CASE WHEN $5 THEN now() ELSE NULL END
         WHERE tenant_id=$1 AND id=$2`,[tenant,root.id,JSON.stringify(root.application),actor.userId,flow.closed]);
      }
      await m.query(`UPDATE expense_history_run SET stage=$3,version=version+1,updated_at=now(),source=source||$4::jsonb WHERE tenant_id=$1 AND id=$2`,
        [tenant,h.id,stage,JSON.stringify({aiFlow:flow})]);
      await this.basics.auditIn(m,actor,resource,h.root_id??h.id,'history.ai.assessment',null,
        {source:h.source_no,stage,model:'deepseek-flash',closed:flow.closed,signatures:0});
      return {id:h.root_id,stage};
    });
  }

  async dispatchHistory(id:string,version:number,actor:Actor){
    logisticsAssert(actor,'create');
    return this.basics.transaction(actor,async m=>{
      const args=await scopeHistory(m,actor),tenant=actor.tenantId;
      const [h]=await m.query(`SELECT * FROM expense_history_run WHERE tenant_id=$1 AND owner_id=$2 AND batch=$3 AND id=$4 FOR UPDATE`,[...args,expenseUuid(id)]);
      if(!h||!h.preview||h.preview.model!=='deepseek-flash')throw new ConflictException('请先完成真实 AI 建议');
      if(h.root_id)return {id:h.root_id};
      if(h.version!==version||h.stage!=='申请阶段')throw new ConflictException('申请已更新');
      const block=routeProblem(h.source,h.preview);
      if(block)return {block};
      const [batch]=await m.query("SELECT id FROM abnormal_expense_test_batches WHERE tenant_id=$1 AND created_by=$2 AND status='OPEN' FOR SHARE",[tenant,actor.userId]);
      if(!batch)throw new ForbiddenException('请使用本人的开放测试批次');
      const f=h.source.application,loss=f.price,parts=h.preview.categories;
      const amounts=checked(()=>splitMoney(loss,parts.map((c:Row)=>({id:c.name,ratio:c.ratio})),2,true));
      const categories:Row[]=[];
      for(const part of parts){
        const found=await m.query("SELECT id,version,sub_category FROM abnormal_expense_categories WHERE tenant_id=$1 AND is_enabled AND deleted_at IS NULL AND major_category_code='EXTRA_LOGISTICS' AND sub_category=$2 FOR SHARE",[tenant,part.name]);
        if(found.length!==1||!Object.hasOwn(expenseCenters,part.name)||amounts[part.name]!==part.amount)throw new ConflictException('分类或金额需要重新核验');
        categories.push({...found[0],ratio:part.ratio,amount:part.amount});
      }
      const division=historicalDivision(f.receiving);
      const receivingId=division?(await configured(m,tenant,'RECEIVING_DIVISION_'+division))?.department_id:null;
      const research=isDesignReview(h.preview,f.fact);
      if(!research&&categories.some(c=>c.sub_category==='品质原因')&&!receivingId)throw new ConflictException('接单事业部未配置');
      const application={historySample:true,historyNo:f.no,silentRun:true,aiPreview:h.preview,
        initiator:f.initiator,initiatedOn:f.day,department:f.dept,receiving:f.receiving,receivingId,
        customer_code:f.client,order_number:f.order,item_codes:f.item?[f.item]:[],quantity:f.count,reason:f.fact,
        shop_name:f.shop,documentNo:f.delivery,shipping_on:expenseDay(f.shipped,f.day),product_files:[],evidence_files:[],categories,
        loss,severity:expenseLevel(loss),historyChecks:h.source.checks};
      const date=day();
      const [counter]=await m.query(`INSERT INTO extra_logistics_daily_counters(tenant_id,business_date,last_number) VALUES($1,$2,1)
        ON CONFLICT(tenant_id,business_date) DO UPDATE SET last_number=extra_logistics_daily_counters.last_number+1 WHERE extra_logistics_daily_counters.last_number<999 RETURNING last_number`,[tenant,date]);
      if(!counter)throw new ConflictException('当天流水号已用完');
      const number='YCWL'+date.replaceAll('-','')+String(counter.last_number).padStart(3,'0');
      const [root]=await m.query(`INSERT INTO classified_expenses(tenant_id,initiator_id,loss,document_no,application,created_by,updated_by,test_batch_id)
        VALUES($1,$2::uuid,$3,$4,$5::jsonb,$2::uuid,$2::text,$6::uuid) RETURNING *`,[tenant,actor.userId,loss,number,JSON.stringify(application),batch.id]);
      for(const [i,c] of categories.entries()){
        const rd=research&&c.sub_category==='品质原因';
        const role=rd?'RD_CENTER':expenseCenters[c.sub_category]!;
        const route=role==='QUALITY_CENTER'?await qualityDestination(m,tenant,receivingId):null;
        const unitId=rd?await researchDestination(m,tenant):route?route.unitId:(await configured(m,tenant,role))?.department_id;
        const approver=unitId?await resolveFunctionalLeader(m,tenant,unitId):null;
        await this.issue(m,actor,root,{kind:'DEPARTMENT',number:expenseChildNumber(number,i+1),unitId,assignee:approver?.id,
          categoryId:c.id,amount:c.amount,ratio:c.ratio,payload:{category:c.sub_category,role,approver,functional:true,...(rd?{research:true}:{}),
          ...(route?{qualityRoute:{...route,requiresDirector:qualityReviewRequired(c.amount)}}:{})}});
      }
      await m.query("UPDATE expense_history_run SET root_id=$1,stage='部门判定',updated_at=now(),version=version+1 WHERE id=$2 AND tenant_id=$3",[root.id,h.id,tenant]);
      await this.basics.auditIn(m,actor,resource,root.id,'history.dispatched',null,{source:h.source_no,number,model:h.preview.model,count:categories.length});
      return {id:root.id,number};
    });
  }

  async lifecycle(id:string,body:Row,key:unknown,actor:Actor){
    if(!expenseAdmin(actor))throw new ForbiddenException('仅获授权异常费用管理员可处理撤销、作废和改判');
    only(body,['expectedVersion','reason','action']);
    const reason=expenseText(body.reason,'处理原因',4000,true);
    if(!Number.isInteger(body.expectedVersion)||!['WITHDRAW','VOID','REJUDGE'].includes(body.action))throw new BadRequestException('无效动作或版本');
    return this.basics.transaction(actor,m=>this.basics.receiptIn(m,actor,key,{action:'v62.lifecycle',id,body},async()=>{
      const args=[actor.tenantId,expenseUuid(id)];
      const [root]=await m.query('SELECT * FROM classified_expenses WHERE tenant_id=$1 AND id=$2 FOR UPDATE',args);
      if(root?.test_batch_id&&actor.abnormalExpenseTestMode!==true)throw new ForbiddenException('测试单仅限测试操作员管理');
      if(!root||root.version!==body.expectedVersion||!['ACTIVE','ARCHIVED','RETURNED'].includes(root.status))throw new ConflictException('状态或版本已变化');
      if(station(root)||root.test_batch_id&&root.application.aiFlow)throw new ConflictException('验收记录独立保留');
      const tasks:Row[]=await m.query(`SELECT t.*,CASE WHEN e.test_batch_id IS NOT NULL THEN COALESCE(t.test_deadline,t.deadline) ELSE t.deadline END AS deadline
        FROM classified_tasks t JOIN classified_expenses e ON e.tenant_id=t.tenant_id AND e.id=t.root_id
        WHERE t.tenant_id=$1 AND t.root_id=$2 AND t.revision=$3 ORDER BY t.number FOR UPDATE OF t`,[...args,root.revision]);
      if(body.action==='REJUDGE'&&root.status!=='ARCHIVED'&&!tasks.some(t=>t.status==='CORRECTION_REQUIRED'))
        throw new ConflictException('仅归档或原部门确认需要更正时可退回');
      const lifecycleNow=await this.testNow(m,root);
      if(root.status==='ACTIVE'&&tasks.some(t=>(t.kind==='APPEAL'&&!['REJECTED','RESOLVED'].includes(t.status))||t.kind==='FINAL'&&t.assignee_id&&(!t.deadline||t.deadline>=lifecycleNow)))
        throw new ConflictException('须先保护未结束的申诉和复核权利');
      const status=body.action==='REJUDGE'?'RETURNED':body.action==='VOID'?'VOID':'WITHDRAWN';
      const lifecycle={reason,by:actor.userId,at:new Date(),action:body.action};
      await m.query(`UPDATE abnormal_responsibility_documents SET status=$3,updated_at=now(),updated_by=$4,version=version+1
        WHERE tenant_id=$1 AND id=$2`,[...args,status==='RETURNED'?'PENDING_REVIEW':status,actor.userId]);
      await m.query(`UPDATE classified_expenses SET status=$3,lifecycle=$4::jsonb,updated_by=$5,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2`,
        [...args,status,JSON.stringify(lifecycle),actor.userId]);
      await m.query("UPDATE classified_ai_runs SET status='STALE',updated_at=now() WHERE tenant_id=$1 AND status='RUNNING' AND personal_id IN(SELECT id FROM classified_tasks WHERE tenant_id=$1 AND root_id=$2)",args);
      const anchor=tasks[0]!;
      for(const recipient of new Set([root.initiator_id,...tasks.map(t=>t.assignee_id).filter(Boolean)]))
        await this.notify(m,actor,root,{...anchor,version:anchor.version},'RETRACTED',recipient);
      await this.basics.auditIn(m,actor,resource,root.id,'classified.'+body.action.toLowerCase(),root,{status,lifecycle});
      return {id,status,version:root.version+1};
    }));
  }
  async change(m:Manager,actor:Actor,task:Row,status:string,data:Row,recipient=task.assignee_id,assignmentUnit?:string){
    const [root]=actor.abnormalExpenseTestMode?await m.query("SELECT test_batch_id FROM classified_expenses WHERE tenant_id=$1 AND id=$2::uuid",[actor.tenantId,task.root_id]):[];
    const recordedData=root?.test_batch_id?{...data,testExecution:{actualActorId:actor.userId,representedRole:task.payload?.role??task.kind,testBatchId:root.test_batch_id}}:data;
    const [updated]=await m.query(`WITH changed AS (UPDATE classified_tasks SET status=$3,payload=payload||$4::jsonb,assignee_id=$5,unit_id=COALESCE($8::uuid,unit_id),
      version=version+1,updated_at=now(),updated_by=$6 WHERE tenant_id=$1 AND id=$2 AND version=$7 RETURNING *) SELECT * FROM changed`,
      [actor.tenantId,task.id,status,JSON.stringify(recordedData),recipient,actor.userId,task.version,assignmentUnit??null]);
    if(!updated)throw new ConflictException('任务已更新，请刷新');
    await this.basics.auditIn(m,actor,resource,task.id,'classified.'+task.kind.toLowerCase(),task,updated);
    return updated as Row;
  }
  private async finishDepartment(m:Manager,actor:Actor,root:Row,task:Row,fields:Row){
    if(task.payload.qualityRoute?.requiresDirector){
      const director=await qualityDirector(m,actor.tenantId);
      const qualityReview={pending:true,submittedBy:actor.userId,submittedAt:new Date(),
        sourceUnit:task.unit_id,operator:task.assignee_id,firstApprover:task.payload.approver};
      if(sameApprover(task.assignee_id,actor.userId,director?.id)){
        return this.combineQuality(m,actor,root,task,fields,qualityReview,director!);
      }
      const next=await this.change(m,actor,task,director?'PENDING':'CONFIG',
        {...fields,qualityReview,approver:director},director?.id??null);
      await this.notify(m,actor,root,next);
      return;
    }
    await this.change(m,actor,task,'DONE',fields);
    await this.personal(m,actor,root);
  }

  private async combineQuality(m:Manager,actor:Actor,root:Row,task:Row,fields:Row,first:Row,director:Row){
    const qualityReview={...first,pending:false,approved:true,merged:true,by:first.submittedBy,at:first.submittedAt};
    await this.change(m,actor,task,'DONE',{...fields,qualityReview,approver:director},first.submittedBy);
    await this.personal(m,actor,root);
  }

  async personal(m:Manager,actor:Actor,root:Row){
    const args=[actor.tenantId,root.id,root.revision];
    const [missing]=await m.query("SELECT 1 FROM classified_tasks WHERE tenant_id=$1 AND root_id=$2 AND revision=$3 AND kind='DEPARTMENT' AND status<>'DONE'",args);
    const guided=root.application?.evidenceVersion===evidenceVersion;
    if(missing&&!guided)return;
    const shares:Row[]=await m.query(`SELECT s.*,t.number FROM classified_shares s JOIN classified_tasks t ON t.tenant_id=s.tenant_id AND t.id=s.department_id
      WHERE s.tenant_id=$1 AND s.root_id=$2 AND t.revision=$3 AND t.status='DONE' AND s.personal_id IS NULL ORDER BY t.number,s.role`,args);
    const groups=new Map<string,Row[]>();
    for(const s of shares){
      if(!s.unit_id)throw new ConflictException('尚有未匹配的实际部门');
      groups.set(s.unit_id,[...(groups.get(s.unit_id)??[]),s]);
    }
    const units=await this.app.organizationIn(m),serial=new Map<string,number>();
    for(const [id,rows] of groups){
      const first=rows[0]!,n=(serial.get(first.number)??0)+1;
      serial.set(first.number,n);
      // A later category can add cost to an existing department. Invalidate its earlier
      // confirmation under the root lock, keeping the original facts in the audit trail.
      const [prior]=guided?await m.query("SELECT * FROM classified_tasks WHERE tenant_id=$1 AND root_id=$2 AND revision=$3 AND kind='PERSONAL' AND unit_id=$4 FOR UPDATE",[...args,id]):[];
      if(prior){
        if(!['PENDING','CONFIG','AI_PENDING'].includes(prior.status))throw new ConflictException('岗位判定已开始，须复核新增来源');
        const amount=sumMoney([prior.amount,...rows.map(s=>s.amount)]);
        const [next]=await m.query(`UPDATE classified_tasks SET amount=$4,status=CASE WHEN assignee_id IS NULL THEN 'CONFIG' ELSE 'PENDING' END,
          payload=(payload-'posts'-'members'-'departmentFact'-'duties'-'materials'-'automaticFact')||'{"sourcesChanged":true}'::jsonb,
          version=version+1,updated_at=now(),updated_by=$5 WHERE tenant_id=$1 AND id=$2 AND version=$3 RETURNING *`,
          [actor.tenantId,prior.id,prior.version,amount,actor.userId]);
        if(!next)throw new ConflictException('任务已更新，请刷新');
        await m.query('UPDATE classified_shares SET personal_id=$1 WHERE tenant_id=$2 AND id=ANY($3::uuid[])',[prior.id,actor.tenantId,rows.map(s=>s.id)]);
        await this.basics.auditIn(m,actor,resource,prior.id,'classified.sourcesChanged',prior,next);
        await this.notify(m,actor,root,next);
        continue;
      }
      const unit=units.find(u=>u.id===id)!;
      let primary=unit;
      while(primary.level>2&&primary.parent_id){
        const parent=units.find(u=>u.id===primary.parent_id);
        if(!parent||parent.level>=primary.level)throw new ConflictException('部门层级需核实');
        primary=parent;
      }
      const approver=await resolveDepartmentApprover(m,actor.tenantId,id);
      const task=await this.issue(m,actor,root,{kind:'PERSONAL',unitId:id,amount:sumMoney(rows.map(s=>s.amount)),
        number:checked(()=>expenseChildNumber(first.number,n)),parentId:first.department_id,assignee:approver?.id,
        payload:{unit:unit.pathLabel,primaryId:primary.id,primary:primary.pathLabel,approver}});
      await m.query('UPDATE classified_shares SET personal_id=$1 WHERE tenant_id=$2 AND id=ANY($3::uuid[])',[task.id,actor.tenantId,rows.map(s=>s.id)]);
    }
  }
  private async acceptance(m:Manager,actor:Actor,root:Row,task:Row,action:string,data:Row){
    if(!station(root)||!actor.isSystemAdmin||!actor.abnormalExpenseTestMode||!actor.userId||actor.userId!==root.initiator_id)
      throw new ForbiddenException('仅站内验收发起人可操作');
    const args=[actor.tenantId,root.id,root.revision,task.id,actor.userId];
    if(action==='TEST_REPORT'){
      if(root.application.silentRun)throw new ForbiddenException('本次静默验收禁止推送');
      only(data,['autofill','required','citation']);
      if(root.status!=='ARCHIVED'||task.kind!=='REVIEW'||task.status!=='DONE'||
        ![data.autofill,data.required,data.citation].every(v=>typeof v==='boolean'))throw new ConflictException('请先完成归档和核验');
      const [prior]=await m.query("SELECT 1 FROM notification_outbox WHERE tenant_id=$1 AND payload->>'expenseId'=$2::text AND payload->>'kind'='COMPLETED' LIMIT 1",args.slice(0,2));
      if(prior)throw new ConflictException('已登记验收结果通知');
      const rows:Row[]=await m.query("SELECT payload->'analysis' AS result FROM classified_tasks WHERE tenant_id=$1 AND root_id=$2 AND revision=$3 AND kind='PERSONAL'",args.slice(0,3));
      const pair=rows.length>0&&rows.every(r=>r.result?.assessment?.first&&r.result.assessment.second);
      const result=(pass:boolean)=>pass?'通过':'待核查';
      const summary='测试单 '+root.document_no+' 已完成整单审批及测试归档。已有信息自动带出'+result(data.autofill)+
        '，动态必填校验'+result(data.required)+'，DeepSeek Flash 初判与独立二次判定'+result(pair)+
        '，两轮判定理由引用补充材料'+result(pair&&data.citation)+'。本次仅发送此汇总，无须办理。';
      await this.notify(m,actor,root,task,'COMPLETED',actor.userId,undefined,summary);
      await this.basics.auditIn(m,actor,resource,root.id,'classified.test_report',null,{...data,pair});
    }else{
      only(data,[]);
      if(root.status!=='ACTIVE'||task.kind!=='FINAL'||!task.assignee_id||task.status!=='PROPOSED')
        throw new ConflictException('仅具名拟判定可站内签收');
      if(action==='TEST_ACK'){
        if(task.test_delivered_at)throw new ConflictException('已签收');
        await m.query(`UPDATE classified_tasks SET test_delivered_at=$6::timestamptz,test_deadline=$6::timestamptz+interval '120 hours',
          updated_by=$5::text,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND root_id=$2 AND revision=$3 AND id=$4`,[...args,root.application.acceptanceAt]);
        await this.basics.auditIn(m,actor,resource,task.id,'classified.test_station_receipt',null,
          {channel:'IN_APP',actualActorId:actor.userId,representedRecipient:task.assignee_id,at:root.application.acceptanceAt});
      }else{
        if(action!=='TEST_ELAPSE'||!task.test_deadline)throw new ConflictException('请先逐项签收');
        const at=new Date(new Date(task.test_deadline).getTime()+1000).toISOString();
        if(at<=root.application.acceptanceAt)throw new ConflictException('已经推进');
        await m.query(`UPDATE classified_expenses SET application=jsonb_set(application,'{acceptanceAt}',to_jsonb($4::text)),
          updated_by=$5::text,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2 AND revision=$3`,[...args.slice(0,3),at,actor.userId]);
        if(await this.advance(m,actor,root.id)!==1)throw new ConflictException('仍有未签收或未办结任务');
        await this.basics.auditIn(m,actor,resource,root.id,'classified.test_station_clock',root.application.acceptanceAt,at);
      }
    }
    return {id:root.id};
  }
  async act(id:string,body:Row,key:unknown,actor:Actor){
    only(body,['action','taskId','expectedVersion','data']);
    const data=body.data;
    return this.basics.transaction(actor,m=>this.basics.receiptIn(m,actor,key,{id,body,action:'v62.act'},async()=>{
      const tenant=actor.tenantId;
      const [root]=await m.query("SELECT * FROM classified_expenses WHERE tenant_id=$1 AND id=$2 AND status=$3 FOR UPDATE",[tenant,expenseUuid(id),body.action==='TEST_REPORT'?'ARCHIVED':'ACTIVE']);
      if(!root)throw new ConflictException('申请单不存在或已结束');
      if(root.test_batch_id&&root.application.aiFlow)throw new ConflictException('AI 测试记录只读');
      const [task]=await m.query('SELECT t.*, '+appealAlreadyFiled+' AS appeal_used FROM classified_tasks t WHERE t.tenant_id=$1 AND t.root_id=$2 AND t.id=$3 AND t.revision=$4 FOR UPDATE',[tenant,id,expenseUuid(body.taskId),root.revision]);
      if(!task||task.version!==body.expectedVersion)throw new ConflictException('任务版本已变化，请刷新');
      const activeTestBatch=root.test_batch_id&&actor.abnormalExpenseTestMode
        ?(await m.query("SELECT id FROM abnormal_expense_test_batches WHERE tenant_id=$1 AND id=$2::uuid AND status='OPEN' FOR SHARE",[tenant,root.test_batch_id]))[0]
        :null;
      const testAct=Boolean(activeTestBatch);
      if(root.test_batch_id&&actor.abnormalExpenseTestMode&&!testAct)throw new ConflictException('该测试批次已关闭，不能继续操作');
      if(root.test_batch_id&&!testAct)throw new ForbiddenException('仅开放批次的测试操作员可操作');
      // CONFIG has no assignee. Only an administrator may resolve it, never sign on its behalf.
      const resolveMissing=!root.test_batch_id&&task.status==='CONFIG'&&task.assignee_id==null
        &&body.action==='ASSIGN'&&expenseAdmin(actor)&&!!actor.userId;
      if(task.assignee_id!==actor.userId&&!testAct&&!resolveMissing)throw new ForbiddenException('仅当前任务接收人可操作');
      taskAccess(actor);taskAccess(actor,true);
      if(['TEST_ACK','TEST_ELAPSE','TEST_REPORT'].includes(body.action)){
        if(!testAct)throw new ForbiddenException('需要开放的测试批次');
        return this.acceptance(m,actor,root,task,body.action,data);
      }
      if(testAct&&task.kind==='FINAL'){task.delivered_at=task.test_delivered_at;task.deadline=task.test_deadline;}
      if(task.status==='CONFIG'&&body.action==='ASSIGN'&&testAct){
        if(task.payload.functional||task.payload.qualityRoute)throw new ConflictException('请先核定职能审批岗位');
        only(data,[]);
        const next=await this.change(m,actor,task,'PENDING',{testAssignment:{actualActorId:actor.userId,representedRole:task.payload.role??task.kind}},actor.userId);
        await this.notify(m,actor,root,next);
        return {id};
      }
      if(resolveMissing){
        only(data,['recipientId','unitId','roleVersion','departmentVersion']);
        const {approver,preview}=await assignmentTarget(m,tenant,task,true);
        if(!preview.recipientId)throw new ConflictException('尚无有效审批人，请先完成配置后刷新');
        if(data.recipientId!==preview.recipientId||data.unitId!==preview.unitId||
          data.roleVersion!==preview.roleVersion||data.departmentVersion!==preview.departmentVersion)
          throw new ConflictException('审批人或配置已更新，请刷新后重新确认');
        const review=task.payload.qualityReview;
        const route=task.payload.qualityRoute;
        const destination=route&&!review?.pending?await qualityDestination(m,tenant,route.receivingId):null;
        if(task.kind==='DEPARTMENT'&&route?.requiresDirector&&review?.pending&&review.submittedAt&&
          sameApprover(review.operator,review.submittedBy,preview.recipientId)){
          await this.combineQuality(m,actor,root,task,{assignment:preview},review,approver!);
          return {id};
        }
        const original=task.payload.LIU_LIQIU;
        if(task.kind==='REVIEW'&&task.payload.role==='GENERAL_MANAGER'&&requiresGeneralManager(root.loss)&&
           sameApprover(original?.owner,original?.actor,preview.recipientId)){
          const tasks=await this.tasksForRoot(m,root);
          const totals=reconcile(root.loss,tasks,await this.testNow(m,root));
          if(!original.at||!original.opinion||!original.limitsChecked||!original.vacantChecked||
             Object.entries(totals).some(([key,value])=>value!==original[key]))throw new ConflictException('首审已失效，请重新核验');
          await this.completeReview(m,actor,root,task,tasks,{assignment:preview,mergedApproval:this.managerMerge(original,preview.recipientId)},preview.recipientId);
          return {id};
        }
        const patch=destination?{qualityRoute:{...route,...destination}}:{};
        const next=await this.change(m,actor,task,'PENDING',{approver,assignment:preview,...patch},preview.recipientId,
          task.kind==='DEPARTMENT'&&!review?.pending?preview.unitId:undefined);
        await this.notify(m,actor,root,next);
        return {id};
      }
      if(body.action==='APPEAL'){
        only(data,['reason','files']);
        const testNow=station(root)?new Date(root.application.acceptanceAt):testAct&&root.test_batch_id?(await m.query('SELECT test_clock_at FROM abnormal_expense_test_batches WHERE tenant_id=$1 AND id=$2::uuid AND status=\'OPEN\'', [tenant,root.test_batch_id]))[0]?.test_clock_at:null;
        const [{now}]=testNow? [{now:testNow}] : await m.query('SELECT clock_timestamp() AS now');
        const appellant=testAct?task.assignee_id:actor.userId;
        if(!canAppeal(task,appellant!,now))throw new ConflictException('结果未送达、已申诉或超过申诉期');
        const reason=expenseText(data.reason,'申诉理由',4000,true),files=await this.files(m,data.files??[],'EVIDENCE',actor,id);
        const reviewer=await configured(m,tenant,'LIU_LIQIU');
        await this.issue(m,actor,root,{kind:'APPEAL',number:'AP'+task.number,parentId:task.id,amount:task.amount,assignee:reviewer?.id,
          payload:{role:'LIU_LIQIU',reason,files,appellant,originalRevision:task.decision_version,originalNumber:task.number,
            appellantName:actor.displayName,
            ...(testAct?{testExecution:{actualActorId:actor.userId,representedRole:'APPELLANT'}}:{})}});
        await this.change(m,actor,task,'APPEALING',{});
        return {id};
      }
      if(task.kind==='DEPARTMENT'&&task.status==='VERIFY_SOURCE'&&body.action==='VERIFY_SOURCE'){
        only(data,['opinion','confirmed']);
        const opinion=expenseText(data.opinion,'复核意见',4000,true);
        if(typeof data.confirmed!=='boolean')throw new BadRequestException('请确认原部门判定是否有效');
        await this.change(m,actor,task,data.confirmed?'DONE':'CORRECTION_REQUIRED',{sourceReview:{by:actor.userId,at:new Date(),opinion}});
        await this.finishSourceReview(m,actor,root,task.id,data.confirmed);
        return {id};
      }
      const structured=root.application?.materials?.version===1;
      const guided=structured&&root.application.evidenceVersion===evidenceVersion;
      const materialKeys=structured?['materials']:[];
      if(guided&&task.kind==='PERSONAL'&&task.status==='PENDING'&&task.payload.proposal){
        if(body.action!=='CONFIRM_AI'||typeof data.approve!=='boolean')throw new ConflictException('请审核当前 AI 建议');
        only(data,['approve','opinion']);
        const opinion=expenseText(data.opinion,'核查意见',2000,!data.approve);
        const p=task.payload,proposalReview={by:actor.userId,at:new Date(),opinion,approved:data.approve,runId:p.runId};
        if(!data.approve){
          await this.change(m,actor,task,'PENDING',{proposalReview,proposal:null,analysis:null,company:null,supplement:null});
          return {id};
        }
        const [run]=await m.query(`SELECT output FROM classified_ai_runs WHERE tenant_id=$1 AND id=$2 AND personal_id=$3 AND revision=$4 AND status='DONE' FOR SHARE`,[tenant,p.runId,task.id,root.revision]);
        const output=run?.output;
        if(!output?.nature||output.assessment?.first!==output.nature||output.assessment.second!==output.nature||output.assessment.differences.length)
          throw new ConflictException('缺少一致的两轮判定，请退回重新核实');
        const ids=p.posts.flatMap((r:Row)=>r.users);
        const members=await m.query('SELECT id FROM users WHERE tenant_id=$1 AND enabled AND id=ANY($2::uuid[]) FOR SHARE',[tenant,ids]);
        if(members.length!==ids.length)throw new ConflictException('岗位人员已变化，请退回核岗');
        const result=allocatePersonnel(task.number,task.amount,p.posts,output.nature,output.posts);
        if(result.company!==p.proposal.company||result.finals.length!==p.proposal.finals.length||
          result.finals.some((f,i)=>Object.entries(f).some(([k,v])=>p.proposal.finals[i]?.[k]!==v))||
          sumMoney([result.company,...result.finals.map(f=>f.amount)])!==task.amount)throw new ConflictException('金额或人员不匹配，须重新核实');
        await this.change(m,actor,task,'DONE',{proposalReview,proposal:null,finalCount:result.finals.length});
        for(const final of result.finals)await this.issue(m,actor,root,{kind:'FINAL',number:final.number,parentId:task.id,unitId:task.unit_id,
          amount:final.amount,assignee:final.userId,status:'PROPOSED',payload:{...final,unit:p.unit,nature:output.nature,basis:output.basis,
          personalRatio:result.personalRatio,companyRatio:100-result.personalRatio,runId:p.runId}});
        return {id};
      }
      if(guided&&task.kind==='PERSONAL'&&task.status==='MANUAL'&&body.action==='RECHECK'&&!task.payload.humanDecision){
        only(data,[]);
        await this.change(m,actor,task,'PENDING',{analysis:null,company:null,supplement:null});
        return {id};
      }
      if(task.kind==='PERSONAL'&&task.status==='MANUAL'&&body.action==='REASSESS'){
        only(data,['opinion','confirmed','sopFiles',...materialKeys]);
        if(task.payload.humanDecision||data.confirmed!==true)throw new ConflictException('当前判定不可重新交给 AI');
        const issues:string[]=guided?task.payload.analysis?.questions??[]:[];
        const multi=issues.length>1;
        let opinion:string;
        if(multi){
          if(!Array.isArray(data.opinion)||data.opinion.length!==issues.length)throw new BadRequestException('请逐项核实待办问题');
          const lines=issues.map((q,i)=>{
            const text=expenseText(data.opinion[i],'核查依据',800,true)!;
            if(text.length<4||/^已补齐$|^情况属实$/.test(text))throw new BadRequestException('请提供第 '+(i+1)+' 项核查事实或凭证');
            return (i+1)+'、'+q+' '+text;
          });
          opinion=expenseText(lines.join('\n'),'补充依据',4000,true)!;
        }else opinion=expenseText(data.opinion,'补充依据',4000,true)!;
        const files=await this.files(m,data.sopFiles??[],'SOP',actor,id);
        const materials=structured?checked(()=>validateMaterials({stage:'more',hasFile:files.length>0},data.materials)):undefined;
        const retained=structured?[...new Map([...(task.payload.sopFiles??[]),...files].map(f=>[f.id,f])).values()]:files;
        if(retained.length>50)throw new BadRequestException('补充附件不能超过 50 个');
        await this.change(m,actor,task,'AI_PENDING',{supplement:{opinion,by:actor.userId,at:new Date(),materials},sopFiles:retained});
        return {id};
      }
      if(task.status==='FAILED'&&task.kind==='PERSONAL'&&!task.payload.humanDecision&&body.action==='RETRY'){
        only(data,[]);
        await this.change(m,actor,task,'AI_PENDING',{});
        return {id};
      }
      if(task.status!=='PENDING'&&!(task.status==='MAPPING'&&body.action==='MAP'))throw new ConflictException('当前阶段不可修改');
      if(task.kind==='DEPARTMENT'&&task.payload.qualityReview?.pending){
        const review=task.payload.qualityReview;
        if(body.action!=='QUALITY_REVIEW'||task.status!=='PENDING'||actor.userId!==task.assignee_id||
           actor.userId===review.submittedBy||actor.userId===review.operator)
          throw new ForbiddenException('须由受派质量中心总监独立审批');
        only(data,['opinion','approve']);
        if(typeof data.approve!=='boolean')throw new BadRequestException('请选择审批结论');
        const opinion=expenseText(data.opinion,'质量中心总监意见',4000,true);
        const decision={...review,pending:false,approved:data.approve,by:actor.userId,at:new Date(),opinion};
        if(data.approve){
          await this.change(m,actor,task,'DONE',{qualityReview:decision});
          await this.personal(m,actor,root);
        }else{
          const history=[...(task.payload.qualityHistory??[]),{...decision,shares:task.payload.submittedShares,rule:task.payload.rule}];
          await m.query('DELETE FROM classified_shares WHERE tenant_id=$1 AND department_id=$2 AND personal_id IS NULL',[tenant,task.id]);
          const source=await qualityDestination(m,tenant,task.payload.qualityRoute.receivingId);
          const owner=source.unitId===review.sourceUnit?await resolveFunctionalLeader(m,tenant,source.unitId):null;
          const next=await this.change(m,actor,task,owner?'PENDING':'CONFIG',
            {qualityReview:null,qualityHistory:history,approver:owner,rule:null,submittedShares:[],mapping:null},owner?.id??null);
          await this.notify(m,actor,root,next);
        }
      }else if(task.kind==='DEPARTMENT'&&body.action==='DEPARTMENT'){
        if(root.application.historyNo&&!root.application.aiPreview)
          throw new ConflictException('请先运行 AI 预判，待核时可补充事实并审核');
        const historyReview=root.test_batch_id&&root.application.historySample;
        only(data,[...(guided?['compact']:[]),'ruleId','sopStatus','sop','sopFiles','supplier','shares',...materialKeys,...(historyReview?['reviewBasis','discoveredOn','occurrenceId']:[])]);
        if(historyReview){
          const basis=expenseText(data.reviewBasis,'审核事实与依据',2000,true);
          const discoveredOn=expenseDate(data.discoveredOn),occurrenceId=expenseUuid(data.occurrenceId);
          await this.validUnit(m,occurrenceId);
          if(!expenseDay(discoveredOn,day()))throw new BadRequestException('发现日期不能是占位日期或未来日期');
          task.payload.historyReview={basis,discoveredOn,occurrenceId,by:actor.userId,at:new Date().toISOString()};
        }
        const [rule]=await m.query('SELECT id,rule_code,accident_type,conditions,policy_version,policy_clause,version,split_mode,shares FROM abnormal_department_responsibility_rules WHERE tenant_id=$1 AND id=$2 AND is_enabled AND deleted_at IS NULL FOR SHARE',[tenant,expenseUuid(data.ruleId)]);
        if(!rule)throw new ConflictException('未找到有效规则，请申请人工裁定');
        if(data.sopStatus&&!sopChoices.includes(data.sopStatus))throw new BadRequestException('SOP选项无效');
        const sop=expenseText(data.sop,'制度说明'),supplier=expenseText(data.supplier,'供应商',200),sopFiles=await this.files(m,data.sopFiles??[],'SOP',actor,id);
        if(sopChoices.slice(0,2).includes(data.sopStatus)&&!sop&&!sopFiles.length)throw new BadRequestException('请填写制度说明或上传制度附件');
        const materials=structured?checked(()=>validateMaterials({stage:'department',guided,compact:guided&&(!!root.application.intake||data.compact===true),category:task.payload.category,
          categories:root.application.categories.map((c:Row)=>c.sub_category),fee:root.application.materials.values.fee,
          singleCharge:root.application.materials.values.multi==='否',loss:root.application.loss,
          amount:task.amount,condition:rule.accident_type+' '+rule.conditions,supplier:supplier??undefined},data.materials)):undefined;
        const shares=departmentAmounts(task.amount,rule,data.shares);
        for(const s of shares){
          await this.validUnit(m,s.unitId);
          await m.query(`INSERT INTO classified_shares(tenant_id,root_id,department_id,role,unit_id,reference,ratio,amount,adjustment,created_by,updated_by)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::uuid,$10::text)`,[tenant,id,task.id,s.role,s.unitId,s.reference,s.ratio,s.amount,s.adjustment,actor.userId]);
        }
        const fields={...(historyReview?{historyReview:task.payload.historyReview}:{}),rule,sopStatus:data.sopStatus,sop,sopFiles,supplier,materials,submittedShares:shares};
        if(shares.some(s=>!s.unitId))await this.change(m,actor,task,'MAPPING',fields);
        else await this.finishDepartment(m,actor,root,task,fields);
      }else if(task.kind==='DEPARTMENT'&&task.status==='MAPPING'&&body.action==='MAP'){
        const pending:Row[]=await m.query('SELECT * FROM classified_shares WHERE tenant_id=$1 AND department_id=$2 AND unit_id IS NULL',[tenant,task.id]);
        only(data,pending.map(s=>s.role));
        for(const s of pending){
          const unit=expenseUuid(data[s.role]);await this.validUnit(m,unit);
          await m.query('UPDATE classified_shares SET unit_id=$3,updated_by=$4,version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$2',[tenant,s.id,unit,actor.userId]);
        }
        await this.finishDepartment(m,actor,root,task,{mapping:data});
      }else if(task.kind==='PERSONAL'&&body.action==='PERSONAL'){
        only(data,['people','confirmed','departmentFact',...(guided?['duties']:[]),...materialKeys]);
        const departmentFact=expenseText(data.departmentFact,'本部门职责与事实',2000);
        if(departmentFact&&departmentFact.length<4)throw new BadRequestException('请具体说明本部门职责和偏差');
        if(!guided&&!departmentFact&&(await m.query("SELECT 1 FROM classified_tasks WHERE tenant_id=$1 AND root_id=$2 AND revision=$3 AND kind='PERSONAL' AND unit_id<>$4 LIMIT 1",[tenant,id,root.revision,task.unit_id])).length)
          throw new BadRequestException('涉及多个部门，请分别填写本部门职责与实际行为');
        const rules=await m.query('SELECT * FROM abnormal_personnel_responsibility_rules WHERE tenant_id=$1 AND is_enabled AND deleted_at IS NULL FOR SHARE',[tenant]);
        const posts=positions(root.loss,rules,data.people,data.confirmed===true),ids=posts.flatMap(p=>p.users);
        const members=await m.query('SELECT id,display_name,position FROM users WHERE tenant_id=$1 AND enabled AND id=ANY($2::uuid[]) FOR SHARE',[tenant,ids]);
        if(members.length!==ids.length)throw new BadRequestException('存在已停用或非本租户人员');
        if(guided&&data.duties!==undefined){
          if(data.departmentFact!==undefined||data.materials!==undefined)throw new BadRequestException('请勿混用新旧岗位字段');
          const unit=(await this.app.organizationIn(m)).find(u=>u.enabled&&u.id===task.unit_id);
          if(!unit)throw new ConflictException('责任部门不可用');
          const report=dutyReport(data.duties,data.people,applicableDuties(await this.catalog(tenant),unit.path));
          await this.change(m,actor,task,'AI_PENDING',{posts,members,...report,sourcesChanged:false,automaticFact:false});
        }else{
        if(guided&&root.application.intake)throw new BadRequestException('请核实本部门职责与事实');
        const materials=structured?checked(()=>validateMaterials({stage:'personal',guided,asOf:root.application.discoveredOn??root.application.initiatedOn,named:ids.length>0,fact:departmentFact??undefined},data.materials)):undefined;
        await this.change(m,actor,task,'AI_PENDING',{posts,members,departmentFact:departmentFact||(guided&&materials?localDutySummary(materials):null),materials,...(guided?{sourcesChanged:false,automaticFact:!departmentFact}:{})});
        }
      }else if(task.kind==='APPEAL'&&body.action==='DECIDE'){
        await this.decideAppeal(m,actor,root,task,data);
      }else if(task.kind==='REVIEW'&&body.action==='APPROVE'){
        only(data,['opinion','checked','vacantChecked','limitsChecked']);
        const tasks=await this.tasksForRoot(m,root);
        const summary=reconcile(root.loss,tasks,await this.testNow(m,root));
        if(data.checked!==true||data.limitsChecked!==true||data.vacantChecked!==true)throw new ConflictException('须人工核验责任、个人上限及无人岗位');
        const opinion=expenseText(data.opinion,'整单审核意见',4000,true);
        const sign:Row={[task.payload.role]:{opinion,owner:task.assignee_id,actor:actor.userId,at:new Date(),...summary,limitsChecked:true,vacantChecked:true}};
        if(task.payload.role==='LIU_LIQIU'&&requiresGeneralManager(root.loss)){
          const gm=await configured(m,tenant,'GENERAL_MANAGER');
          if(sameApprover(task.assignee_id,actor.userId,gm?.id)){
            sign.mergedApproval=this.managerMerge(sign.LIU_LIQIU,gm!.id);
            await this.completeReview(m,actor,root,task,tasks,sign);
            return {id};
          }
          const next=await this.change(m,actor,task,gm?.id?'PENDING':'CONFIG',{...sign,role:'GENERAL_MANAGER'},gm?.id??null);
          await this.notify(m,actor,root,next);
        }else{
          if(requiresGeneralManager(root.loss)&&(!task.payload.LIU_LIQIU||task.payload.role!=='GENERAL_MANAGER'))throw new ConflictException('缺少整单审批');
          await this.completeReview(m,actor,root,task,tasks,sign);
        }
      }else throw new ForbiddenException('不允许该业务操作');
      return {id};
    }));
  }
  private managerMerge(first:Row,recipient:string){
    return {first:'LIU_LIQIU',additional:'GENERAL_MANAGER',actor:first.actor,at:first.at,recipient};
  }
  private async completeReview(m:Manager,actor:Actor,root:Row,task:Row,tasks:Row[],sign:Row,owner=task.assignee_id){
    const next=await this.change(m,actor,task,'DONE',sign,owner);
    await this.archive(m,actor,root,tasks,next);
    const recipients=new Set([root.initiator_id,owner,...tasks.map(t=>t.assignee_id)].filter(Boolean));
    if(root.test_batch_id)await this.notify(m,actor,root,next,'COMPLETED',root.initiator_id,recipients.size);
    else for(const recipient of recipients)await this.notify(m,actor,root,next,'COMPLETED',recipient);
  }
  private async decideAppeal(m:Manager,actor:Actor,root:Row,task:Row,data:Row){
    const first=task.payload.role==='LIU_LIQIU';
    only(data,first||!data.approve?['approve','opinion']:['approve','opinion','scope','personalVersion','allocation']);
    if(typeof data.approve!=='boolean')throw new BadRequestException('请选择审批结果');
    const opinion=expenseText(data.opinion,'审批意见',2000,true);
    const decision={opinion,by:actor.userId,at:new Date(),approve:data.approve};
    if(first&&data.approve){
      const second=await configured(m,actor.tenantId,'ZHU_YONGYUAN');
      const next=await this.change(m,actor,task,second?.id?'PENDING':'CONFIG',{firstOpinion:decision,role:'ZHU_YONGYUAN'},second?.id??null);
      await this.notify(m,actor,root,next);
      return;
    }
    const args=[actor.tenantId,task.parent_id];
    const [final]=await m.query("SELECT * FROM classified_tasks WHERE tenant_id=$1 AND id=$2 AND status='APPEALING' FOR UPDATE",args);
    if(!final)throw new ConflictException('判定版本不一致');
    if(!data.approve){
      const next=await this.change(m,actor,task,'REJECTED',{[first?'firstOpinion':'secondOpinion']:decision});
      await this.change(m,actor,final,'REJECTED',{});
      await this.notify(m,actor,root,next,'RESULT',task.payload.appellant);
      return;
    }
    if(task.payload.role!=='ZHU_YONGYUAN'||task.payload.firstOpinion?.approve!==true)throw new ForbiddenException('缺少申诉初审');
    if(!['ANALYSIS','UPSTREAM'].includes(data.scope))throw new BadRequestException('请确认人工判定影响范围');
    const [person]=await m.query("SELECT * FROM classified_tasks WHERE tenant_id=$1 AND id=$2 FOR UPDATE",[actor.tenantId,final.parent_id]);
    if(!person||person.status!=='DONE'||person.version!==data.personalVersion)
      throw new ConflictException('责任分摊版本已更新，请刷新后重新确认');
    const finals=await this.currentFinals(m,actor,person.id);
    const allocation=humanAllocation(person,finals,data.allocation);
    const amendment={...decision,mode:data.allocation.mode,before:{company:person.payload.company,nature:final.payload.nature,
      rows:finals.map(f=>({id:f.id,number:f.number,ratio:f.payload.ratio,amount:f.amount}))},after:allocation};
    const next=await this.change(m,actor,task,'REJUDGE',{secondOpinion:decision,scope:data.scope,amendment,personalId:person.id});
    if(data.scope==='UPSTREAM'){
      const sources:Row[]=await this.sourceTasks(m,actor,person.id);
      if(!sources.length||sources.some(t=>t.status!=='DONE'))throw new ConflictException('原部门责任仍在复核');
      await this.change(m,actor,person,'REJUDGE',{});
      for(const source of sources)await this.notify(m,actor,root,await this.change(m,actor,source,'VERIFY_SOURCE',{reviewReason:opinion}));
      return;
    }
    await this.applyHumanDecision(m,actor,root,next,person,finals);
  }

  private currentFinals(m:Manager,actor:Actor,parentId:string):Promise<Row[]>{
    return m.query("SELECT * FROM classified_tasks WHERE tenant_id=$1 AND parent_id=$2 AND kind='FINAL' AND status<>'SUPERSEDED' ORDER BY number FOR UPDATE",[actor.tenantId,parentId]);
  }

  private sourceTasks(m:Manager,actor:Actor,parentId:string):Promise<Row[]>{
    return m.query(`SELECT * FROM classified_tasks WHERE tenant_id=$1 AND id IN
      (SELECT department_id FROM classified_shares WHERE tenant_id=$1 AND personal_id=$2) ORDER BY id FOR UPDATE`,[actor.tenantId,parentId]);
  }

  private async finishSourceReview(m:Manager,actor:Actor,root:Row,sourceId:string,confirmed:boolean){
    const [appeal]=await m.query(`SELECT * FROM classified_tasks WHERE tenant_id=$1 AND root_id=$2 AND revision=$3
      AND kind='APPEAL' AND status='REJUDGE' AND payload->>'personalId' IN
        (SELECT personal_id::text FROM classified_shares WHERE tenant_id=$1 AND department_id=$4) FOR UPDATE`,
      [actor.tenantId,root.id,root.revision,sourceId]);
    if(!appeal)return;
    const [person]=await m.query('SELECT * FROM classified_tasks WHERE tenant_id=$1 AND id=$2 FOR UPDATE',[actor.tenantId,appeal.payload.personalId]);
    const sources=await this.sourceTasks(m,actor,person.id);
    if(!confirmed){
      const finals=await this.currentFinals(m,actor,person.id),final=finals.find(t=>t.id===appeal.parent_id)!;
      await this.change(m,actor,final,'PROPOSED',{});
      const next=await this.change(m,actor,appeal,'RESOLVED',{correctionRequired:true});
      for(const source of sources.filter(t=>t.status==='VERIFY_SOURCE'))await this.change(m,actor,source,'DONE',{reviewReason:null});
      await this.notify(m,actor,root,next,'RESULT',appeal.payload.appellant);
    }else if(sources.every(t=>t.status==='DONE')){
      await this.applyHumanDecision(m,actor,root,appeal,person,await this.currentFinals(m,actor,person.id));
    }
  }

  private async applyHumanDecision(m:Manager,actor:Actor,root:Row,appeal:Row,person:Row,finals:Row[]){
    const amendment=appeal.payload.amendment;
    const {company,nature,rows}=amendment.after;
    if(finals.length!==rows.length||sumMoney([company,...rows.map((row:Row)=>row.amount)])!==person.amount)
      throw new ConflictException('人工确认金额或责任人员不一致');
    const personalRatio=nature==='A'?50:nature==='B'?30:0;
    const current={by:amendment.by,at:amendment.at,opinion:amendment.opinion,mode:amendment.mode,appealId:appeal.id};
    await this.change(m,actor,person,'DONE',{company,humanDecision:{...current,...amendment}});
    for(const f of finals){
      const updated=rows.find((row:Row)=>row.id===f.id);
      if(!updated)throw new ConflictException('责任人员已变更');
      const changed=f.amount!==updated.amount||f.payload.nature!==nature||Number(f.payload.ratio)!==Number(updated.ratio);
      const status=f.id===appeal.parent_id?'PROPOSED':f.status;
      if(!changed&&status===f.status)continue;
      const history=[...(f.payload.humanHistory??[]),{version:f.decision_version,amount:f.amount,nature:f.payload.nature,ratio:f.payload.ratio,basis:f.payload.basis}];
      const payload={...f.payload,humanHistory:history,humanDecision:current,previousAmount:f.amount,amount:updated.amount,nature,ratio:updated.ratio,
        basis:amendment.opinion,personalRatio,companyRatio:100-personalRatio};
      const [next]=await m.query(`WITH changed AS (UPDATE classified_tasks SET amount=$3,ratio=$4,payload=$5::jsonb,status=$6,decision_version=decision_version+1,
        version=version+1,updated_at=now(),updated_by=$7 WHERE tenant_id=$1 AND id=$2 RETURNING *) SELECT * FROM changed`,
        [actor.tenantId,f.id,updated.amount,updated.ratio,JSON.stringify(payload),status,actor.userId]);
      await this.basics.auditIn(m,actor,resource,f.id,'classified.human_decision',f,next);
      if(changed&&next.assignee_id)await this.notify(m,actor,root,next,next.delivered_at?'RECONFIRM':'ASSIGNED');
    }
    const next=await this.change(m,actor,appeal,'RESOLVED',{appliedAt:new Date()});
    await this.notify(m,actor,root,next,'RESULT',appeal.payload.appellant);
  }

  private async validUnit(m:Manager,id:string|null){
    if(id&&!(await m.query('SELECT id FROM organization_units WHERE id=$1 AND enabled FOR SHARE',[id])).length)throw new BadRequestException('部门不存在或停用');
  }
  async advance(m:Manager,actor:Actor,stationId?:string){
    const roots:Row[]=await m.query(`SELECT e.* FROM classified_expenses e LEFT JOIN abnormal_expense_test_batches b ON b.tenant_id=e.tenant_id AND b.id=e.test_batch_id
      WHERE e.tenant_id=$1 AND e.status='ACTIVE'
      AND (CASE WHEN e.test_batch_id IS NOT NULL AND e.application ? 'acceptanceAt'
        THEN e.id=$2::uuid ELSE $2::uuid IS NULL END)
      AND EXISTS(SELECT FROM classified_tasks t WHERE t.tenant_id=e.tenant_id AND t.root_id=e.id AND t.revision=e.revision AND t.kind='FINAL')
      AND NOT EXISTS(SELECT FROM classified_tasks t WHERE t.tenant_id=e.tenant_id AND t.root_id=e.id AND t.revision=e.revision AND
      (t.kind='REVIEW' OR t.status NOT IN ('DONE','REJECTED','PROPOSED','RESOLVED','SUPERSEDED') OR (t.kind='FINAL' AND t.assignee_id IS NOT NULL
        AND (CASE WHEN e.test_batch_id IS NOT NULL THEN t.test_deadline ELSE t.deadline END IS NULL
          OR CASE WHEN e.test_batch_id IS NOT NULL THEN t.test_deadline ELSE t.deadline END>=CASE WHEN e.test_batch_id IS NOT NULL THEN COALESCE((e.application->>'acceptanceAt')::timestamptz,b.test_clock_at) ELSE now() END))))
      ORDER BY e.created_at LIMIT 100 FOR UPDATE OF e SKIP LOCKED`,[actor.tenantId,stationId??null]);
    for(const root of roots){
      const tasks=await this.tasksForRoot(m,root);
      const summary=reconcile(root.loss,tasks,await this.testNow(m,root));
      const reviewer=await configured(m,actor.tenantId,'LIU_LIQIU');
      await this.issue(m,actor,root,{kind:'REVIEW',number:'RV'+root.document_no,assignee:reviewer?.id,amount:root.loss,payload:{role:'LIU_LIQIU',...summary}});
      await this.basics.auditIn(m,actor,resource,root.id,'classified.review',null,summary,'system');
    }
    return roots.length;
  }
  private async archive(m:Manager,actor:Actor,root:Row,tasks:Row[],review:Row){
    const args=[actor.tenantId,root.id,root.revision,review.payload.mergedApproval?.actor??actor.userId];
    await m.query(`INSERT INTO abnormal_responsibility_documents(tenant_id,id,current_revision,created_by,updated_by,document_no,category_code,category_name,
      subcategory_names,initiated_on,confirmed_at,status,reason,bearing_amount,confirmation_evidence,test_batch_id)
      VALUES($1,$2,$3,$4::uuid,$4::text,$5,'EXTRA_LOGISTICS','额外运杂费',$6::jsonb,$7,now(),'CONFIRMED',$8,$9,$10::jsonb,$11::uuid)
      ON CONFLICT(tenant_id,id) DO UPDATE SET current_revision=EXCLUDED.current_revision,subcategory_names=EXCLUDED.subcategory_names,
        confirmed_at=now(),status='CONFIRMED',reason=EXCLUDED.reason,bearing_amount=EXCLUDED.bearing_amount,confirmation_evidence=EXCLUDED.confirmation_evidence,
        test_batch_id=EXCLUDED.test_batch_id,updated_by=EXCLUDED.updated_by,updated_at=now(),version=abnormal_responsibility_documents.version+1`,
      [...args,root.document_no,JSON.stringify(root.application.categories.map((c:Row)=>c.sub_category)),root.application.initiatedOn,root.application.reason,root.loss,JSON.stringify(review.payload),root.test_batch_id??null]);
    await m.query("INSERT INTO abnormal_responsibility_sources(tenant_id,document_id,source_system,source_document_id) VALUES($1,$2::uuid,'KDOS_V62',$2::text) ON CONFLICT DO NOTHING",args.slice(0,2));
    for(const task of tasks.filter(t=>t.kind==='PERSONAL')){
      const p=task.payload;
      const facts=[{type:'DEPARTMENT',id:task.unit_id,name:p.unit,amount:task.amount,position:null},
        ...tasks.filter(f=>f.kind==='FINAL'&&f.parent_id===task.id&&f.assignee_id).map(f=>({type:'PERSONNEL',id:f.assignee_id,
          name:p.members.find((member:Row)=>member.id===f.assignee_id).display_name,amount:f.amount,position:f.payload.label}))];
      for(const f of facts)await m.query(`INSERT INTO abnormal_responsibility_facts(tenant_id,document_id,responsibility_revision,confirmed_by,confirmed_at,
        subject_type,subject_id,subject_name,primary_department_id,secondary_department_id,primary_department_name,secondary_department_name,
        position_snapshot,confirmation_status,responsibility_nature,responsibility_facts,bearing_amount)
        VALUES($1,$2,$3,$4,now(),$5,$6,$7,$8,$9,$10,$11,$12,'CONFIRMED',$13,$14,$15)`,
        [...args,f.type,f.id,f.name,p.primaryId,p.primaryId===task.unit_id?null:task.unit_id,p.primary,p.unit,f.position,p.humanDecision?.after.nature??p.analysis.nature,p.humanDecision?.opinion??p.analysis.basis,f.amount]);
    }
    await m.query("UPDATE classified_tasks SET status='EFFECTIVE',version=version+1,updated_at=now(),updated_by=$4 WHERE tenant_id=$1 AND root_id=$2 AND revision=$3 AND kind='FINAL' AND status<>'SUPERSEDED'",args);
    await m.query("UPDATE classified_expenses SET status='ARCHIVED',archived_at=now(),updated_at=now(),updated_by=$4,version=version+1 WHERE tenant_id=$1 AND id=$2 AND revision=$3",args);
    await this.basics.auditIn(m,actor,resource,root.id,'classified.archived',root.status,review.payload);
  }
  private async testNow(m:Manager,root:Row){
    if(station(root))return new Date(root.application.acceptanceAt);
    if(root.test_batch_id){const [batch]=await m.query("SELECT test_clock_at FROM abnormal_expense_test_batches WHERE tenant_id=$1 AND id=$2::uuid",[root.tenant_id,root.test_batch_id]);if(batch)return new Date(batch.test_clock_at);}
    return new Date();
  }
  private async tasksForRoot(m:Manager,root:Row){
    return m.query(`SELECT t.*,CASE WHEN $4::uuid IS NOT NULL THEN t.test_delivered_at ELSE t.delivered_at END AS delivered_at,
      CASE WHEN $4::uuid IS NOT NULL THEN t.test_deadline ELSE t.deadline END AS deadline
      FROM classified_tasks t WHERE t.tenant_id=$1 AND t.root_id=$2::uuid AND t.revision=$3 AND t.status<>'SUPERSEDED'`,
      [root.tenant_id,root.id,root.revision,root.test_batch_id??null]);
  }
}

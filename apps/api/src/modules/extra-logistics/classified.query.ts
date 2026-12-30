import {historyBatch} from './history-run.application';
import {researchDestination} from './classified.quality';
import {applicableDuties} from './expense-duties';
import {expenseAssert} from './abnormal-expense.policy';
import {aiReadActor} from './extra-logistics-ai.authorization';
import {supportIn} from './expense-support.query';
import {actualDay} from './extra-logistics-sales.query';
import {phase} from './expense-suggestion';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { buildDataScopeClause } from '../../common/filtering/data-scope';
import { expenseAdmin,type ExpenseActor as Actor,type ExpenseRow as Row } from './abnormal-expense.policy';
import { assignmentTarget,ClassifiedApplication,taskAccess } from './classified.application';
import { logisticsCan,logisticsField,LOGISTICS } from './extra-logistics.policy';
import { appealAlreadyFiled,canAppeal,references } from './classified.domain';
import { expenseUuid } from './abnormal-expense-basics.domain';
import { expenseCenters,virtualExpense,virtualLabels } from '@kdos/contracts';
import ExcelJS from 'exceljs';
import { classifiedReadFilter } from './classified.test-read';

const fields=['status','document_no','initiated_on','category_code','initiator_id','initiator_department_id','receiving_department_id','customer_code','order_number','sales_delivery_id','shop_name','shipping_on',
  'quantity','description','actual_amount','severity_level_id','subcategory_id','item_codes','product_files','evidence_files'];
function ownScope(actor:Actor,params:unknown[],action='read'){
  if(expenseAdmin(actor))return 'true';
  if(!logisticsCan(actor,action)||!fields.every(key=>logisticsField(actor,key,action)))return 'false';
  const columns={id:'id',createdBy:'created_by',initiator_id:'initiator_id',document_no:'document_no',actual_amount:'loss',status:'status'};
  const scope=buildDataScopeClause({actor:{...actor,moduleAdminCodes:[]},params,resource:LOGISTICS,action,columns});
  return '('+scope+')';
}
function mayTask(actor:Actor,write=false){
  try{taskAccess(actor,write);return true;}catch{return false;}
}
async function testClockIn(manager:import('typeorm').EntityManager,tenant:string,batchId:string|null|undefined){
  if(!batchId)return new Date();
  const [batch]=await manager.query("SELECT test_clock_at FROM abnormal_expense_test_batches WHERE tenant_id=$1 AND id=$2::uuid AND status='OPEN'",[tenant,batchId]);
  return batch?new Date(batch.test_clock_at):new Date();
}
@Injectable()
export class ClassifiedQuery {
  constructor(private readonly service:ClassifiedApplication){}
  // A sample grant is bound to one immutable historical input, never to the whole test batch.
  async sampleReview(actor:Actor){
    if(!actor.tenantId||!actor.userId)throw new ForbiddenException('无查看权限');
    return this.service.basics.transaction(actor,async m=>{
      const [batch]=await m.query(`SELECT b.id,b.created_by FROM abnormal_expense_test_batches b
        JOIN users u ON u.tenant_id=b.tenant_id AND u.id=$2 AND u.enabled
        WHERE b.tenant_id=$1 AND b.status='OPEN'`,[actor.tenantId,actor.userId]);
      if(!batch)throw new ForbiddenException('无可查看的测试单');
      await m.query("SELECT set_config('app.history_operator',$1,true)",[batch.created_by]);
      const rows:Row[]=await m.query(`SELECT h.source_no AS original,h.source->'application' AS f,
          h.preview,e.document_no AS number,e.application->'aiPreview' AS advice,
          COALESCE((SELECT jsonb_agg(jsonb_build_object('number',t.number,'kind',t.kind,'status',t.status,
            'category',t.payload->>'category','unit',o.name,'recipient',usernames.display_name,'amount',t.amount)
            ORDER BY t.number) FROM classified_tasks t
            LEFT JOIN organization_units o ON o.id=t.unit_id
            LEFT JOIN users usernames ON usernames.id=t.assignee_id AND usernames.tenant_id=t.tenant_id
            WHERE t.tenant_id=h.tenant_id AND t.root_id=e.id AND t.revision=e.revision),'[]') AS tasks
        FROM expense_history_run h
        LEFT JOIN classified_expenses e ON e.tenant_id=h.tenant_id AND e.id=h.root_id AND e.test_batch_id=$3::uuid
          AND e.application->>'historyNo'=h.source_no AND e.application->>'silentRun'='true'
          AND e.application->>'evidenceSource'=h.id::text
        WHERE h.tenant_id=$1 AND h.owner_id=$2 AND h.batch=$5
          AND h.source#>>'{sampleReview,batch}'=$3::uuid::text AND h.source#>>'{sampleReview,id}'=h.id::text
          AND jsonb_typeof(h.source#>'{sampleReview,readers}')='array'
          AND ((h.source#>'{sampleReview,readers}') @> jsonb_build_array($4::uuid::text) OR ($6::boolean AND h.owner_id=$4::uuid))
          AND (h.root_id IS NULL OR e.id IS NOT NULL)
        ORDER BY h.seq`,[actor.tenantId,batch.created_by,batch.id,actor.userId,historyBatch,
          actor.isSystemAdmin===true&&actor.abnormalExpenseTestMode===true]);
      if(!rows.length)throw new ForbiddenException('未获本批测试单查看权限');
      return rows.map(({original,f,preview,number,advice,tasks})=>{
        const v=advice??preview;
        return {original,number,tasks,application:{date:f.day,initiator:f.initiator,department:f.dept,receiving:f.receiving,
          order:f.order,item:f.item,customer:f.client,quantity:f.count,loss:f.price,fact:f.fact},
          ai:v?{category:v.categories?.[0]?.name,direction:v.direction,reason:v.reason,evidence:v.evidence,
            materials:v.materials,at:v.at,condition:v.rule?.condition,
            shares:v.rule?.shares?.map((s:Row)=>({role:s.role,ratio:s.ratio,amount:s.amount}))}:null};
      });
    });
  }
  async dutyFiles(actor:Actor){
    expenseAssert(actor,'abnormal-department-responsibility-rules');
    if(!expenseAdmin(actor))throw new ForbiddenException('仅异常费用管理员可查阅职能目录');
    return (await this.service.catalog(actor.tenantId)).map(({key,name})=>({id:key,name}));
  }
  async list(actor:Actor,exporting=false){
    return this.service.basics.transaction(actor,async m=>{
      const params:unknown[]=[actor.tenantId,actor.userId];
      let scope=ownScope(actor,params);
      const rootFilter=classifiedReadFilter(actor,params,exporting);
      scope=`(${scope}) AND (${rootFilter})`;
      if(exporting){
        if(!logisticsCan(actor,'export')||!logisticsCan(actor)||!fields.every(k=>logisticsField(actor,k)))throw new ForbiddenException('无导出权限');
        scope+=' AND '+ownScope(actor,params,'export');
      }else if(mayTask(actor)){
        scope=`(${scope}) OR ((${rootFilter}) AND EXISTS(SELECT FROM classified_tasks t WHERE t.tenant_id=record.tenant_id AND t.root_id=record.id AND t.revision=record.revision
          AND (t.assignee_id=$2::uuid OR t.payload->>'appellant'=$2::text OR t.payload->'firstOpinion'->>'by'=$2::text OR t.payload->'LIU_LIQIU'->>'actor'=$2::text)))`;
      }
      const rows:Row[]=await m.query(`SELECT record.id,record.document_no,record.status,record.loss,record.application->>'estimatedLoss' AS "estimatedLoss",record.test_batch_id,batch.batch_code,
        record.application->>'initiator' initiator,record.application#>>'{aiFlow,conclusion}' AS "aiConclusion",record.application->>'historyNo' AS "historyNo",
        ARRAY(SELECT t.kind FROM classified_tasks t WHERE t.tenant_id=record.tenant_id AND t.root_id=record.id AND t.revision=record.revision
          AND t.status NOT IN ('DONE','SUPERSEDED','REJECTED','RESOLVED','EFFECTIVE')) pending,
        record.application->>'initiatedOn' AS "day",record.application->>'severity' severity,record.application->'item_codes' items,
        (SELECT jsonb_agg(DISTINCT t.kind) FROM classified_tasks t WHERE t.tenant_id=record.tenant_id AND t.root_id=record.id
          AND record.status='ACTIVE' AND t.revision=record.revision AND t.assignee_id=$2::uuid AND t.status IN ('PENDING','MAPPING','FAILED','PROPOSED','MANUAL','REJUDGE','VERIFY_SOURCE')) mine
        FROM classified_expenses record LEFT JOIN abnormal_expense_test_batches batch ON batch.tenant_id=record.tenant_id AND batch.id=record.test_batch_id
        WHERE record.tenant_id=$1 AND (${scope}) ORDER BY record.created_at DESC`,params);
      for(const r of rows){if(!logisticsField(actor,'estimated_amount'))delete r.estimatedLoss;r.phase=phase(r.status,r.pending);delete r.pending;}
      return actor.abnormalExpenseTestMode===true?rows:rows.map(r=>r.test_batch_id?{...r,mine:[]}:r);
    });
  }
  async export(actor:Actor){
    const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet('异常费用申请表');
    const testColumn=actor.abnormalExpenseTestMode===true;
    sheet.addRow(['异常单号','发起日期','发起人','图号','损失金额（元）','事故级别','状态',...(testColumn?['测试批次']:[])]);
    const rows=await this.list(actor,true);
    for(const row of rows)sheet.addRow([row.document_no,row.day,row.initiator,
      row.items.map((i:string)=>i===virtualExpense.items?virtualLabels.items:i).join('|'),row.loss,row.severity,({ARCHIVED:'已归档',VOID:'已作废',WITHDRAWN:'已撤销',RETURNED:'待重新提交',ACTIVE:'处理中'} as Row)[row.status],
      ...(testColumn?[row.test_batch_id?(row.batch_code??'测试'):'正式']:[])]);
    if(rows.some(row=>row.estimatedLoss!=null)){
      const amounts=workbook.addWorksheet('损失金额口径');
      amounts.addRow(['异常单号','预估损失（元）','实际损失（元）',...(testColumn?['测试批次']:[])]);
      for(const r of rows)if(r.estimatedLoss!=null)amounts.addRow([r.document_no,r.estimatedLoss,r.loss,
        ...(testColumn?[r.test_batch_id?(r.batch_code??'测试'):'正式']:[])]);
    }
    return workbook.xlsx.writeBuffer();
  }
  detail(id:string,actor:Actor){return classifiedDetail(this.service.basics,id,actor);}
  options(actor:Actor,taskId?:string){
    return this.service.basics.transaction(actor,async m=>{
      const tenant=actor.tenantId;
      let kind='CREATE',support,unitId:string|undefined;
      if(taskId){
        taskAccess(actor);taskAccess(actor,true);
        const [task]=await m.query("SELECT task.kind,task.unit_id,root.application FROM classified_tasks task JOIN classified_expenses root ON root.tenant_id=task.tenant_id AND root.id=task.root_id WHERE task.tenant_id=$1 AND task.id=$2 AND task.status IN ('PENDING','MAPPING') AND (($4::boolean AND root.test_batch_id IS NOT NULL) OR (root.test_batch_id IS NULL AND task.assignee_id=$3::uuid))",[tenant,expenseUuid(taskId),actor.userId,actor.abnormalExpenseTestMode===true]);
        if(!task)throw new ForbiddenException('任务无效');
        kind=task.kind;unitId=task.unit_id;
        if(task.application?.evidenceVersion===2&&['DEPARTMENT','PERSONAL'].includes(kind))support=await supportIn(m,aiReadActor(actor,true),task.application);
      }else if(!logisticsCan(actor,'create'))throw new ForbiddenException('没有申请权限');
      const units=(await this.service.app.organizationIn(m)).filter(u=>u.enabled).map(({id,name,parent_id,pathLabel,level,path})=>({id,name,parent_id,pathLabel,level,path}));
      const approvals:Row[]=kind==='DEPARTMENT'?await m.query(`SELECT d.id,u.display_name FROM organization_units d
        JOIN users u ON u.tenant_id=$1 AND u.id=d.approval_user_id AND u.enabled WHERE d.enabled`,[tenant]):[];
      const bindings:Row[]=await m.query('SELECT role_code,department_id FROM abnormal_workflow_roles WHERE tenant_id=$1 AND is_enabled AND deleted_at IS NULL AND department_id IS NOT NULL',[tenant]);
      if(kind==='DEPARTMENT'){
        const rd=await researchDestination(m,tenant);
        if(rd)bindings.push({role_code:'RD_CENTER',department_id:rd});
      }
      const [person]=await m.query('SELECT display_name,department_paths FROM users WHERE tenant_id=$1 AND id=$2',[tenant,actor.userId]);
      // Test-mode operators may create clearly marked synthetic cases for any enabled unit.
      // Formal submissions remain limited to the user's own organization paths.
      const own=actor.abnormalExpenseTestMode?units:units.filter(unit=>person.department_paths.some((path:string[])=>JSON.stringify(path)===JSON.stringify(unit.path)));
      const categories=await m.query("SELECT id,sub_category FROM abnormal_expense_categories WHERE tenant_id=$1 AND major_category_code='EXTRA_LOGISTICS' AND is_enabled AND deleted_at IS NULL AND sub_category=ANY($2::text[]) ORDER BY id",[tenant,Object.keys(expenseCenters)]);
      const rules:Row[]=kind==='DEPARTMENT'?await m.query("SELECT id,version,conditions,accident_type,shares,split_mode FROM abnormal_department_responsibility_rules WHERE tenant_id=$1 AND is_enabled AND deleted_at IS NULL ORDER BY rule_code",[tenant]):[];
      const users=kind==='PERSONAL'?await m.query(`SELECT id,display_name,username,employee_no,department_paths FROM users WHERE tenant_id=$1 AND enabled ORDER BY display_name`,[tenant]):[];
      const posts=kind==='PERSONAL'?await m.query("SELECT role_code,general_ratio,serious_ratio,major_ratio,catastrophic_ratio FROM abnormal_personnel_responsibility_rules WHERE tenant_id=$1 AND is_enabled AND deleted_at IS NULL",[tenant]):[];
      const unit=units.find(u=>u.id===unitId);
      const duties=kind==='PERSONAL'&&unit?applicableDuties(await this.service.catalog(tenant),unit.path):[];
      return {duties,support,structuredMaterials:process.env.KDOS_ABNORMAL_MATERIALS_ENABLED==='true',units,own,approvers:Object.fromEntries(approvals.map(a=>[a.id,a.display_name])),initiator:person.display_name,bindings:Object.fromEntries(bindings.map(b=>[b.role_code,b.department_id])),categories,
        rules:rules.map(rule=>({...rule,defaults:references(rule)})),users,posts};
    });
  }
}
export async function classifiedDetail(basics:ClassifiedApplication['basics'],id:string,actor:Actor){
    return basics.transaction(actor,async m=>{
      const params:unknown[]=[actor.tenantId,expenseUuid(id)];
      const [root]=await m.query(`SELECT record.id,record.document_no,record.loss,record.application,record.status,record.revision,record.version,record.initiator_id,record.lifecycle,record.test_batch_id,batch.batch_code,
        ${ownScope(actor,params)} AS readable FROM classified_expenses record
        LEFT JOIN abnormal_expense_test_batches batch ON batch.tenant_id=record.tenant_id AND batch.id=record.test_batch_id
        WHERE record.tenant_id=$1 AND record.id=$2 AND (${classifiedReadFilter(actor,params)})`,params);
      if(!root)throw new NotFoundException('无权查看该单据');
      if(root.application?.shipping_on)root.application.shipping_on=actualDay(root.application.shipping_on);
      const tasks:Row[]=await m.query(`SELECT t.*,
        CASE WHEN $4::boolean AND $5::uuid IS NOT NULL THEN t.test_delivered_at ELSE t.delivered_at END AS delivered_at,
        CASE WHEN $4::boolean AND $5::uuid IS NOT NULL THEN t.test_deadline ELSE t.deadline END AS deadline,
        u.display_name AS recipient,${appealAlreadyFiled} AS appeal_used FROM classified_tasks t LEFT JOIN users u ON u.id=t.assignee_id AND u.tenant_id=t.tenant_id
        WHERE t.tenant_id=$1 AND t.root_id=$2 AND t.revision=$3 ORDER BY t.number`,[actor.tenantId,id,root.revision,Boolean(root.test_batch_id),root.test_batch_id??null]);
      const mine=mayTask(actor)?(actor.abnormalExpenseTestMode&&root.test_batch_id?tasks:tasks.filter(t=>t.assignee_id===actor.userId||t.payload.appellant===actor.userId||t.payload.firstOpinion?.by===actor.userId||t.payload.LIU_LIQIU?.actor===actor.userId)):[];
      if(!root.readable&&!mine.length)throw new NotFoundException('无权查看该单据');
      const full=expenseAdmin(actor)||mine.some(t=>t.kind==='REVIEW');
      const shares:Row[]=await m.query(`SELECT s.*,o.name FROM classified_shares s LEFT JOIN organization_units o ON s.unit_id=o.id WHERE s.tenant_id=$1 AND s.root_id=$2 AND s.department_id=ANY($3::uuid[])`,[actor.tenantId,id,tasks.map(t=>t.id)]);
      const visible=new Set(mine.map(t=>t.id));
      for(const kind of ['APPEAL','FINAL','PERSONAL']){
        for(const t of tasks.filter(t=>t.kind===kind&&visible.has(t.id))){
          if(t.parent_id)visible.add(t.parent_id);
          if(kind==='PERSONAL')for(const share of shares.filter(s=>s.personal_id===t.id))visible.add(share.department_id);
        }
      }
      const selected=tasks.filter(t=>full||visible.has(t.id));
      const viewOnly=Boolean(root.test_batch_id)&&actor.abnormalExpenseTestMode!==true;
      const canWrite=!root.application?.aiFlow&&!viewOnly&&mayTask(actor,true)&&root.status==='ACTIVE',testNow=root.test_batch_id&&root.application?.acceptanceAt?new Date(root.application.acceptanceAt):await testClockIn(m,actor.tenantId,root.test_batch_id);
      const testCanActOnRoot=Boolean(actor.abnormalExpenseTestMode&&root.test_batch_id&&
        (await m.query("SELECT id FROM abnormal_expense_test_batches WHERE tenant_id=$1 AND id=$2::uuid AND status='OPEN'",[actor.tenantId,root.test_batch_id])).length);
      const assignments=new Map<string,Row>();
      if(canWrite&&expenseAdmin(actor)&&!root.test_batch_id){
        for(const task of selected.filter(t=>t.status==='CONFIG'&&t.assignee_id==null)){
          assignments.set(task.id,(await assignmentTarget(m,actor.tenantId,task)).preview);
        }
      }
      const result=selected.map(t=>{
        const owned=t.assignee_id===actor.userId;
        const testCanAct=testCanActOnRoot;
        const action=!canWrite?null:t.status==='CONFIG'?(assignments.has(t.id)||testCanAct&&!t.payload.functional&&!t.payload.qualityRoute&&expenseAdmin(actor)?'ASSIGN':null):!owned&&!testCanAct?null:
          t.kind==='PERSONAL'&&t.status==='PENDING'&&t.payload.proposal?'CONFIRM_AI':
          t.kind==='PERSONAL'&&t.status==='MANUAL'&&!t.payload.humanDecision?'REASSESS':
          t.kind==='DEPARTMENT'&&t.status==='VERIFY_SOURCE'?'VERIFY_SOURCE':
          t.kind==='FINAL'?canAppeal(t,testCanAct&&t.assignee_id?t.assignee_id:actor.userId!,testNow)?'APPEAL':null:
          t.status==='MAPPING'?'MAP':t.status==='FAILED'?'RETRY':t.status!=='PENDING'?null:
          t.kind==='DEPARTMENT'&&t.payload.qualityReview?.pending?(owned?'QUALITY_REVIEW':null):
          t.kind==='APPEAL'?'DECIDE':t.kind==='REVIEW'?'APPROVE':t.kind;
        const payload={...t.payload};
        if(!full&&!owned){
          delete payload.approver;
          if(t.kind==='DEPARTMENT'&&!shares.some(s=>s.department_id===t.id&&mine.some(p=>p.kind==='PERSONAL'&&p.id===s.personal_id)))delete payload.materials;
        }
        if(t.kind==='APPEAL'&&!full&&!owned)delete payload.amendment;
        let humanReview,appealCheck;
        if(action==='DECIDE'){
          const original=tasks.find(f=>f.id===t.parent_id);
          const department=tasks.find(p=>p.id===original?.parent_id);
          if(department){
            const findings:Row[]=department.payload.analysis?.findings??[];
            const sources=shares.filter(s=>s.personal_id===department.id);
            const references=sources.map(s=>{
              const clause=tasks.find(d=>d.id===s.department_id)?.payload.rule?.policy_clause;
              return {role:s.role,clause,matched:!!clause&&findings.some(f=>f.role===s.role&&f.clause===clause)};
            });
            appealCheck={references,secondPass:!!department.payload.analysis?.assessment?.second,
              highRisk:original?.payload.nature==='A',hasDepartmentFact:!!department.payload.departmentFact};
          }
          const personal=department;
          if(personal&&payload.role==='ZHU_YONGYUAN')humanReview={version:personal.version,amount:personal.amount,company:personal.payload.company,
            nature:original?.payload.nature,posts:personal.payload.posts.filter((p:Row)=>p.active).map((p:Row)=>({id:p.id,label:p.label})),
            finals:tasks.filter(f=>f.kind==='FINAL'&&f.parent_id===personal.id&&f.status!=='SUPERSEDED').map(f=>({
              id:f.id,label:f.payload.label,role:f.payload.role,recipient:f.recipient,amount:f.amount,ratio:f.payload.ratio,
            }))};
        }
        if(t.kind==='PERSONAL'&&!full&&!owned){
          delete payload.sopFiles;delete payload.materials;delete payload.supplement;delete payload.departmentFact;delete payload.duties;
          delete payload.proposal;delete payload.proposalReview;delete payload.members;delete payload.posts;delete payload.analysis;delete payload.humanDecision;
        }
        const requiresDepartmentFact=t.kind==='PERSONAL'&&tasks.some(other=>other.kind==='PERSONAL'&&other.unit_id!==t.unit_id);
        return {...t,payload,action,assignment:assignments.get(t.id),humanReview,appealCheck,requiresDepartmentFact};
      });
      const admin=expenseAdmin(actor);
      const canRevise=!viewOnly&&root.status==='RETURNED'&&root.initiator_id===actor.userId&&logisticsCan(actor,'create')&&root.readable;
      if(!admin&&!canRevise)delete root.lifecycle;
      if(admin&&root.revision>1){
        const [versions]=await m.query('SELECT previous_applications FROM classified_expenses WHERE tenant_id=$1 AND id=$2',[actor.tenantId,id]);
        root.previous=versions.previous_applications;
      }
      const canPrint=admin&&!viewOnly&&root.readable&&(actor.isSystemAdmin||actor.permissions.some(v=>['*',LOGISTICS+':*:*',LOGISTICS+':*:batch_print'].includes(v)));
      const canPreview=!viewOnly&&root.status==='ACTIVE'&&(!root.test_batch_id||testCanActOnRoot)&&
        result.some((t:Row)=>t.kind==='DEPARTMENT'&&!t.payload.qualityReview?.pending&&
          ['CONFIG','PENDING','MAPPING'].includes(t.status)&&(admin||['DEPARTMENT','MAP'].includes(t.action)));
      if(!admin&&!logisticsField(actor,'estimated_amount')){
        delete root.application.estimatedLoss;
        for(const prior of root.previous??[])delete prior.application.estimatedLoss;
      }
      return {...root,canPreview,canPrint,canRevise,canManage:!root.application?.aiFlow&&!viewOnly&&admin&&['ACTIVE','ARCHIVED','RETURNED'].includes(root.status),tasks:result,shares:shares.filter(s=>selected.some(t=>t.id===s.department_id))};
    });
  }

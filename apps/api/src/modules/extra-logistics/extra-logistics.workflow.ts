import { resolveDepartmentApprover, resolveFunctionalLeader } from '../organization-directory/department-approval-resolver';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import { ExtraLogisticsApplication } from './extra-logistics.application';
import { ExtraLogisticsNotifications } from './extra-logistics.notifications';
import type { LogisticsAiAnalysis } from './extra-logistics-ai.analyzer';
import { approvalAssignees, approvalDeadline, type LogisticsApprovalStage } from './extra-logistics.domain';
import { LOGISTICS } from './extra-logistics.policy';
import type { ExpenseActor, ExpenseRow } from './abnormal-expense.policy';
import { expenseAdmin } from './abnormal-expense.policy';
import { expenseText, expenseUuid } from './abnormal-expense-basics.domain';
type Assignment=ReturnType<typeof approvalAssignees>;
type Snapshot={definitionId:string;definitionVersion:number;definition:ExpenseRow;assignments:Partial<Record<LogisticsApprovalStage,Assignment>>;roleLabels:Record<string,string>;ccAssignments:Array<{role:string;userId:string}>;ccUserIds:string[];configurationErrors:string[];configuredAt:string;completionPending?:boolean};
class WorkflowConfigurationError extends Error {}
const roleLabels:Record<string,string>={MARKETING:'营销中心负责人',FINANCE:'财务中心负责人',ZHU_YONGYUAN:'朱永远',LIU_LIQIU:'刘丽秋',LIU_YIXIANG:'刘义响',CC_HUANG_KAILIANG:'黄开亮',CC_JIANG_CAI_E:'蒋彩娥'};
@Injectable()
export class ExtraLogisticsWorkflow {
  constructor(private readonly app:ExtraLogisticsApplication,private readonly commands:AbnormalExpenseBasicsApplication,private readonly notices:ExtraLogisticsNotifications){}
  async eventIn(m:EntityManager,row:ExpenseRow,eventType:string,actorId:string|null,options:{taskId?:string;opinion?:string|null;reason?:string|null;before?:unknown;after?:unknown}={}){
    await m.query('INSERT INTO extra_logistics_approval_events(tenant_id,expense_id,workflow_instance_id,task_id,stage_key,actor_id,event_type,content_version,opinion,change_reason,before_json,after_json) VALUES($1,$2::uuid,$3::uuid,$4::uuid,$5,$6::uuid,$7,$8,$9,$10,$11::jsonb,$12::jsonb)',[row.tenant_id,row.id,row.workflow_instance_id??null,options.taskId??null,row.current_stage??null,actorId,eventType,row.content_version,options.opinion??null,options.reason??null,JSON.stringify(options.before??null),JSON.stringify(options.after??null)]);
  }
  private async assignmentsIn(m:EntityManager,row:ExpenseRow,definition:ExpenseRow):Promise<Snapshot>{
    const snapshot:Snapshot={definitionId:definition.id,definitionVersion:definition.definition_version,definition:definition.definition,assignments:{},roleLabels:{...roleLabels},ccAssignments:[],ccUserIds:[],configurationErrors:[],configuredAt:new Date().toISOString()};
    try{
      if(definition.definition?.schemaVersion!==1||definition.definition?.deadline?.value!==5||definition.definition?.deadline?.unit!=='CALENDAR_DAY'||definition.definition?.deadline?.timeZone!=='Asia/Shanghai')throw new WorkflowConfigurationError('流程版本或审批期限配置不受当前正式服务支持');
      const roles:ExpenseRow[]=await m.query('SELECT role_code,department_id,user_ids FROM abnormal_workflow_roles WHERE tenant_id=$1 AND is_enabled AND deleted_at IS NULL',[row.tenant_id]);
      const users:ExpenseRow[]=await m.query('SELECT id FROM users WHERE tenant_id=$1 AND enabled=true',[row.tenant_id]),active=new Set(users.map(user=>user.id));
      const valid=(id:string)=>{if(!active.has(id))throw new WorkflowConfigurationError('审批或抄送人员已停用或不属于当前租户');return id;};
      const configured=(code:string)=>{const found=roles.filter(role=>role.role_code===code);if(found.length!==1)throw new WorkflowConfigurationError(`${roleLabels[code]??code}缺少唯一启用配置`);return found[0];};
      const peopleFor=(code:string)=>{
        const role=configured(code);if(!Array.isArray(role.user_ids)||role.user_ids.length!==1)throw new WorkflowConfigurationError(`${roleLabels[code]??code}必须对应一名明确有效人员`);return valid(role.user_ids[0]);
      };
      const departments:ExpenseRow[]=await m.query('SELECT * FROM extra_logistics_departments WHERE tenant_id=$1 AND expense_id=$2::uuid ORDER BY sort_order,id',[row.tenant_id,row.id]);
      const resolve=async (id:string,label:string)=>{
        const member=await resolveDepartmentApprover(m,row.tenant_id,id);
        if(!member)throw new WorkflowConfigurationError(label+'：权限审批人待配置或已停用');
        return member.id;
      };
      const assigned:Array<{userId:string;role:string}>=[];
      for(const department of departments){
        const key=`DEPARTMENT_LEADER:${department.id}`;
        snapshot.roleLabels[key]=`${department.secondary_department_name??department.primary_department_name??'本单责任部门'}权限审批人`;
        assigned.push({userId:await resolve(department.secondary_department_id??department.primary_department_id,snapshot.roleLabels[key]),role:key});
      }
      snapshot.assignments.DEPARTMENT=approvalAssignees(assigned);
      const parallel:Array<{userId:string;role:string}>=[];
      for(const code of ['MARKETING','FINANCE']){
        const leader=await resolveFunctionalLeader(m,row.tenant_id,configured(code).department_id);
        if(!leader)throw new WorkflowConfigurationError(roleLabels[code]+'未匹配到唯一在职负责人');
        parallel.push({userId:leader.id,role:code});
      }
      snapshot.assignments.MARKETING_FINANCE=approvalAssignees(parallel);
      for(const code of ['ZHU_YONGYUAN','LIU_LIQIU','LIU_YIXIANG'] as const)snapshot.assignments[code]=approvalAssignees([{userId:peopleFor(code),role:code}]);
      snapshot.ccAssignments=['CC_HUANG_KAILIANG','CC_JIANG_CAI_E'].map(role=>({role,userId:peopleFor(role)}));snapshot.ccUserIds=[...new Set(snapshot.ccAssignments.map(assignment=>assignment.userId))];
    }catch(error){
      if(!(error instanceof WorkflowConfigurationError)&&!(error instanceof ConflictException))throw error;
      snapshot.configurationErrors=[error.message];
    }
    return snapshot;
  }
  private async configAlertIn(m:EntityManager,row:ExpenseRow,actor:ExpenseActor){
    const recipients:ExpenseRow[]=await m.query("SELECT DISTINCT u.id FROM users u WHERE u.tenant_id=$1 AND u.enabled AND (EXISTS(SELECT 1 FROM administrator_grants grant_row WHERE grant_row.tenant_id=u.tenant_id AND grant_row.user_id=u.id AND (grant_row.system_admin OR grant_row.module_codes ? 'abnormal-expense')) OR EXISTS(SELECT 1 FROM abnormal_workflow_roles role_row WHERE role_row.tenant_id=u.tenant_id AND role_row.role_code='CONFIG_ADMIN' AND role_row.is_enabled AND role_row.deleted_at IS NULL AND role_row.user_ids ? u.id::text))",[row.tenant_id]);
    for(const recipient of recipients)await this.notices.enqueueIn(m,row,'CONFIG_ERROR',recipient.id,actor,{message:'请核查本单真实审批/抄送人员及组织配置；系统不会替换为管理员。'});
  }
  async createTasksIn(m:EntityManager,row:ExpenseRow,snapshot:Snapshot,stage:LogisticsApprovalStage,actor:ExpenseActor){
    const assignees=snapshot.assignments[stage];if(!assignees?.length)throw new WorkflowConfigurationError('当前审批阶段缺少有效人员');
    const ids=assignees.map(assignee=>assignee.userId),valid=await m.query('SELECT id FROM users WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND enabled=true',[row.tenant_id,ids]);
    if(valid.length!==ids.length)throw new WorkflowConfigurationError('进入节点时审批人员已停用或不可用');
    const [instance]=await m.query('SELECT review_round,business_snapshot FROM abnormal_workflow_instances WHERE tenant_id=$1 AND id=$2::uuid',[row.tenant_id,row.workflow_instance_id]);
    const assignedAt=new Date(),dueAt=approvalDeadline(assignedAt);
    for(const assignee of assignees){
      const [task]=await m.query("INSERT INTO extra_logistics_approval_tasks(tenant_id,expense_id,workflow_instance_id,stage_key,assignee_id,represented_roles,content_version,status,due_at,created_by,updated_by,created_at,updated_at,review_round,review_snapshot) VALUES($1,$2::uuid,$3::uuid,$4,$5::uuid,$6::jsonb,$7,'PENDING',$8,$9::uuid,$9::text,$10,$10,$11,$12::jsonb) RETURNING id",[row.tenant_id,row.id,row.workflow_instance_id,stage,assignee.userId,JSON.stringify(assignee.roles.map(key=>({key,label:snapshot.roleLabels[key]??key}))),row.content_version,dueAt,actor.userId,assignedAt,instance.review_round,JSON.stringify(instance.business_snapshot)]);
      await this.eventIn(m,{...row,current_stage:stage},'ASSIGNED',actor.userId,{taskId:task.id,after:{assigneeId:assignee.userId,representedRoles:assignee.roles,dueAt}});
      await this.notices.enqueueIn(m,{...row,current_stage:stage},'ASSIGNED',assignee.userId,actor,{taskId:task.id,dueAt});
    }
  }
  private async suggestionsIn(m:EntityManager,row:ExpenseRow,analysis:LogisticsAiAnalysis){
    const graph=await this.app.graphIn(m,row);
    for(const subject of analysis.output.subjects){
      const identities:ExpenseRow[]=[];let name:string,primary:ExpenseRow|undefined,secondary:string|null=null,position:string|null=null;
      if(subject.subject_type==='DEPARTMENT'){
        const department=graph.departments.find((d:ExpenseRow)=>d.primary_department_id===subject.subject_id||d.secondary_department_id===subject.subject_id);if(!department)throw new ConflictException('AI责任部门与当前本单身份不一致');
        primary=department;secondary=department.secondary_department_id===subject.subject_id?department.secondary_department_id:null;name=secondary?department.secondary_department_name:department.primary_department_name;
        identities.push({primaryDepartmentId:department.primary_department_id,primaryDepartment:department.primary_department_name,secondaryDepartmentId:secondary,secondaryDepartment:secondary?department.secondary_department_name:null});
      }else if(subject.subject_type==='PERSONNEL'){
        const people=graph.personnel.filter((person:ExpenseRow)=>person.user_id===subject.subject_id);if(!people.length)throw new ConflictException('AI责任人员不是本单明确人员');name=people[0].user_name;
        for(const person of people){const department=graph.departments.find((d:ExpenseRow)=>d.id===person.department_row_id);if(!department)throw new ConflictException('责任人员缺少本次部门身份');identities.push({departmentRowId:department.id,primaryDepartmentId:department.primary_department_id,primaryDepartment:department.primary_department_name,secondaryDepartmentId:department.secondary_department_id,secondaryDepartment:department.secondary_department_name,position:person.position,duties:person.duties});}
        if(new Set(identities.map(identity=>`${identity.primaryDepartmentId}:${identity.secondaryDepartmentId}`)).size===1){primary={primary_department_id:identities[0].primaryDepartmentId,primary_department_name:identities[0].primaryDepartment,secondary_department_name:identities[0].secondaryDepartment};secondary=identities[0].secondaryDepartmentId;}
        const positions=[...new Set(people.map((person:ExpenseRow)=>person.position))];position=positions.length===1?String(positions[0]):null;
      }else{if(subject.subject_id!==`THIRD_PARTY:${row.id}`||!row.supplier_name)throw new ConflictException('第三方责任缺少本单明确外部主体');name=row.supplier_name;}
      await m.query(`INSERT INTO extra_logistics_responsibility_decisions(tenant_id,expense_id,input_content_version,subject_type,subject_id,subject_name,primary_department_id,secondary_department_id,primary_department_name,secondary_department_name,position_snapshot,department_snapshots,confirmation_status,responsibility_nature,facts,causality,rule_references,evidence_ids,ratio,ai_run_id)
        VALUES($1,$2::uuid,$3,$4,$5,$6,$7::uuid,$8::uuid,$9,$10,$11,$12::jsonb,'SUGGESTED',$13,$14,$15,$16::jsonb,$17::jsonb,$18,$19::uuid)`,[row.tenant_id,row.id,row.content_version,subject.subject_type,subject.subject_id,name,primary?.primary_department_id??null,secondary,primary?.primary_department_name??null,secondary?primary?.secondary_department_name??null:null,position,JSON.stringify(identities),subject.responsibility_nature,subject.facts,subject.causality,JSON.stringify(subject.rule_references),JSON.stringify(subject.evidence_ids),subject.suggested_ratio,row.latest_ai_run_id]);
    }
    return graph;
  }
  /** Passed directly to the persistent AI consumer, under its existing transaction. */
  async startIn(m:EntityManager,original:ExpenseRow,analysis:LogisticsAiAnalysis,actor:ExpenseActor){
    const [row]=await m.query('SELECT * FROM extra_logistics_expenses WHERE tenant_id=$1 AND id=$2::uuid FOR UPDATE',[actor.tenantId,original.id]);
    if(!row||row.content_version!==analysis.contentVersion||row.id!==analysis.documentId||!['AI_PENDING','AI_RETURNED'].includes(row.status))throw new ConflictException('AI结果已不属于当前有效内容版本');
    if(analysis.output.outcome==='NEEDS_INFORMATION'){await this.notices.enqueueIn(m,row,'AI_RETURNED',row.initiator_id,actor);return;}
    const [definition]=await m.query("SELECT * FROM abnormal_workflow_definitions WHERE tenant_id=$1 AND definition_code='EXTRA_LOGISTICS_APPROVAL' ORDER BY definition_version DESC LIMIT 1",[row.tenant_id]);
    if(!definition){await m.query("UPDATE extra_logistics_expenses SET status='CONFIG_ERROR',version=version+1,updated_at=now(),updated_by=$3::text WHERE tenant_id=$1 AND id=$2::uuid",[row.tenant_id,row.id,actor.userId]);await this.eventIn(m,row,'CONFIG_ERROR',actor.userId,{after:{configurationErrors:['缺少正式流程定义版本']}});await this.configAlertIn(m,row,actor);await this.commands.auditIn(m,actor,LOGISTICS,row.id,'extra_logistics.workflow_config_error',null,{reason:'缺少正式流程定义版本'},'workflow');return;}
    const graph=await this.suggestionsIn(m,row,analysis);
    const snapshot=await this.assignmentsIn(m,row,definition),status=snapshot.configurationErrors.length?'CONFIG_ERROR':'ACTIVE';
    const [instance]=await m.query("INSERT INTO abnormal_workflow_instances(tenant_id,definition_id,resource_code,business_id,initial_content_version,content_version,status,current_stage,definition_snapshot,business_snapshot,created_by,updated_by) VALUES($1,$2::uuid,$3,$4::uuid,$5,$5,$6,'DEPARTMENT',$7::jsonb,$9::jsonb,$8::uuid,$8::text) RETURNING id",[row.tenant_id,definition.id,LOGISTICS,row.id,row.content_version,status,JSON.stringify(snapshot),actor.userId,JSON.stringify({...graph,incident_nature:analysis.output.incident_nature,reasoning:analysis.output.reasoning,corrective_action:analysis.output.corrective_action,corrective_due_on:analysis.output.corrective_due_on,...Object.fromEntries(Object.entries(analysis.output.ratios).map(([party,value])=>[`${party}_ratio`,value])),...Object.fromEntries(Object.entries(analysis.amounts).map(([party,value])=>[`${party}_amount`,value]))})]);
    await m.query("UPDATE extra_logistics_expenses SET workflow_instance_id=$3::uuid,workflow_definition_snapshot=$4::jsonb,current_stage='DEPARTMENT',status=$5,incident_nature=$6,reasoning=$7,corrective_action=$8,corrective_due_on=$9,company_ratio=$10,department_ratio=$11,personnel_ratio=$12,third_party_ratio=$13,company_amount=$14,department_amount=$15,personnel_amount=$16,third_party_amount=$17,version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$2::uuid",[row.tenant_id,row.id,instance.id,JSON.stringify(snapshot),status==='ACTIVE'?'APPROVING':'CONFIG_ERROR',analysis.output.incident_nature,analysis.output.reasoning,analysis.output.corrective_action,analysis.output.corrective_due_on,analysis.output.ratios.company,analysis.output.ratios.department,analysis.output.ratios.personnel,analysis.output.ratios.third_party,analysis.amounts.company,analysis.amounts.department,analysis.amounts.personnel,analysis.amounts.third_party]);
    const next={...row,workflow_instance_id:instance.id,current_stage:'DEPARTMENT',workflow_definition_snapshot:snapshot,status:status==='ACTIVE'?'APPROVING':'CONFIG_ERROR'};
    await this.eventIn(m,next,status==='ACTIVE'?'STARTED':'CONFIG_ERROR',actor.userId,{after:{definitionVersion:definition.definition_version,configurationErrors:snapshot.configurationErrors}});
    if(status==='ACTIVE')await this.createTasksIn(m,next,snapshot,'DEPARTMENT',actor);else await this.configAlertIn(m,next,actor);
    await this.commands.auditIn(m,actor,LOGISTICS,row.id,'extra_logistics.workflow_started',null,{instanceId:instance.id,definitionVersion:definition.definition_version,status,configurationErrors:snapshot.configurationErrors},'workflow');
  }
  async resumeConfiguration(id:string,body:{expectedVersion:number;reason:string},key:unknown,actor:ExpenseActor,completeIn?:(m:EntityManager,row:ExpenseRow,actor:ExpenseActor)=>Promise<void>){
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(field=>!['expectedVersion','reason'].includes(field)))throw new BadRequestException('配置修复内容无效');
    if(!expenseAdmin(actor)&&!actor.permissions.includes('abnormal-workflow-roles:*:update'))throw new ForbiddenException('无流程配置修复权限');
    const reason=expenseText(body.reason,'配置修复原因',4000,true);
    return this.app.transaction(actor,m=>this.commands.receiptIn(m,actor,key,{resource:LOGISTICS,id,body,action:'resume_configuration'},async()=>{
      const [row]=await m.query('SELECT * FROM extra_logistics_expenses WHERE tenant_id=$1 AND id=$2::uuid AND deleted_at IS NULL FOR UPDATE',[actor.tenantId,expenseUuid(id)]);
      if(!row)throw new NotFoundException('异常单不存在');if(!Number.isInteger(body.expectedVersion)||row.version!==body.expectedVersion)throw new ConflictException('异常单已变更，请刷新后重试');
      if(row.status!=='CONFIG_ERROR')throw new ConflictException('当前不是待修复的审批配置异常');
      if(!row.workflow_instance_id){
        const [run]=await m.query("SELECT analysis FROM extra_logistics_ai_runs WHERE tenant_id=$1 AND id=$2::uuid AND content_version=$3 AND status='SUCCESS'",[actor.tenantId,row.latest_ai_run_id,row.content_version]);
        if(!run?.analysis)throw new ConflictException('缺少当前有效AI结果，请退回发起人重新提交');
        await m.query("UPDATE extra_logistics_expenses SET status='AI_PENDING' WHERE tenant_id=$1 AND id=$2::uuid",[actor.tenantId,row.id]);
        await this.startIn(m,row,run.analysis,actor);
      }else{
        const [instance]=await m.query("SELECT * FROM abnormal_workflow_instances WHERE tenant_id=$1 AND id=$2::uuid AND business_id=$3::uuid AND status='CONFIG_ERROR' FOR UPDATE",[actor.tenantId,row.workflow_instance_id,row.id]);
        if(!instance||!['DEPARTMENT','MARKETING_FINANCE','ZHU_YONGYUAN','LIU_LIQIU','LIU_YIXIANG'].includes(instance.current_stage))throw new BadRequestException('流程实例当前节点无效');
        const existing=await m.query("SELECT id FROM extra_logistics_approval_tasks WHERE tenant_id=$1 AND workflow_instance_id=$2::uuid AND stage_key=$3 AND review_round=$4 AND status<>'CANCELLED' LIMIT 1",[actor.tenantId,instance.id,instance.current_stage,instance.review_round]);const completion=row.workflow_definition_snapshot?.completionPending===true;
        if(existing.length&&!completion)throw new ConflictException('当前节点已有有效任务，不可借配置修复重建或延长截止时间');
        if(completion&&!completeIn)throw new ConflictException('归档抄送配置修复必须通过正式审批协调入口继续');
        const [definition]=await m.query('SELECT * FROM abnormal_workflow_definitions WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,instance.definition_id]);
        const snapshot=completion?await this.completionSnapshotIn(m,row):await this.assignmentsIn(m,row,definition);if(snapshot.configurationErrors.length)throw new ConflictException(snapshot.configurationErrors.join('；'));
        await m.query("UPDATE abnormal_workflow_instances SET status='ACTIVE',definition_snapshot=$3::jsonb,updated_by=$4::text,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid",[actor.tenantId,instance.id,JSON.stringify(snapshot),actor.userId]);
        await m.query("UPDATE extra_logistics_expenses SET status='APPROVING',workflow_definition_snapshot=$3::jsonb,updated_by=$4::text,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid",[actor.tenantId,row.id,JSON.stringify(snapshot),actor.userId]);
        const next={...row,status:'APPROVING',workflow_definition_snapshot:snapshot};
        await this.eventIn(m,next,'CONFIG_RECOVERED',actor.userId,{reason,before:row.workflow_definition_snapshot,after:snapshot});
        if(completion)await completeIn!(m,next,actor);else await this.createTasksIn(m,next,snapshot,instance.current_stage,actor);
      }
      const [after]=await m.query('SELECT id,version,status FROM extra_logistics_expenses WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,id]);
      await this.commands.auditIn(m,actor,LOGISTICS,row.id,'extra_logistics.workflow_configuration_resumed',{status:row.status},{...after,reason},'workflow');return after;
    }));
  }
  private async completionSnapshotIn(m:EntityManager,row:ExpenseRow):Promise<Snapshot>{
    const snapshot:Snapshot={...row.workflow_definition_snapshot,ccAssignments:[],ccUserIds:[],completionPending:false,configurationErrors:[],configuredAt:new Date().toISOString()};
    for(const role of ['CC_HUANG_KAILIANG','CC_JIANG_CAI_E']){
      const matches:ExpenseRow[]=await m.query('SELECT role.user_ids FROM abnormal_workflow_roles role WHERE role.tenant_id=$1 AND role.role_code=$2 AND role.is_enabled AND role.deleted_at IS NULL',[row.tenant_id,role]);
      if(matches.length!==1||matches[0].user_ids?.length!==1)throw new ConflictException(`${roleLabels[role]}缺少唯一有效抄送配置`);
      const id=matches[0].user_ids[0],[user]=await m.query('SELECT id FROM users WHERE tenant_id=$1 AND id=$2::uuid AND enabled',[row.tenant_id,id]);if(!user)throw new ConflictException(`${roleLabels[role]}抄送人员已停用或不存在`);snapshot.ccAssignments.push({role,userId:id});
    }
    snapshot.ccUserIds=[...new Set(snapshot.ccAssignments.map(assignment=>assignment.userId))];return snapshot;
  }
  async completionRecipientsReadyIn(m:EntityManager,row:ExpenseRow,actor:ExpenseActor){
    const snapshot:Snapshot=row.workflow_definition_snapshot,ids=snapshot.ccUserIds??[],active=ids.length?await m.query('SELECT id FROM users WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND enabled',[row.tenant_id,ids]):[];
    if(snapshot.ccAssignments?.length===2&&ids.length&&active.length===ids.length)return true;
    const blocked={...snapshot,completionPending:true,configurationErrors:['归档前固定抄送人员缺失、停用或不属于当前租户']};
    await m.query("UPDATE extra_logistics_expenses SET status='CONFIG_ERROR',workflow_definition_snapshot=$3::jsonb,version=version+1,updated_at=now(),updated_by=$4::text WHERE tenant_id=$1 AND id=$2::uuid",[row.tenant_id,row.id,JSON.stringify(blocked),actor.userId]);
    await m.query("UPDATE abnormal_workflow_instances SET status='CONFIG_ERROR',definition_snapshot=$3::jsonb,version=version+1,updated_at=now(),updated_by=$4::text WHERE tenant_id=$1 AND id=$2::uuid",[row.tenant_id,row.workflow_instance_id,JSON.stringify(blocked),actor.userId]);
    await this.eventIn(m,row,'CONFIG_ERROR',actor.userId,{after:{reason:blocked.configurationErrors[0],completionPending:true}});await this.configAlertIn(m,row,actor);return false;
  }
  async enterStageIn(m:EntityManager,row:ExpenseRow,stage:LogisticsApprovalStage,actor:ExpenseActor){
    const next={...row,current_stage:stage,status:'APPROVING'};
    await m.query("UPDATE extra_logistics_expenses SET current_stage=$3,status='APPROVING',updated_at=now(),updated_by=$4::text,version=version+1 WHERE tenant_id=$1 AND id=$2::uuid",[row.tenant_id,row.id,stage,actor.userId]);
    await m.query("UPDATE abnormal_workflow_instances SET current_stage=$3,status='ACTIVE',updated_at=now(),updated_by=$4::text,version=version+1 WHERE tenant_id=$1 AND id=$2::uuid",[row.tenant_id,row.workflow_instance_id,stage,actor.userId]);
    try{await this.createTasksIn(m,next,row.workflow_definition_snapshot,stage,actor);}
    catch(error){
      if(!(error instanceof WorkflowConfigurationError))throw error;
      await m.query("UPDATE extra_logistics_expenses SET status='CONFIG_ERROR' WHERE tenant_id=$1 AND id=$2::uuid",[row.tenant_id,row.id]);
      await m.query("UPDATE abnormal_workflow_instances SET status='CONFIG_ERROR' WHERE tenant_id=$1 AND id=$2::uuid",[row.tenant_id,row.workflow_instance_id]);
      await this.eventIn(m,next,'CONFIG_ERROR',actor.userId,{after:{configurationErrors:[error.message]}});await this.configAlertIn(m,next,actor);
    }
  }
}

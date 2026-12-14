import { BadRequestException, ConflictException, ForbiddenException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { createHash } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import { abnormalWorkflowRoleOptions } from '@kdos/contracts';
import { assertSeverityCoverage, expenseUuid, normalizeExpenseBasic } from './abnormal-expense-basics.domain';
import { expenseAssert, expenseBasicCrop, expenseBasicDefinition, expenseBasicDeletionSql, expenseBasicScope, expenseCan, expenseWriteFields, type ExpenseActor, type ExpenseRow } from './abnormal-expense.policy';

export class ExpensePreviewRollback extends Error {}

@Injectable()
export class AbnormalExpenseBasicsApplication {
  constructor(private readonly db:DataSource){}
  async transaction<T>(actor:ExpenseActor,work:(m:EntityManager)=>Promise<T>){
    if(!actor.userId||!actor.tenantId)throw new ForbiddenException('缺少有效用户或租户');
    try{return await this.db.transaction(async m=>{
      await m.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);
      const [user]=await m.query('SELECT id FROM users WHERE tenant_id=$1 AND id=$2::uuid AND enabled=true',[actor.tenantId,actor.userId]);
      if(!user)throw new ForbiddenException('用户已停用或不属于当前租户');return work(m);
    });}catch(error){
      if(error instanceof ExpensePreviewRollback)throw error;
      const code=(error as {driverError?:{code?:string};code?:string})?.driverError?.code??(error as {code?:string})?.code;
      if(code==='23505')throw new ConflictException('编码或业务组合已存在，请刷新后核查');
      if(['23503','23514','22001','22P02'].includes(code??''))throw new BadRequestException('字段或关联记录不符合当前业务规则');
      if(error instanceof BadRequestException||error instanceof ConflictException||error instanceof ForbiddenException||error instanceof NotFoundException)throw error;
      // A PostgreSQL error may embed financial parameters. Never pass it to the
      // HTTP exception logger or expose its bound values in a response.
      throw new InternalServerErrorException('基础资料操作失败，请凭请求编号联系管理员');
    }
  }
  async auditIn(m:EntityManager,actor:ExpenseActor,code:string,id:string|null,action:string,before:unknown,after:unknown,source='web'){
    // source is the existing transport enum (web/api/import). Worker/workflow
    // execution provenance belongs in metadata, never a new unregistered enum.
    const transport=['web','api','import'].includes(source)?source:'api';
    const auditAfter=transport===source?after:{...(after&&typeof after==='object'&&!Array.isArray(after)?after:{value:after??null}),executionSource:source};
    await m.query(`INSERT INTO audit_logs(tenant_id,actor_id,actor_name,resource,record_id,action,before_json,after_json,request_id,source,created_by,updated_by) VALUES($1,$2::uuid,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$2::uuid,$2::text)`,[actor.tenantId,actor.userId,actor.displayName??actor.username??'成员',code,id,action,JSON.stringify(before??null),JSON.stringify(auditAfter??null),actor.requestId??uuidv7(),transport]);
  }
  async rowIn(m:EntityManager,code:string,id:string,action:string,actor:ExpenseActor,version?:unknown,lock=false){
    expenseAssert(actor,code,action);const params:unknown[]=[actor.tenantId,expenseUuid(id)],scope=expenseBasicScope(actor,code,params,action);
    const [row]=await m.query(`SELECT record.* FROM ${expenseBasicDefinition(code).table} record WHERE record.tenant_id=$1 AND record.id=$2::uuid AND (${scope})${lock?' FOR UPDATE':''}`,params);
    if(!row)throw new NotFoundException('记录不存在或无权操作');
    if(version!==undefined&&(!Number.isInteger(version)||version!==row.version))throw new ConflictException('记录已修改，请刷新后重试');return row as ExpenseRow;
  }
  async detail(code:string,id:string,actor:ExpenseActor){return this.transaction(actor,async m=>expenseBasicCrop(actor,code,await this.rowIn(m,code,id,'read',actor)));}
  async receiptIn(m:EntityManager,actor:ExpenseActor,key:unknown,body:unknown,work:()=>Promise<ExpenseRow>){
    if(typeof key!=='string'||!/^[A-Za-z0-9_.:-]{1,200}$/.test(key))throw new BadRequestException('请提供有效Idempotency-Key');
    await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`abnormal-expense-command:${actor.tenantId}:${actor.userId}:${key}`]);
    const hash=createHash('sha256').update(JSON.stringify(body,(_key,value)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])):value)).digest('hex');
    const [old]=await m.query('SELECT body_hash,result FROM abnormal_expense_command_receipts WHERE tenant_id=$1 AND actor_id=$2::uuid AND command_key=$3',[actor.tenantId,actor.userId,key]);
    if(old){if(old.body_hash!==hash)throw new ConflictException('重复提交标识对应内容已变化');return {...old.result,repeated:true};}
    const result=await work();
    await m.query('INSERT INTO abnormal_expense_command_receipts(tenant_id,actor_id,command_key,body_hash,result) VALUES($1,$2,$3,$4,$5::jsonb)',[actor.tenantId,actor.userId,key,hash,JSON.stringify({id:result.id,version:result.version})]);return result;
  }
  async save(code:string,id:string|null,body:ExpenseRow,key:unknown,actor:ExpenseActor){
    expenseBasicDefinition(code);expenseAssert(actor,code,id?'update':'create');
    if(!body||typeof body!=='object'||Array.isArray(body))throw new BadRequestException('基础资料内容无效');
    return this.transaction(actor,async m=>{if(id)await this.rowIn(m,code,id,'update',actor);return this.receiptIn(m,actor,key,{code,id,body},()=>this.saveIn(m,code,id,body,actor));});
  }
  /** The same command is used by web and the validated spreadsheet batch. */
  async saveIn(m:EntityManager,code:string,id:string|null,body:ExpenseRow,actor:ExpenseActor,options:{deferSeverityValidation?:boolean;source?:'web'|'api'|'import'}={}){
    const definition=expenseBasicDefinition(code),action=id?'update':'create';expenseAssert(actor,code,action);
    const {expectedVersion,...input}=body;expenseWriteFields(actor,code,input,!id);
    if(id&&expectedVersion===undefined)throw new BadRequestException('请提供记录版本');
    await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`abnormal-expense-basic:${actor.tenantId}:${code}`]);
    const old=id?await this.rowIn(m,code,id,'update',actor,expectedVersion,true):null;
    if(id)await this.rowIn(m,code,id,'read',actor);
    const write=normalizeExpenseBasic(code,{is_enabled:true,include_min:true,include_max:false,sort_order:0,user_ids:[],...old,...input});
    if(code==='abnormal-expense-categories'){
      const [major]=await m.query('SELECT name FROM abnormal_major_categories WHERE tenant_id=$1 AND code=$2',[actor.tenantId,write.major_category_code]);
      if(!major)throw new BadRequestException('异常大类不存在');write.major_category=major.name;
    }
    if(code==='abnormal-workflow-roles')await this.workflowReferences(m,write,actor);
    if(old&&code==='abnormal-ai-amount-rules'&&write.rule_version===old.rule_version&&Object.keys(write).some(k=>k!=='is_enabled'&&write[k]!==old[k]))throw new ConflictException('调整判定金额规则时必须更新规则版本');
    if(old&&['abnormal-cost-bearing-rules','abnormal-department-responsibility-rules','abnormal-personnel-responsibility-rules','abnormal-judgment-factors'].includes(code)){
      const changed=Object.keys(write).some(field=>!['is_enabled','remark'].includes(field)&&JSON.stringify(write[field])!==JSON.stringify(old[field]));
      if(changed){
        const [used]=await m.query('SELECT 1 FROM abnormal_policy_references WHERE tenant_id=$1 AND resource=$2 AND record_id=$3::uuid LIMIT 1',[actor.tenantId,code,id]);
        const versionField=code==='abnormal-judgment-factors'?'rule_version':'policy_version';
        if(used&&write[versionField]===old[versionField])throw new ConflictException('已被业务引用的制度规则修改时必须更新制度版本');
        if(code!=='abnormal-judgment-factors')write.policy_source={origin:'MANUAL_REVISION',previous:old.policy_source??null,actorId:actor.userId,changedAt:new Date().toISOString()};
      }
    }
    const columns=Object.keys(write),values=columns.map(column=>['shares','user_ids','policy_source'].includes(column)?JSON.stringify(write[column]):write[column]);
    const recordId=id??uuidv7();
    if(id){
      await m.query(`UPDATE ${definition.table} SET ${columns.map((column,i)=>`${column}=$${i+4}`).join(',')},updated_by=$3::text,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid`,[actor.tenantId,id,actor.userId,...values]);
    }else{
      await m.query(`INSERT INTO ${definition.table}(tenant_id,id,created_by,updated_by,${columns.join(',')}) VALUES($1,$2::uuid,$3::uuid,$3::text,${columns.map((_,i)=>`$${i+4}`).join(',')})`,[actor.tenantId,recordId,actor.userId,...values]);
    }
    if(code==='incident-severity-levels'&&!options.deferSeverityValidation)await this.validateSeverityIn(m,actor);
    const after=id?await this.rowIn(m,code,recordId,'update',actor):(await m.query(`SELECT * FROM ${definition.table} WHERE tenant_id=$1 AND id=$2::uuid`,[actor.tenantId,recordId]))[0];
    if(id)await this.rowIn(m,code,recordId,'read',actor);
    await this.auditIn(m,actor,code,recordId,id?'abnormal.basic.updated':'abnormal.basic.created',old,after,options.source);
    if(expenseCan(actor,code,'read')){
      const params:unknown[]=[actor.tenantId,recordId],scope=expenseBasicScope(actor,code,params,'read');
      if((await m.query(`SELECT record.id FROM ${definition.table} record WHERE record.tenant_id=$1 AND record.id=$2::uuid AND (${scope})`,params)).length)return expenseBasicCrop(actor,code,after);
    }
    return {id:after.id,version:after.version};
  }
  async validateSeverityIn(m:EntityManager,actor:ExpenseActor){
    assertSeverityCoverage(await m.query('SELECT * FROM incident_severity_levels WHERE tenant_id=$1 AND deleted_at IS NULL FOR SHARE',[actor.tenantId]));
  }
  async remove(code:string,id:string,version:unknown,key:unknown,actor:ExpenseActor){
    expenseAssert(actor,code,'delete');
    if(!Number.isInteger(version)||Number(version)<1)throw new BadRequestException('请提供有效记录版本');
    return this.transaction(actor,m=>this.receiptIn(m,actor,key,{code,id,version,action:'delete'},async()=>{
      await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`abnormal-expense-basic:${actor.tenantId}:${code}`]);
      const old=await this.rowIn(m,code,id,'delete',actor,version,true);
      const [eligibility]=await m.query(`SELECT (${expenseBasicDeletionSql(code)}) allowed FROM ${expenseBasicDefinition(code).table} record WHERE record.tenant_id=$1 AND record.id=$2::uuid`,[actor.tenantId,id]);
      if(eligibility?.allowed!==true)throw new ConflictException('记录已被引用或仍属必要启用配置，请停用或建立新版本');
      const softDelete=await m.query(`UPDATE ${expenseBasicDefinition(code).table} SET deleted_at=now(),updated_at=now(),updated_by=$3,version=version+1 WHERE tenant_id=$1 AND id=$2::uuid RETURNING *`,[actor.tenantId,id,actor.userId]);
      const after=Array.isArray(softDelete[0])?softDelete[0][0]:softDelete[0];
      if(code==='incident-severity-levels')await this.validateSeverityIn(m,actor);
      await this.auditIn(m,actor,code,id,'abnormal.basic.deleted',old,after);return {id,version:after.version};
    }));
  }
  private async workflowReferences(m:EntityManager,row:ExpenseRow,actor:ExpenseActor){
    const allowed=new Set(abnormalWorkflowRoleOptions.map(role=>role.value));
    if(!allowed.has(row.role_code))throw new BadRequestException('审批角色编码无效');
    if(row.department_id&&!(await m.query('SELECT id FROM organization_units WHERE id=$1::uuid AND enabled=true',[row.department_id])).length)throw new BadRequestException('对应部门不存在或已停用');
    if(row.user_ids.length&&(await m.query('SELECT id FROM users WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND (enabled=true OR $3::boolean=false)',[actor.tenantId,row.user_ids,row.is_enabled])).length!==row.user_ids.length)throw new BadRequestException('对应人员不存在、已停用或不属于当前租户');
    if(row.is_enabled){
      if((row.role_code.startsWith('RECEIVING_')||row.role_code.startsWith('DEPARTMENT_ROLE_'))&&!row.department_id)throw new BadRequestException('请配置真实对应部门');
      if(['GENERAL_MANAGER','ZHU_YONGYUAN','LIU_LIQIU','LIU_YIXIANG','CC_HUANG_KAILIANG','CC_JIANG_CAI_E','AI_ANALYST'].includes(row.role_code)&&row.user_ids.length!==1)throw new BadRequestException('固定审批/抄送角色必须唯一对应一名有效人员');
      if(['QUALITY_CENTER','PLANNING_CENTER','CUSTOMER_CENTER','MARKETING','FINANCE'].includes(row.role_code)&&!row.department_id)throw new BadRequestException('营销/财务角色必须对应真实部门');
    }
  }
}

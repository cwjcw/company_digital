import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { v7 as uuidv7 } from 'uuid';
import { extraLogisticsFields } from '@kdos/contracts';
import { ExtraLogisticsSalesQuery } from './extra-logistics-sales.query';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import { expenseDate, expenseText, expenseUuid } from './abnormal-expense-basics.domain';
import { expenseAdmin, type ExpenseActor, type ExpenseRow } from './abnormal-expense.policy';
import { expenseMoney } from './extra-logistics.domain';
import { LOGISTICS, logisticsAssert, logisticsCan, logisticsCrop, logisticsField, logisticsScope, logisticsWriteFields } from './extra-logistics.policy';

const editableStatuses=new Set(['DRAFT','AI_RETURNED','AI_FAILED','RETURNED']);
const jsonColumns=new Set(['item_codes','product_files','evidence_files','sop_files']);
const authoringFields=extraLogisticsFields.filter(f=>f.editable&&!['departments','personnel','stage_ids'].includes(f.key));
const businessDate=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
function object(value:unknown,keys:string[],label:string):ExpenseRow{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))throw new BadRequestException(`${label}包含无效字段`);return value as ExpenseRow;
}
function array(value:unknown,label:string,max=100):ExpenseRow[]{if(!Array.isArray(value)||value.length>max)throw new BadRequestException(`${label}格式无效或超过${max}行`);return value;}

/** One authoring command for web and future controlled imports. No AI or client
 * can set workflow state, historical counters or confirmed responsibility here. */
@Injectable()
export class ExtraLogisticsApplication {
  constructor(private readonly commands:AbnormalExpenseBasicsApplication,private readonly sales:ExtraLogisticsSalesQuery=new ExtraLogisticsSalesQuery()){}
  transaction<T>(actor:ExpenseActor,work:(m:EntityManager)=>Promise<T>){return this.commands.transaction(actor,work);}
  async rowIn(m:EntityManager,id:string,actor:ExpenseActor,action='read',version?:unknown,lock=false){
    logisticsAssert(actor,action);const params:unknown[]=[actor.tenantId,expenseUuid(id)],scope=logisticsScope(actor,params,action);
    const [row]=await m.query(`SELECT record.*,record.shipping_on::text shipping_on,record.initiated_on::text initiated_on,record.corrective_due_on::text corrective_due_on FROM extra_logistics_expenses record WHERE record.tenant_id=$1 AND record.id=$2::uuid AND (${scope})${lock?' FOR UPDATE':''}`,params);
    if(!row)throw new NotFoundException('异常单不存在或无权操作');
    if(version!==undefined&&(!Number.isInteger(version)||row.version!==version))throw new ConflictException('异常单已修改，请刷新后重试');return row as ExpenseRow;
  }
  async graphIn(m:EntityManager,row:ExpenseRow){
    const params=[row.tenant_id,row.id],dates:ExpenseRow={};for(const field of extraLogisticsFields.filter(field=>field.type==='date'))if(row[field.key] instanceof Date){const value=row[field.key] as Date;dates[field.key]=`${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`;}
    return {...row,...dates,departments:await m.query('SELECT id,primary_department_id,primary_department_name,secondary_department_id,secondary_department_name,leader_id,leader_name FROM extra_logistics_departments WHERE tenant_id=$1 AND expense_id=$2::uuid ORDER BY sort_order,id',params),personnel:await m.query('SELECT id,department_row_id,user_id,user_name,original_position,position,duties FROM extra_logistics_personnel WHERE tenant_id=$1 AND expense_id=$2::uuid ORDER BY sort_order,id',params),stage_ids:(await m.query('SELECT stage_id FROM extra_logistics_expense_stages WHERE tenant_id=$1 AND expense_id=$2::uuid ORDER BY stage_id',params)).map((r:ExpenseRow)=>r.stage_id)} as ExpenseRow;
  }
  async detail(id:string,actor:ExpenseActor):Promise<ExpenseRow>{return this.transaction(actor,async m=>{const row=await this.rowIn(m,id,actor),result=logisticsCrop(actor,await this.graphIn(m,row));return {...result,lifecycleActions:expenseAdmin(actor)&&!['DRAFT','VOID'].includes(row.status)?[...(row.status!=='WITHDRAWN'?['WITHDRAW']:[]),'VOID',...(row.status==='ARCHIVED'?['REJUDGE']:[])]:[],canResumeConfiguration:row.status==='CONFIG_ERROR'&&(expenseAdmin(actor)||actor.permissions.includes('abnormal-workflow-roles:*:update'))};});}
  private editable(row:ExpenseRow,actor:ExpenseActor){
    if(row.initiator_id!==actor.userId)throw new ForbiddenException('仅发起人可修改或提交本单原始信息');
    if(!editableStatuses.has(row.status))throw new ConflictException('当前状态不能修改原始信息，请按流程退回或撤销');
  }
  async save(id:string|null,body:ExpenseRow,key:unknown,actor:ExpenseActor,submit=false,noPersonnelAcknowledged=false):Promise<ExpenseRow>{
    logisticsAssert(actor,id?'update':'create');object(body,[...extraLogisticsFields.filter(f=>f.editable).map(f=>f.key),'expectedVersion'],'表单');
    return this.transaction(actor,async m=>{
      if(id)this.editable(await this.rowIn(m,id,actor,'update'),actor);
      const saved=await this.commands.receiptIn(m,actor,key,{resource:LOGISTICS,id,body,submit,noPersonnelAcknowledged},async()=>{
        const row=await this.saveIn(m,id,body,actor);
        return submit?this.submitIn(m,row,actor,noPersonnelAcknowledged):row;
      });
      if(!logisticsCan(actor))return {id:saved.id,version:saved.version};
      return {...logisticsCrop(actor,await this.graphIn(m,await this.rowIn(m,saved.id,actor))),...(saved.repeated?{repeated:true}:{})};
    });
  }
  private async userIn(m:EntityManager,id:unknown,actor:ExpenseActor){
    const [user]=await m.query("SELECT id,COALESCE(NULLIF(display_name,''),username) name,position,department_paths FROM users WHERE tenant_id=$1 AND id=$2::uuid AND enabled=true",[actor.tenantId,expenseUuid(id,'人员')]);
    if(!user)throw new BadRequestException('人员不存在、已停用或不属于当前租户');return user as ExpenseRow;
  }
  async organizationIn(m:EntityManager):Promise<ExpenseRow[]>{
    const units:ExpenseRow[]=await m.query('SELECT id,name,parent_id,level,enabled,leader_user_ids FROM organization_units'),byId=new Map(units.map(u=>[u.id,u]));
    return units.map(unit=>{const path:string[]=[],seen=new Set<string>();let at:ExpenseRow|undefined=unit;while(at&&!seen.has(at.id)){seen.add(at.id);path.unshift(at.name);at=byId.get(at.parent_id);}return {...unit,path,pathLabel:path.join(' / ')};});
  }
  async saveIn(m:EntityManager,id:string|null,body:ExpenseRow,actor:ExpenseActor,source:'web'|'import'='web'){
    logisticsAssert(actor,id?'update':'create');
    const {expectedVersion,...input}=body;logisticsWriteFields(actor,input,!id);
    if(id&&expectedVersion===undefined)throw new BadRequestException('请提供异常单版本');
    const old=id?await this.graphIn(m,await this.rowIn(m,id,actor,'update',expectedVersion,true)):null;
    if(id)await this.rowIn(m,id,actor,'read');
    if(old)this.editable(old,actor);
    const initiator=await this.userIn(m,actor.userId,actor),units=await this.organizationIn(m),own=units.filter(u=>u.enabled&&initiator.department_paths?.some((p:unknown)=>same(p,u.path)));
    const original:ExpenseRow=old??{id:uuidv7(),tenant_id:actor.tenantId,status:'DRAFT',content_version:0,initiator_id:actor.userId,initiator_name:initiator.name,initiated_on:businessDate(),quantity:0,item_codes:[],product_files:[],evidence_files:[],sop_files:[],departments:[],personnel:[],stage_ids:[],initiator_department_id:own.length===1?own[0].id:null,initiator_department_name:own.length===1?own[0].pathLabel:null};
    const next:ExpenseRow={...original,...input};
    for(const field of authoringFields){
      const value=next[field.key];
      if(['item_codes','product_files','evidence_files','sop_files'].includes(field.key))continue;
      if(field.type==='number'){
        if(field.key==='quantity'){if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0||value>2147483647)throw new BadRequestException('数量必须为有效非负整数');}
        else next[field.key]=value==null||value===''?null:expenseMoney(value,field.label);
      }else if(field.type==='department'||['sales_delivery_id','subcategory_id'].includes(field.key))next[field.key]=value==null||value===''?null:expenseUuid(value,field.label);
      else if(field.type==='date')next[field.key]=value==null||value===''?null:expenseDate(value,field.label);
      else{next[field.key]=expenseText(value,field.label,field.key==='description'?4000:field.key==='shop_name'||field.key==='supplier_name'?200:128);if(field.options&&next[field.key]!==null&&!field.options.some(o=>o.value===next[field.key]))throw new BadRequestException(`${field.label}选项无效`);}
    }
    next.item_codes=array(next.item_codes,'产品图号',200).map((code:unknown)=>expenseText(code,'产品图号',128,true));
    if(new Set(next.item_codes).size!==next.item_codes.length)throw new BadRequestException('产品图号重复');
    // Omission means follow the estimate. Explicitly supplying actual_amount is
    // a manual choice even when its numeric value happens to match the estimate.
    next.actual_amount_manually_changed=original.actual_amount_manually_changed===true||Object.hasOwn(input,'actual_amount');
    if(!next.actual_amount_manually_changed)next.actual_amount=next.estimated_amount;
    for(const key of ['initiator_department_id','receiving_department_id'])if(next[key]){
      const unit=units.find(u=>u.id===next[key]);if(!unit||!unit.enabled&&next[key]!==old?.[key])throw new BadRequestException('所选部门不存在或已停用');
      if(key==='initiator_department_id'&&next[key]!==old?.[key]&&!own.some(d=>d.id===next[key]))throw new BadRequestException('发起部门必须为本人真实所属部门');
      next[key.replace('_id','_name')]=next[key]===old?.[key]?old?.[key.replace('_id','_name')]:unit.pathLabel;
    }else next[key.replace('_id','_name')]=null;
    if(next.receiving_department_id&&next.receiving_department_id!==old?.receiving_department_id){
      const mapped=await m.query("SELECT id FROM abnormal_workflow_roles WHERE tenant_id=$1 AND role_code IN('RECEIVING_DIVISION_1','RECEIVING_DIVISION_2','RECEIVING_DIVISION_3','RECEIVING_DIVISION_4','RECEIVING_PURCHASING') AND is_enabled AND deleted_at IS NULL AND department_id=$2::uuid",[actor.tenantId,next.receiving_department_id]);
      if(mapped.length!==1)throw new BadRequestException('接单部门尚未完成唯一真实组织配置');
    }
    await this.orderReferencesIn(m,next,old,actor);
    if(next.subcategory_id&&(next.subcategory_id!==old?.subcategory_id||!id)){
      if(!(await m.query("SELECT id FROM abnormal_expense_categories WHERE tenant_id=$1 AND id=$2::uuid AND major_category_code='EXTRA_LOGISTICS' AND is_enabled AND deleted_at IS NULL",[actor.tenantId,next.subcategory_id])).length)throw new BadRequestException('请选择当前额外运杂费下的有效二级分类');
    }
    if(next.actual_amount!==null){
      const levels=await m.query('SELECT id FROM incident_severity_levels WHERE tenant_id=$1 AND is_enabled AND deleted_at IS NULL AND ($2::numeric>amount_min OR include_min AND $2::numeric=amount_min) AND (amount_max IS NULL OR $2::numeric<amount_max OR include_max AND $2::numeric=amount_max)',[actor.tenantId,next.actual_amount]);
      if(levels.length!==1)throw new ConflictException('事故级别配置存在缺失或重叠，请联系管理员');next.severity_level_id=levels[0].id;
    }else next.severity_level_id=null;
    for(const [field,purpose] of [['product_files','PRODUCT'],['evidence_files','EVIDENCE'],['sop_files','SOP']])next[field]=await this.attachmentsIn(m,next[field],purpose,next.id,actor);
    const children=await this.childrenIn(m,next,old,units,actor);next.departments=children.departments;next.personnel=children.personnel;
    next.stage_ids=array(next.stage_ids,'异常发生环节',50).map((value:unknown)=>expenseUuid(value,'异常发生环节'));
    if(new Set(next.stage_ids).size!==next.stage_ids.length)throw new BadRequestException('异常发生环节重复');
    for(const stage of next.stage_ids)if(!original.stage_ids.includes(stage)&&!(await m.query('SELECT id FROM abnormal_occurrence_stages WHERE tenant_id=$1 AND id=$2::uuid AND is_enabled AND deleted_at IS NULL',[actor.tenantId,stage])).length)throw new BadRequestException('异常发生环节不存在或已停用');
    const columns=[...authoringFields.map(f=>f.key),'initiator_department_name','receiving_department_name','severity_level_id','actual_amount_manually_changed',...(next.sales_delivery_id||old?.sales_delivery_id?['sales_delivery_label','sales_delivery_snapshot']:[])];
    const values=columns.map(column=>jsonColumns.has(column)||column==='sales_delivery_snapshot'?JSON.stringify(next[column]??null):next[column]??null);
    if(id)await m.query(`UPDATE extra_logistics_expenses SET ${columns.map((column,i)=>`${column}=$${i+4}`).join(',')},updated_by=$3::text,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid`,[actor.tenantId,next.id,actor.userId,...values]);
    else await m.query(`INSERT INTO extra_logistics_expenses(tenant_id,id,initiator_id,created_by,updated_by,initiator_name,initiated_on,${columns.join(',')}) VALUES($1,$2::uuid,$3::uuid,$3::uuid,$3::text,$4,$5,${columns.map((_,i)=>`$${i+6}`).join(',')})`,[actor.tenantId,next.id,actor.userId,next.initiator_name,next.initiated_on,...values]);
    await this.persistChildrenIn(m,next,actor);
    const after=await this.graphIn(m,await this.rowIn(m,next.id,actor,id?'update':'create'));
    await this.commands.auditIn(m,actor,LOGISTICS,next.id,id?'extra_logistics.updated':'extra_logistics.created',old,after,source);return after;
  }
  private async attachmentsIn(m:EntityManager,input:unknown,purpose:string,expenseId:string,actor:ExpenseActor){
    const values=array(input,'附件',50),ids=values.map(v=>expenseUuid(typeof v==='string'?v:object(v,['id','name'],'附件').id,'附件'));
    if(new Set(ids).size!==ids.length)throw new BadRequestException('附件重复');const result:ExpenseRow[]=[];
    for(const id of ids){const [file]=await m.query('SELECT id,name,expense_id,created_by FROM extra_logistics_attachments WHERE tenant_id=$1 AND id=$2::uuid AND purpose=$3 FOR UPDATE',[actor.tenantId,id,purpose]);
      if(!file||file.expense_id&&file.expense_id!==expenseId||!file.expense_id&&file.created_by!==actor.userId)throw new ForbiddenException('附件不存在或不属于当前异常单');result.push({id:file.id,name:file.name});}
    return result;
  }
  private async orderReferencesIn(m:EntityManager,next:ExpenseRow,old:ExpenseRow|null,actor:ExpenseActor){
    if(next.order_number||next.item_codes.length){
      if(!next.customer_code||!next.order_number)throw new BadRequestException('请先选择客户及对应销售订单');
      const lines:ExpenseRow[]=await m.query('SELECT item_code FROM mps_order_allocations WHERE tenant_id=$1 AND customer_code=$2 AND order_number=$3',[actor.tenantId,next.customer_code,next.order_number]);
      if(!lines.length||next.item_codes.some((code:string)=>!lines.some(line=>line.item_code===code)))throw new BadRequestException('客户、订单及图号必须对应订单分配中的真实记录');
    }
    if(next.sales_delivery_id){
      const changed=next.sales_delivery_id!==old?.sales_delivery_id;
      const selected=await this.sales.currentIn(m,next.sales_delivery_id,next,actor,changed);
      if(changed){
        next.sales_delivery_label=selected.label;next.sales_delivery_snapshot=selected;
        if(logisticsField(actor,'shipping_on','update')&&(!old||logisticsField(actor,'shipping_on'))){
          if(selected.shippingOn)next.shipping_on=selected.shippingOn;
          else if(old?.sales_delivery_snapshot?.shippingOn&&next.shipping_on===old.shipping_on)next.shipping_on=null;
        }
      }
    }else{next.sales_delivery_label=null;next.sales_delivery_snapshot=null;if(old?.sales_delivery_snapshot?.shippingOn&&next.shipping_on===old.shipping_on&&logisticsField(actor,'shipping_on','update')&&logisticsField(actor,'shipping_on'))next.shipping_on=null;}
  }
  private async childrenIn(m:EntityManager,next:ExpenseRow,old:ExpenseRow|null,units:ExpenseRow[],actor:ExpenseActor){
    const oldDepartments:ExpenseRow[]=old?.departments??[],oldPersonnel:ExpenseRow[]=old?.personnel??[],newRefs=new Map<string,string>();
    const departments:ExpenseRow[]=[];
    for(const raw of array(next.departments,'责任部门',50)){
      const row=object(raw,['id','client_key','primary_department_id','primary_department_name','secondary_department_id','secondary_department_name','leader_id','leader_name'],'责任部门');
      const previous=row.id?oldDepartments.find(d=>d.id===expenseUuid(row.id)):null;if(row.id&&!previous)throw new BadRequestException('责任部门行不属于本单');
      const id=previous?.id??uuidv7();if(row.client_key){if(typeof row.client_key!=='string'||row.client_key.length>100||newRefs.has(row.client_key))throw new BadRequestException('新增部门行标识无效或重复');newRefs.set(row.client_key,id);}
      const result:ExpenseRow={id};
      for(const key of ['primary_department_id','secondary_department_id']){
        result[key]=row[key]?expenseUuid(row[key],'责任部门'):null;
        const unit=units.find(u=>u.id===result[key]);if(result[key]&&(!unit||!unit.enabled&&result[key]!==previous?.[key]))throw new BadRequestException('责任部门不存在或已停用');
        result[key.replace('_id','_name')]=result[key]===previous?.[key]?previous?.[key.replace('_id','_name')]??null:unit?.pathLabel??null;
      }
      const primary=units.find(u=>u.id===result.primary_department_id),secondary=units.find(u=>u.id===result.secondary_department_id);
      if(primary&&primary.level!==2)throw new BadRequestException('一级责任部门必须为公司一级部门');
      if(secondary&&secondary.parent_id!==primary?.id)throw new BadRequestException('二级责任部门必须属于所选一级部门');
      result.leader_id=row.leader_id?expenseUuid(row.leader_id,'部门负责人'):null;
      if(result.leader_id===previous?.leader_id)result.leader_name=previous?.leader_name??null;
      else result.leader_name=result.leader_id?(await this.userIn(m,result.leader_id,actor)).name:null;
      departments.push(result);
    }
    if(new Set(departments.map(r=>r.id)).size!==departments.length)throw new BadRequestException('责任部门行重复');
    const personnel:ExpenseRow[]=[];
    for(const raw of array(next.personnel,'责任人员',100)){
      const row=object(raw,['id','department_row_id','user_id','user_name','original_position','position','duties'],'责任人员');
      const previous=row.id?oldPersonnel.find(p=>p.id===expenseUuid(row.id)):null;if(row.id&&!previous)throw new BadRequestException('责任人员行不属于本单');
      const departmentId=newRefs.get(row.department_row_id)??row.department_row_id;
      if(!departments.some(d=>d.id===departmentId))throw new BadRequestException('责任人员必须关联本单有效责任部门行，请先调整关联再移除部门');
      const userId=row.user_id?expenseUuid(row.user_id,'责任人员'):null,user=userId&&userId!==previous?.user_id?await this.userIn(m,userId,actor):null;
      personnel.push({id:previous?.id??uuidv7(),department_row_id:departmentId,user_id:userId,user_name:userId===previous?.user_id?previous?.user_name??null:user?.name??null,original_position:userId===previous?.user_id?previous?.original_position??null:user?.position??null,position:expenseText(row.position,'责任人员岗位',200),duties:expenseText(row.duties,'职责',4000)});
    }
    if(new Set(personnel.map(r=>r.id)).size!==personnel.length)throw new BadRequestException('责任人员行重复');
    if(old&&(oldDepartments.some(row=>!departments.some(d=>d.id===row.id))||oldPersonnel.some(row=>!personnel.some(p=>p.id===row.id))))await this.rowIn(m,old.id,actor,'delete');
    return {departments,personnel};
  }
  private async persistChildrenIn(m:EntityManager,next:ExpenseRow,actor:ExpenseActor){
    const params=[actor.tenantId,next.id];
    await m.query('DELETE FROM extra_logistics_personnel WHERE tenant_id=$1 AND expense_id=$2::uuid AND NOT(id=ANY($3::uuid[]))',[...params,next.personnel.map((p:ExpenseRow)=>p.id)]);
    await m.query('DELETE FROM extra_logistics_departments WHERE tenant_id=$1 AND expense_id=$2::uuid AND NOT(id=ANY($3::uuid[]))',[...params,next.departments.map((d:ExpenseRow)=>d.id)]);
    for(const [table,records,keys] of [['extra_logistics_departments',next.departments,['primary_department_id','primary_department_name','secondary_department_id','secondary_department_name','leader_id','leader_name']],['extra_logistics_personnel',next.personnel,['department_row_id','user_id','user_name','original_position','position','duties']]] as const){
      for(const [index,row] of (records as ExpenseRow[]).entries())await m.query(`INSERT INTO ${table}(tenant_id,expense_id,id,sort_order,${keys.join(',')}) VALUES($1,$2::uuid,$3::uuid,$4,${keys.map((_,i)=>`$${i+5}`).join(',')}) ON CONFLICT(id) DO UPDATE SET sort_order=excluded.sort_order,${keys.map(key=>`${key}=excluded.${key}`).join(',')},updated_at=now(),version=${table}.version+1 WHERE ${table}.tenant_id=excluded.tenant_id AND ${table}.expense_id=excluded.expense_id`,[...params,row.id,index,...keys.map(key=>row[key])]);
    }
    await m.query('DELETE FROM extra_logistics_expense_stages WHERE tenant_id=$1 AND expense_id=$2::uuid AND NOT(stage_id=ANY($3::uuid[]))',[...params,next.stage_ids]);
    for(const stage of next.stage_ids)await m.query('INSERT INTO extra_logistics_expense_stages(tenant_id,expense_id,stage_id) VALUES($1,$2::uuid,$3::uuid) ON CONFLICT DO NOTHING',[...params,stage]);
    const fileIds=['product_files','evidence_files','sop_files'].flatMap(field=>next[field].map((f:ExpenseRow)=>f.id));
    if(fileIds.length)await m.query('UPDATE extra_logistics_attachments SET expense_id=$2::uuid WHERE tenant_id=$1 AND id=ANY($3::uuid[])',[...params,fileIds]);
  }
  private async submitIn(m:EntityManager,row:ExpenseRow,actor:ExpenseActor,noPersonnelAcknowledged:boolean){
    if(row.sales_delivery_id)await this.sales.currentIn(m,row.sales_delivery_id,row,actor,false);
    const required=['initiator_department_id','receiving_department_id','customer_code','order_number','description','subcategory_id'];
    for(const key of required)if(!row[key])throw new BadRequestException(`请完善${extraLogisticsFields.find(f=>f.key===key)?.label??key}`);
    if(!row.item_codes.length||!row.stage_ids.length||!row.departments.length||row.actual_amount==null||row.estimated_amount==null)throw new BadRequestException('请完善产品图号、发生环节、责任部门及预估/实际金额');
    if(row.departments.some((d:ExpenseRow)=>!d.primary_department_id||!d.leader_id)||row.personnel.some((p:ExpenseRow)=>!p.user_id||!p.position))throw new BadRequestException('请完善部门负责人及所填人员的身份和岗位');
    if(!row.personnel.length&&noPersonnelAcknowledged!==true)throw new BadRequestException('未填写责任人员，请选择返回填写或明确继续提交');
    for(const department of row.departments)await this.userIn(m,department.leader_id,actor);
    for(const person of row.personnel)await this.userIn(m,person.user_id,actor);
    let documentNo=row.document_no;
    if(!documentNo){const date=businessDate(),[counter]=await m.query(`INSERT INTO extra_logistics_daily_counters(tenant_id,business_date,last_number) VALUES($1,$2::date,1) ON CONFLICT(tenant_id,business_date) DO UPDATE SET last_number=extra_logistics_daily_counters.last_number+1 WHERE extra_logistics_daily_counters.last_number<999 RETURNING last_number`,[actor.tenantId,date]);if(!counter)throw new ConflictException('当日异常单号已达999条上限，请联系管理员');documentNo=`YCWL${date.replace(/-/g,'')}${String(counter.last_number).padStart(3,'0')}`;}
    await m.query("UPDATE extra_logistics_expenses SET status='AI_PENDING',document_no=$3,content_version=content_version+1,no_personnel_acknowledged=$4,submitted_at=now(),requires_manual_review=false,manual_review_reason=NULL,current_stage=NULL,workflow_instance_id=NULL,workflow_definition_snapshot=NULL,latest_ai_run_id=NULL,company_ratio=NULL,department_ratio=NULL,personnel_ratio=NULL,third_party_ratio=NULL,company_amount=NULL,department_amount=NULL,personnel_amount=NULL,third_party_amount=NULL,incident_nature=NULL,reasoning=NULL,corrective_action=NULL,corrective_due_on=NULL,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid",[actor.tenantId,row.id,documentNo,noPersonnelAcknowledged]);
    const [after]=await m.query('SELECT * FROM extra_logistics_expenses WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,row.id]);
    await m.query("INSERT INTO extra_logistics_ai_jobs(tenant_id,expense_id,content_version,requested_by,status) VALUES($1,$2::uuid,$3,$4::uuid,'QUEUED')",[actor.tenantId,row.id,after.content_version,actor.userId]);
    await this.commands.auditIn(m,actor,LOGISTICS,row.id,'extra_logistics.submitted',row,after);return after;
  }
  async remove(id:string,version:number,key:unknown,actor:ExpenseActor){
    logisticsAssert(actor,'delete');return this.transaction(actor,m=>this.commands.receiptIn(m,actor,key,{resource:LOGISTICS,id,version,action:'delete'},async()=>{
      const row=await this.rowIn(m,id,actor,'delete',version,true);if(row.status!=='DRAFT')throw new ConflictException('仅草稿可删除；已提交单据应走撤销或改判流程');
      await m.query('UPDATE extra_logistics_expenses SET deleted_at=now(),updated_at=now(),updated_by=$3::text,version=version+1 WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,id,actor.userId]);
      await this.commands.auditIn(m,actor,LOGISTICS,id,'extra_logistics.deleted',row,{...row,deleted:true});return {id,version:row.version+1};
    }));
  }
}

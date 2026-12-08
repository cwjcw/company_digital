import { BadRequestException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { v7 as uuidv7 } from 'uuid';
import { configuredExpenseAdmin } from './extra-logistics-ai.configuration';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import type { ExpenseRow } from './abnormal-expense.policy';
const departmentDefaults=[
  ...['一','二','三','四'].map((number,index)=>({role_code:`RECEIVING_DIVISION_${index+1}`,path:['凯南',`事业${number}部`]})),
  {role_code:'RECEIVING_PURCHASING',path:['凯南','计划中心','采购部']},
  {role_code:'MARKETING',path:['凯南','营销中心']},
  {role_code:'FINANCE',path:['凯南','财务中心']}
];
const memberDefaults=[['ZHU_YONGYUAN','朱永远'],['LIU_LIQIU','刘丽秋'],['LIU_YIXIANG','刘义响'],['CC_HUANG_KAILIANG','黄开亮'],['CC_JIANG_CAI_E','蒋彩娥']] as const;
/** Controlled initial mapping only. Runtime authorization never matches names.
 * Whole-path matching disambiguates the two real 营销中心 organization nodes.
 * Existing enabled/disabled configurations are retained without replacement. */
export class ExtraLogisticsRoleInitialization {
  constructor(private readonly db:DataSource,private readonly basics:AbnormalExpenseBasicsApplication){}
  async initialize(tenantId:string,username:string,apply=false){
    const actor=await configuredExpenseAdmin(this.db,tenantId,username);
    return this.basics.transaction(actor,async m=>{
      await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`abnormal-expense-basic:${tenantId}:abnormal-workflow-roles`]);
      const existing:ExpenseRow[]=await m.query('SELECT role_code FROM abnormal_workflow_roles WHERE tenant_id=$1 AND deleted_at IS NULL',[tenantId]);
      const retained=new Set(existing.map(role=>role.role_code)),plan:ExpenseRow[]=[],warnings:string[]=[];
      const units:ExpenseRow[]=await m.query(`WITH RECURSIVE tree AS(
        SELECT id,name,parent_id,enabled,leader_user_ids,ARRAY[name::text] path FROM organization_units WHERE parent_id IS NULL
        UNION ALL SELECT child.id,child.name,child.parent_id,child.enabled,child.leader_user_ids,parent.path||child.name::text FROM organization_units child JOIN tree parent ON child.parent_id=parent.id
      ) SELECT id,path,enabled,leader_user_ids FROM tree`);
      for(const mapping of departmentDefaults){
        if(retained.has(mapping.role_code))continue;
        const matches=units.filter(unit=>unit.enabled&&JSON.stringify(unit.path)===JSON.stringify(mapping.path));
        if(matches.length!==1)throw new BadRequestException('WORKFLOW_DEFAULT_ORGANIZATION_AMBIGUOUS');
        const unit=matches[0],leaders=await m.query('SELECT id FROM users WHERE tenant_id=$1 AND enabled AND id=ANY($2::uuid[])',[tenantId,unit.leader_user_ids]);
        if(['MARKETING','FINANCE'].includes(mapping.role_code)&&leaders.length!==1)throw new BadRequestException('WORKFLOW_DEFAULT_LEADER_UNAVAILABLE');
        if(!leaders.length)warnings.push(`${mapping.role_code}:ORGANIZATION_LEADER_NOT_CONFIGURED`);
        plan.push({role_code:mapping.role_code,department_id:unit.id,user_ids:[],is_enabled:true});
      }
      for(const [role_code,name] of memberDefaults){
        if(retained.has(role_code))continue;
        const people=await m.query('SELECT id FROM users WHERE tenant_id=$1 AND display_name=$2 AND enabled',[tenantId,name]);
        if(people.length!==1)throw new BadRequestException('WORKFLOW_DEFAULT_MEMBER_AMBIGUOUS');
        plan.push({role_code,user_ids:[people[0].id],is_enabled:true});
      }
      // Validate the complete plan before any mutation; the canonical command
      // still rechecks references, fields, versions and audit in this transaction.
      if(apply&&plan.length)await this.basics.receiptIn(m,actor,uuidv7(),{action:'initialize_workflow_roles',plan},async()=>{
        for(const row of plan)await this.basics.saveIn(m,'abnormal-workflow-roles',null,row,actor,{source:'api'});
        return {id:actor.userId,version:1};
      });
      const known=[...departmentDefaults.map(mapping=>mapping.role_code),...memberDefaults.map(([code])=>code)];
      return {mode:apply?'APPLY':'PLAN',created:apply?plan.length:0,pending:apply?0:plan.length,retained:known.filter(code=>retained.has(code)).length,warnings};
    });
  }
}

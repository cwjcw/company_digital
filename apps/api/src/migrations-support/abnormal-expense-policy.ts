import type { QueryRunner } from 'typeorm';
import { abnormalDepartmentRuleSeeds, abnormalJudgmentFactors, abnormalMajorCategories, abnormalNatureRules, abnormalOccurrenceStages, abnormalPersonnelAdjustment, abnormalPersonnelLimit, abnormalPersonnelReferences, abnormalPolicySource, abnormalSeverityBands } from '@kdos/contracts';

/** Explicit initialized policy, not an AI-produced policy or runtime name match. */
export async function initializeAbnormalExpensePolicy(r:Pick<QueryRunner,'query'>,tenant:string){
  await r.query("SELECT set_config('app.tenant_id',$1,true)",[tenant]);
  const policy=JSON.stringify(abnormalPolicySource);
  await r.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`abnormal-policy-initialize:${tenant}`]);
  const preserved=async(table:string,key:string,value:string)=>(await r.query(`SELECT 1 FROM ${table} WHERE tenant_id=$1 AND ${key}=$2 LIMIT 1`,[tenant,value])).length>0;
  for(const category of abnormalMajorCategories){
    await r.query('INSERT INTO abnormal_major_categories(tenant_id,code,name) VALUES($1,$2,$3) ON CONFLICT(tenant_id,code) DO NOTHING',[tenant,category.code,category.name]);
    // Frozen legacy catalog migration only. Applications subsequently use code.
    await r.query('UPDATE abnormal_expense_categories SET major_category_code=$2 WHERE tenant_id=$1 AND major_category=$3 AND major_category_code IS NULL',[tenant,category.code,category.name]);
  }
  for(const band of abnormalSeverityBands){
    const name=band.name.replace(/事故$/,'');
    const existing=await r.query('SELECT * FROM incident_severity_levels WHERE tenant_id=$1 AND severity_name=$2 AND deleted_at IS NULL FOR UPDATE',[tenant,name]);
    if(existing.length>1)throw Error('ABNORMAL_SEVERITY_AMBIGUOUS_EXISTING_CONFIGURATION');
    if(existing.length){
      const before=existing[0];
      const matches=String(before.amount_min)===band.lower&&(band.upper===null?before.amount_max===null:String(before.amount_max)===band.upper)&&before.include_min===band.includeLower&&before.include_max===band.includeUpper;
      // The only observed legacy discontinuity is 10000.10–50000.00. V5.1
      // explicitly replaces it with 10000<X<=50000; preserve ID and audit it.
      const knownLegacy=band.code==='SERIOUS'&&String(before.amount_min)==='10000.10'&&String(before.amount_max)==='50000.00'&&before.include_min===true&&before.include_max===true;
      if(!matches&&!knownLegacy)throw Error('ABNORMAL_SEVERITY_EXISTING_CONFIGURATION_REQUIRES_REVIEW');
      if(knownLegacy){
        const changed=await r.query("UPDATE incident_severity_levels SET amount_min=$3,amount_max=$4,include_min=$5,include_max=$6,policy_reference=$7,policy_source=$8::jsonb,updated_at=now(),updated_by='abnormal-v51-initialization',version=version+1 WHERE tenant_id=$1 AND id=$2 RETURNING *",[tenant,before.id,band.lower,band.upper,band.includeLower,band.includeUpper,band.source,policy]);
        const after=Array.isArray(changed[0])?changed[0][0]:changed[0];
        await r.query(`INSERT INTO audit_logs(tenant_id,actor_name,resource,record_id,action,before_json,after_json,request_id,source,updated_by) VALUES($1,'系统迁移','incident-severity-levels',$2,'abnormal.v51.severity_boundary_migrated',$3::jsonb,$4::jsonb,'migration:AbnormalExpenseFoundation1796622060000','api','migration')`,[tenant,before.id,JSON.stringify(before),JSON.stringify(after)]);
      }else if(!before.policy_reference){
        await r.query('UPDATE incident_severity_levels SET policy_reference=$3,policy_source=$4::jsonb WHERE tenant_id=$1 AND id=$2',[tenant,before.id,band.source,policy]);
      }
    }else{
      await r.query('INSERT INTO incident_severity_levels(tenant_id,severity_name,amount_min,amount_max,include_min,include_max,policy_reference,policy_source) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)',[tenant,name,band.lower,band.upper,band.includeLower,band.includeUpper,band.source,policy]);
    }
  }
  for(const rule of abnormalNatureRules)if(!await preserved('abnormal_cost_bearing_rules','rule_code',rule.code))await r.query(`INSERT INTO abnormal_cost_bearing_rules(tenant_id,rule_code,rule_name,conditions,policy_description,company_bearing_ratio,third_party_rule,policy_reference,policy_number,policy_version,policy_clause,policy_source)
    VALUES($1,$2,$3,$4,$4,$5,$6,$7,$8,$9,$10,$11::jsonb) ON CONFLICT(tenant_id,rule_code) WHERE deleted_at IS NULL AND rule_code IS NOT NULL DO NOTHING`,[tenant,rule.code,rule.name,rule.conditions,rule.companyRatio,rule.thirdPartyRule,`${abnormalPolicySource.documentNo} v${abnormalPolicySource.version} 第${rule.clause}条`,abnormalPolicySource.documentNo,abnormalPolicySource.version,rule.clause,policy]);
  for(const rule of abnormalDepartmentRuleSeeds)if(!await preserved('abnormal_department_responsibility_rules','rule_code',rule.code))await r.query(`INSERT INTO abnormal_department_responsibility_rules(tenant_id,rule_code,accident_type,conditions,policy_description,split_mode,shares,policy_number,policy_version,policy_clause,policy_source) VALUES($1,$2,$3,$4,$4,$5,$6::jsonb,$7,$8,$9,$10::jsonb) ON CONFLICT(tenant_id,rule_code) WHERE deleted_at IS NULL DO NOTHING`,[tenant,rule.code,rule.accidentType,rule.conditions,rule.splitMode,JSON.stringify(rule.shares),abnormalPolicySource.documentNo,abnormalPolicySource.version,rule.clause,policy]);
  for(const rule of abnormalPersonnelReferences)if(!await preserved('abnormal_personnel_responsibility_rules','role_code',rule.code))await r.query(`INSERT INTO abnormal_personnel_responsibility_rules(tenant_id,role_code,role_name,general_ratio,serious_ratio,major_ratio,catastrophic_ratio,adjustment_rule,limit_rule,policy_version,policy_clause,policy_source) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'8 / 8.1',$11::jsonb) ON CONFLICT(tenant_id,role_code) WHERE deleted_at IS NULL DO NOTHING`,[tenant,rule.code,rule.name,rule.general,rule.serious,rule.major,rule.catastrophic,abnormalPersonnelAdjustment,abnormalPersonnelLimit,abnormalPolicySource.version,policy]);
  for(const rule of abnormalJudgmentFactors)if(!await preserved('abnormal_judgment_factors','rule_code',rule.code))await r.query(`INSERT INTO abnormal_judgment_factors(tenant_id,rule_code,factor_name,conditions,principle,required_evidence,origin,rule_version) VALUES($1,$2,$3,$4,$5,$6,$7,'V5.1') ON CONFLICT(tenant_id,rule_code) WHERE deleted_at IS NULL DO NOTHING`,[tenant,rule.code,rule.name,rule.condition,rule.principle,rule.evidence,rule.origin]);
  for(const stage of abnormalOccurrenceStages)if(!await preserved('abnormal_occurrence_stages','stage_code',stage.code))await r.query('INSERT INTO abnormal_occurrence_stages(tenant_id,stage_code,stage_name,sort_order) VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,stage_code) WHERE deleted_at IS NULL DO NOTHING',[tenant,stage.code,stage.name,stage.sortOrder]);
}

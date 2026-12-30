import {ManualReviewBook} from './manual-expense-review';
import {ClassifiedPreviewController} from './classified.preview.controller';
import {ExpenseHistoryRun1798300000000} from '../../migrations/1798300000000-ExpenseHistoryRun';
import {historyBatch,scopeHistory} from './history-run.application';
import {supportIn} from './expense-support.query';
import { approvedCases } from './classified.casebook';
import { SystemFilterSourceProvider } from '../../common/filtering/system-filter-sources';
import { expenseProductionEvidence } from '../master-plan-system/expense-production.query';
import { AdminApplicationService } from '../admin/admin-application.service';
import { resolveDepartmentApprover } from '../organization-directory/department-approval-resolver';
import { ClassifiedQuery } from './classified.query';
import { ClassifiedAiJobs, ClassifiedAiQuery } from './classified.ai';
import { aiReadActor } from './extra-logistics-ai.authorization';
import { ClassifiedExpense1797206460000 } from '../../migrations/1797206460000-ClassifiedExpense';
import { AbnormalExpenseTestMode1797400800000 } from '../../migrations/1797400800000-AbnormalExpenseTestMode';
import { ClassifiedApplication } from './classified.application';
import { OrganizationGovernance1797292800000 } from '../../migrations/1797292800000-OrganizationGovernance';
import { DepartmentApprover1797206400000 } from '../../migrations/1797206400000-DepartmentApprover';
import { LegacyAbnormalCostReadonly1796622300000 } from '../../migrations/1796622300000-LegacyAbnormalCostReadonly';
import { AbnormalCostApplicationService } from '../abnormal-cost/abnormal-cost.application.service';
import { ExtraLogisticsRoleInitialization } from './extra-logistics-role-initialization';
import { ExtraLogisticsAiConfiguration } from './extra-logistics-ai.configuration';
import { ExtraLogisticsScheduledCommands } from './extra-logistics-scheduled.commands';
import { KDOS_SYSTEM_TASK_USER_ID } from '../../common/system-job-identity';
import { AbnormalRuntimeFailureNotification1796622240000 } from '../../migrations/1796622240000-AbnormalRuntimeFailureNotification';
import { AbnormalRuntimeRecoveryNotification1797426000000 } from '../../migrations/1797426000000-AbnormalRuntimeRecoveryNotification';
import { ExtraLogisticsArchiveQuery } from './extra-logistics-archive.query';
import { ErpOrderSyncStaging1722920036000 } from '../../migrations/1722920036000-ErpOrderSyncStaging';
import { ErpSyncScaleAndOutbox1722920037000 } from '../../migrations/1722920037000-ErpSyncScaleAndOutbox';
import { SalesDeliveryProjection1796622180000 } from '../../migrations/1796622180000-SalesDeliveryProjection';
import { SalesDeliverySyncApplication } from '../../data-operations/order-sync/sales-delivery-sync.application';
import { SalesDeliverySyncRepository } from '../../data-operations/order-sync/sales-delivery-sync.repository';
import { OrderSyncApplicationService } from '../../data-operations/order-sync/order-sync.application.service';
import { OrderSyncRepository } from '../../data-operations/order-sync/order-sync.repository';
import { FormalProjectionRepository } from '../../data-operations/order-sync/formal-projection.repository';
import { canonicalSalesDelivery } from '../../integrations/sales-deliveries/sales-delivery.facts';
import { ExtraLogisticsSalesQuery } from './extra-logistics-sales.query';
import { extraLogisticsArchiveFields, salesDeliveryFields } from '@kdos/contracts';
import { ExtraLogisticsSpreadsheet } from './extra-logistics.spreadsheet';
import { spawn } from 'node:child_process';
import { ExtraLogisticsAiResultQuery } from './extra-logistics-ai.result-query';
import { ExtraLogisticsAiRuntime } from './extra-logistics-ai.runtime';
import { ExtraLogisticsLifecycle } from './extra-logistics.lifecycle';
import { ExtraLogisticsApprovalQuery } from './extra-logistics-approval.query';
import { extraLogisticsApprovalFields } from '@kdos/contracts';
import { NotificationInfrastructure1722920067000 } from '../../migrations/1722920067000-NotificationInfrastructure';
import { NotificationRoutingAndRecipientDeliveries1722920068000 } from '../../migrations/1722920068000-NotificationRoutingAndRecipientDeliveries';
import { NotificationCenterAdministration1722920069000 } from '../../migrations/1722920069000-NotificationCenterAdministration';
import { NotificationTestModeDelivery1722920070000 } from '../../migrations/1722920070000-NotificationTestModeDelivery';
import { NotificationProductionCutover1722920081000 } from '../../migrations/1722920081000-NotificationProductionCutover';
import { OrderAllocationImportNotifications1722920092000 } from '../../migrations/1722920092000-OrderAllocationImportNotifications';
import { NotificationGroupWebhookRouting1722920113000 } from '../../migrations/1722920113000-NotificationGroupWebhookRouting';
import { NotificationService } from '../notifications/notification.service';
import { ExtraLogisticsNotifications } from './extra-logistics.notifications';
import { ExtraLogisticsApprovalApplication } from './extra-logistics-approval.application';
import { ExtraLogisticsWorkflow } from './extra-logistics.workflow';
import { DataSource, type QueryRunner } from 'typeorm';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import Decimal from 'decimal.js';
import ExcelJS from 'exceljs';
import { ExtraLogisticsApplication } from './extra-logistics.application';
import { ExtraLogisticsQuery } from './extra-logistics.query';
import { ExtraLogisticsAiQuery } from './extra-logistics-ai.query';
import { ResponsibilityHistoryQuery } from '../abnormal-responsibility/responsibility-history.query';
import { ExtraLogisticsFiles } from './extra-logistics.files';
import { ExtraLogisticsAiJobs } from './extra-logistics-ai.jobs';
import { ExtraLogisticsEvidenceJobs } from './extra-logistics.evidence';
import { ExtraLogisticsResponsibility } from './extra-logistics.responsibility';
import { ExtraLogisticsAiAnalyzer, logisticsAiInstructions } from './extra-logistics-ai.analyzer';
import { AiCallError } from '../../integrations/ai/ai-model.client';
import type { LogisticsAiOutput } from '@kdos/contracts';
import { AbnormalExpenseBasicsSpreadsheet } from './abnormal-expense-basics.spreadsheet';
import { AbnormalCost1722920132000 } from '../../migrations/1722920132000-AbnormalCost';
import { AbnormalCostOrders1722920137000 } from '../../migrations/1722920137000-AbnormalCostOrders';
import { AbnormalCostP01722920141000 } from '../../migrations/1722920141000-AbnormalCostP0';
import { AbnormalResponsibilityHistory1796622000000 } from '../../migrations/1796622000000-AbnormalResponsibilityHistory';
import { AbnormalExpenseFoundation1796622060000 } from '../../migrations/1796622060000-AbnormalExpenseFoundation';
import { initializeAbnormalExpensePolicy } from '../../migrations-support/abnormal-expense-policy';
import { ExtraLogisticsExpenses1796622120000 } from '../../migrations/1796622120000-ExtraLogisticsExpenses';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import type { ExpenseActor, ExpenseRow } from './abnormal-expense.policy';
import { AbnormalExpenseBasicsFilterSource } from './abnormal-expense-basics.filter-source';
import { TableFilterRegistry } from '../../common/filtering/table-filter.registry';
import { TableFilterController } from '../../common/filtering/table-filter.controller';
import { FieldCandidateService } from '../../common/filtering/field-candidate.service';
const socket=process.env.ABNORMAL_V51_TEST_PG_SOCKET;
(socket?describe:describe.skip)('V5.1 formal policy initialization on isolated PostgreSQL',()=>{
  let db:DataSource,app:AbnormalExpenseBasicsApplication,rows:TableFilterController,xlsx:AbnormalExpenseBasicsSpreadsheet,logistics:ExtraLogisticsApplication,logisticsQuery:ExtraLogisticsQuery;const schema=`abnormal_policy_${randomUUID().replace(/-/g,'')}`,tenant='POLICY_SYNTHETIC',user=randomUUID(),oldGeneral=randomUUID(),oldSerious=randomUUID();
  const actor:ExpenseActor={tenantId:tenant,userId:user,permissions:['*'],isSystemAdmin:true,displayName:'合成管理员'};
  beforeAll(async()=>{
    if(!socket||!socket.startsWith(path.resolve(__dirname,'../../../../../test/abnormal-v51')+path.sep)||!socket.endsWith('/pg_socket'))throw Error('Requires dedicated isolated V5.1 Unix socket');
    db=new DataSource({type:'postgres',host:socket,username:'postgres',database:'postgres',extra:{options:`-c search_path=${schema},public`}});await db.initialize();await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`CREATE TABLE users(id uuid PRIMARY KEY,username text,display_name text,position text,wechat_user_id text,department_paths jsonb DEFAULT '[]',enabled boolean DEFAULT true);CREATE TABLE organization_units(id uuid PRIMARY KEY,name text,level integer,version integer DEFAULT 1,parent_id uuid,leader_user_ids jsonb DEFAULT '[]',enabled boolean DEFAULT true);
      CREATE TABLE roles(id uuid PRIMARY KEY,permission_group_resource text,permission_group_type text);
      CREATE TABLE administrator_grants(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id text,user_id uuid,system_admin boolean DEFAULT false,module_codes jsonb DEFAULT '[]');
      CREATE TABLE permissions(id uuid PRIMARY KEY DEFAULT uuidv7(),role_id uuid,resource text,field_key text,"read" boolean,"create" boolean,"copy" boolean,"update" boolean,"delete" boolean,batch_print boolean,batch_update boolean,"import" boolean,"export" boolean,updated_by text);
      CREATE TABLE audit_logs(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id text,actor_id uuid,actor_name text,resource text,record_id text,action text,before_json jsonb,after_json jsonb,request_id text,source text CHECK(source IN('web','api','import')),created_at timestamptz NOT NULL DEFAULT now(),created_by uuid,updated_by text);
`);
    await db.query("CREATE TABLE mps_order_allocations(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id text,customer_code text,order_number text,item_code text,order_date date DEFAULT '2026-01-01')");
    await db.query(`CREATE TABLE orders(order_date date,division text,customer text,source_active boolean);
      CREATE TABLE order_items(order_id uuid,production_quantity numeric,historical_inbound_quantity numeric,today_inbound_quantity numeric,unit_price numeric,active boolean)`);
    await db.transaction(async m=>{
      const r={query:(sql:string,params?:unknown[])=>m.query(sql,params)} as QueryRunner;
      for(const migration of [new NotificationInfrastructure1722920067000(),new NotificationRoutingAndRecipientDeliveries1722920068000(),new NotificationCenterAdministration1722920069000(),new NotificationTestModeDelivery1722920070000(),new NotificationProductionCutover1722920081000(),new OrderAllocationImportNotifications1722920092000(),new NotificationGroupWebhookRouting1722920113000()])await migration.up(r);
      await m.query("INSERT INTO users(id,tenant_id,username,display_name) VALUES($1,$2,'synthetic_creator','合成发起人')",[user,tenant]);
      await new AbnormalCost1722920132000().up(r);await new AbnormalCostOrders1722920137000().up(r);await new AbnormalCostP01722920141000().up(r);
      await m.query("INSERT INTO incident_severity_levels(id,tenant_id,severity_name,amount_min,amount_max) VALUES($1,$3,'一般',0,10000),($2,$3,'严重',10000.10,50000)",[oldGeneral,oldSerious,tenant]);
      await new AbnormalResponsibilityHistory1796622000000().up(r);await new AbnormalExpenseFoundation1796622060000().up(r);await new ExtraLogisticsExpenses1796622120000().up(r);
      await new ErpOrderSyncStaging1722920036000().up(r);await new ErpSyncScaleAndOutbox1722920037000().up(r);await new SalesDeliveryProjection1796622180000().up(r);
      await new DepartmentApprover1797206400000().up(r);
      await new ClassifiedExpense1797206460000().up(r);
      await new AbnormalExpenseTestMode1797400800000().up(r);
    });
    app=new AbnormalExpenseBasicsApplication(db);logistics=new ExtraLogisticsApplication(app);xlsx=new AbnormalExpenseBasicsSpreadsheet(app,{listEnabled:async()=>[]} as never);
    const registry=new TableFilterRegistry();new AbnormalExpenseBasicsFilterSource(registry,db,app).onModuleInit();logisticsQuery=new ExtraLogisticsQuery(db,registry,logistics,app);logisticsQuery.onModuleInit();rows=new TableFilterController(new FieldCandidateService(db),registry,{listEnabled:async()=>[]} as never,db);
  });
  afterAll(async()=>{if(db?.isInitialized){await db.query(`DROP SCHEMA ${schema} CASCADE`);await db.destroy();}});
  const seed=()=>db.transaction(m=>initializeAbnormalExpensePolicy({query:(sql:string,params?:unknown[])=>m.query(sql,params)},tenant));
  const syntheticExpense=async()=>(await db.query("INSERT INTO extra_logistics_expenses(tenant_id,initiator_id,initiator_name,initiated_on,created_by,updated_by) VALUES($1,$2::uuid,'合成发起人','2026-12-07',$2::uuid,$2::text) RETURNING id",[tenant,user]))[0];
  it('initializes all formal rule sets and links all 15 original categories to six stable major codes',async()=>{
    for(const [table,count] of [['incident_severity_levels',4],['abnormal_cost_bearing_rules',5],['abnormal_department_responsibility_rules',25],['abnormal_personnel_responsibility_rules',6],['abnormal_judgment_factors',7],['abnormal_occurrence_stages',12]] as const){expect(Number((await db.query(`SELECT count(*) total FROM ${table} WHERE tenant_id=$1`,[tenant]))[0].total)).toBe(count);}
    const [categories]=await db.query('SELECT count(*) total,count(DISTINCT major_category_code) majors,count(*) FILTER(WHERE major_category_code IS NULL) unmapped FROM abnormal_expense_categories WHERE tenant_id=$1',[tenant]);
    expect(categories).toEqual({total:'15',majors:'6',unmapped:'0'});
    expect(await db.query('SELECT * FROM abnormal_work_calendar')).toEqual([]);expect(await db.query('SELECT * FROM abnormal_workflow_roles')).toEqual([]);
  });
  it('preserves existing IDs, repairs only the explicitly known V5.1 boundary and audits its before/after',async()=>{
    const general=(await db.query("SELECT * FROM incident_severity_levels WHERE severity_name='一般'"))[0],serious=(await db.query("SELECT * FROM incident_severity_levels WHERE severity_name='严重'"))[0];
    expect(general.id).toBe(oldGeneral);expect(serious).toMatchObject({id:oldSerious,amount_min:'10000.00',include_min:false,amount_max:'50000.00',include_max:true,version:2});
    const [audit]=await db.query("SELECT before_json,after_json FROM audit_logs WHERE action='abnormal.v51.severity_boundary_migrated'");
    expect(audit.before_json.amount_min).toBe('10000.10');expect(audit.after_json.id).toBe(oldSerious);
    for(const amount of ['0.00','1000.00','10000.00','10000.01','50000.00','50000.01','100000.00','100000.01']){
      const rows=await db.query(`SELECT severity_name FROM incident_severity_levels WHERE tenant_id=$1 AND is_enabled AND deleted_at IS NULL AND ($2::numeric>amount_min OR include_min AND $2::numeric=amount_min) AND (amount_max IS NULL OR $2::numeric<amount_max OR include_max AND $2::numeric=amount_max)`,[tenant,amount]);expect(rows).toHaveLength(1);
    }
  });
  it('keeps uncertain supplier/dispute percentages null and stores all department splits structurally',async()=>{
    const special=await db.query("SELECT rule_code,company_bearing_ratio,responsible_unit_ratio FROM abnormal_cost_bearing_rules WHERE rule_code IN('SUPPLIER','DISPUTED') ORDER BY rule_code");
    expect(special).toHaveLength(2);expect(special.every((r:{company_bearing_ratio:string|null;responsible_unit_ratio:string|null})=>r.company_bearing_ratio===null&&r.responsible_unit_ratio===null)).toBe(true);
    const rules=await db.query('SELECT split_mode,shares FROM abnormal_department_responsibility_rules');
    for(const rule of rules){expect(rule.shares.length).toBeGreaterThan(0);if(rule.split_mode==='EQUAL')expect(rule.shares.every((s:{ratio:unknown})=>s.ratio===null)).toBe(true);else expect(rule.shares.reduce((sum:Decimal,s:{ratio:string})=>sum.plus(s.ratio),new Decimal(0)).eq(100)).toBe(true);}
  });
  it('replays idempotently without overriding disabled or edited records or duplicating the boundary audit',async()=>{
    const before=await db.query('SELECT id FROM abnormal_occurrence_stages ORDER BY id');
    await db.query("UPDATE abnormal_occurrence_stages SET is_enabled=false,remark='合成管理员保留备注' WHERE stage_code='STAGE_01'");
    await seed();await seed();
    expect(await db.query('SELECT id FROM abnormal_occurrence_stages ORDER BY id')).toEqual(before);
    expect((await db.query("SELECT is_enabled,remark FROM abnormal_occurrence_stages WHERE stage_code='STAGE_01'"))[0]).toEqual({is_enabled:false,remark:'合成管理员保留备注'});
    expect(await db.query("SELECT id FROM audit_logs WHERE action='abnormal.v51.severity_boundary_migrated'")).toHaveLength(1);
  });
  it('does not silently overwrite an unrecognized existing severity configuration',async()=>{
    await db.query('UPDATE incident_severity_levels SET amount_min=12000 WHERE id=$1',[oldSerious]);
    await expect(seed()).rejects.toThrow('ABNORMAL_SEVERITY_EXISTING_CONFIGURATION_REQUIRES_REVIEW');
    expect((await db.query('SELECT amount_min FROM incident_severity_levels WHERE id=$1',[oldSerious]))[0].amount_min).toBe('12000.00');
    await db.query('UPDATE incident_severity_levels SET amount_min=10000 WHERE id=$1',[oldSerious]);
  });
  it('allocates daily numbers atomically and refuses overflow without reusing the last number',async()=>{
    const allocate=async()=>(await db.query(`INSERT INTO extra_logistics_daily_counters(tenant_id,business_date,last_number) VALUES($1,'2026-12-07',1) ON CONFLICT(tenant_id,business_date) DO UPDATE SET last_number=extra_logistics_daily_counters.last_number+1 WHERE extra_logistics_daily_counters.last_number<999 RETURNING last_number`,[tenant]))[0]?.last_number as number|undefined;
    const assigned=await Promise.all(Array.from({length:20},allocate));expect(new Set(assigned).size).toBe(20);expect(Math.max(...assigned as number[])).toBe(20);
    await db.query("UPDATE extra_logistics_daily_counters SET last_number=999 WHERE tenant_id=$1 AND business_date='2026-12-07'",[tenant]);
    expect(await allocate()).toBeUndefined();expect((await db.query('SELECT last_number FROM extra_logistics_daily_counters WHERE tenant_id=$1',[tenant]))[0].last_number).toBe(999);
  });
  it('protects immutable AI/approval history and prevents archiving unknown or unbalanced financial results',async()=>{
    const expense=await syntheticExpense();
    await expect(db.query("UPDATE extra_logistics_expenses SET status='ARCHIVED',document_no='YCWL20261207001',archived_at=now() WHERE id=$1",[expense.id])).rejects.toMatchObject({code:'23514'});
    const [job]=await db.query("INSERT INTO extra_logistics_ai_jobs(tenant_id,expense_id,content_version,requested_by,status) VALUES($1,$2,1,$3,'QUEUED') RETURNING id",[tenant,expense.id,user]);
    const [run]=await db.query("INSERT INTO extra_logistics_ai_runs(tenant_id,expense_id,job_id,content_version,attempt,status,model_alias,started_at,finished_at,input_snapshot) VALUES($1,$2,$3,1,1,'FAILED','kdos-abnormal-judge',now(),now(),'{\"synthetic\":true}') RETURNING id",[tenant,expense.id,job.id]);
    await expect(db.query("UPDATE extra_logistics_ai_runs SET input_snapshot='{}' WHERE id=$1",[run.id])).rejects.toThrow('ABNORMAL_HISTORY_IMMUTABLE');
    await expect(db.query('DELETE FROM extra_logistics_ai_runs WHERE id=$1',[run.id])).rejects.toThrow('ABNORMAL_HISTORY_IMMUTABLE');
    const [event]=await db.query("INSERT INTO extra_logistics_approval_events(tenant_id,expense_id,event_type,content_version) VALUES($1,$2,'SYNTHETIC',1) RETURNING id",[tenant,expense.id]);
    await expect(db.query("UPDATE extra_logistics_approval_events SET opinion='altered' WHERE id=$1",[event.id])).rejects.toThrow('ABNORMAL_HISTORY_IMMUTABLE');
  });
  it('creates, reloads, edits, clears and refills a basic record while preserving its identity and audit',async()=>{
    const code='abnormal-occurrence-stages',body={stage_code:'SYNTHETIC_APP_STAGE',stage_name:'合成首次填写',remark:'原备注'};
    const created=await app.save(code,null,body,randomUUID(),actor);
    expect(created).toMatchObject({stage_name:'合成首次填写',remark:'原备注',version:1});
    const updated=await app.save(code,created.id,{expectedVersion:1,stage_name:'合成修改',remark:null},randomUUID(),actor);
    expect(updated.id).toBe(created.id);expect(updated.version).toBe(2);
    expect(await app.detail(code,created.id,actor)).toMatchObject({stage_name:'合成修改',remark:null});
    await app.save(code,created.id,{expectedVersion:2,remark:'重新填写'},randomUUID(),actor);
    expect(await app.detail(code,created.id,actor)).toMatchObject({remark:'重新填写',version:3});
    const audit=await db.query('SELECT action,before_json,after_json FROM audit_logs WHERE record_id=$1 ORDER BY id',[created.id]);
    expect(audit).toHaveLength(3);expect(audit[1].before_json.id).toBe(created.id);expect(audit[1].after_json.stage_name).toBe('合成修改');
  });
  it('replays an identical create once and rejects changed bodies, stale versions and system-field writes',async()=>{
    const code='abnormal-occurrence-stages',body={stage_code:'SYNTHETIC_IDEMPOTENT',stage_name:'合成幂等'},key=randomUUID();
    const first=await app.save(code,null,body,key,actor);expect(await app.save(code,null,body,key,actor)).toMatchObject({id:first.id,repeated:true});
    await expect(app.save(code,null,{...body,stage_name:'不同正文'},key,actor)).rejects.toMatchObject({status:409});
    await app.save(code,first.id,{expectedVersion:1,remark:'版本2'},randomUUID(),actor);
    await expect(app.save(code,first.id,{expectedVersion:1,remark:'过期覆盖'},randomUUID(),actor)).rejects.toMatchObject({status:409});
    await expect(app.save(code,first.id,{expectedVersion:2,created_by:user},randomUUID(),actor)).rejects.toMatchObject({status:400});
    expect((await app.detail(code,first.id,actor)).remark).toBe('版本2');
  });
  it('permits authorized add-only entry without granting read and enforces tenant, field and row boundaries',async()=>{
    const code='abnormal-occurrence-stages',addOnly={...actor,isSystemAdmin:false,permissions:[`${code}:*:create`]};
    const created=await app.save(code,null,{stage_code:'SYNTHETIC_ADD_ONLY',stage_name:'合成仅添加'},randomUUID(),addOnly);
    expect(Object.keys(created).sort()).toEqual(['id','version']);await expect(app.detail(code,created.id,addOnly)).rejects.toMatchObject({status:403});
    const limited={...actor,isSystemAdmin:false,permissions:[`${code}:*:read`,`${code}:*:update`,`${code}:stage_name:read`],tableDataScopes:[{resource:code,scope:'ALL'}]};
    await expect(app.save(code,created.id,{expectedVersion:1,stage_name:'越权改名'},randomUUID(),limited)).rejects.toMatchObject({status:403});
    await expect(app.detail(code,created.id,{...actor,tenantId:'OTHER_SYNTHETIC_TENANT'})).rejects.toMatchObject({status:403});
    await expect(app.detail(code,created.id,{...limited,tableDataScopes:[]})).rejects.toMatchObject({status:404});
    await expect(app.save('abnormal-cost-orders',null,{order_no:'SYNTHETIC'},randomUUID(),actor)).rejects.toMatchObject({status:403});
  });
  it('rolls back a range gap or a write moving outside the authorized data scope',async()=>{
    await expect(app.save('incident-severity-levels',oldSerious,{expectedVersion:2,amount_min:'12000.00'},randomUUID(),actor)).rejects.toMatchObject({status:400});
    expect((await db.query('SELECT amount_min,version FROM incident_severity_levels WHERE id=$1',[oldSerious]))[0]).toEqual({amount_min:'10000.00',version:2});
    const code='abnormal-occurrence-stages',created=await app.save(code,null,{stage_code:'SYNTHETIC_SCOPED',stage_name:'合成范围'},randomUUID(),actor);
    const scoped={...actor,isSystemAdmin:false,permissions:[`${code}:*:update`,`${code}:*:read`,`${code}:stage_code:read`,`${code}:stage_code:update`],tableDataScopes:[{resource:code,scope:'CUSTOM',rules:[{fieldKey:'stage_code',operator:'EQ',value:'SYNTHETIC_SCOPED'}]}]};
    await expect(app.save(code,created.id,{expectedVersion:1,stage_code:'SYNTHETIC_OUTSIDE'},randomUUID(),scoped)).rejects.toMatchObject({status:404});
    expect((await app.detail(code,created.id,actor)).stage_code).toBe('SYNTHETIC_SCOPED');
  });
  it('blocks deletion of used rules, supports stop-use, and soft-deletes only unused records',async()=>{
    const code='abnormal-occurrence-stages',used=await app.save(code,null,{stage_code:'SYNTHETIC_USED',stage_name:'合成引用'},randomUUID(),actor);
    const expense=await syntheticExpense();
    await db.query('INSERT INTO abnormal_policy_references(tenant_id,resource,record_id,expense_id,captured_version) VALUES($1,$2,$3,$4,1)',[tenant,code,used.id,expense.id]);
    await expect(app.remove(code,used.id,1,randomUUID(),actor)).rejects.toMatchObject({status:409});
    await app.save(code,used.id,{expectedVersion:1,is_enabled:false},randomUUID(),actor);expect((await app.detail(code,used.id,actor)).is_enabled).toBe(false);
    const unused=await app.save(code,null,{stage_code:'SYNTHETIC_UNUSED',stage_name:'合成未使用'},randomUUID(),actor);
    await app.remove(code,unused.id,1,randomUUID(),actor);await expect(app.detail(code,unused.id,actor)).rejects.toMatchObject({status:404});
    expect((await db.query('SELECT deleted_at FROM abnormal_occurrence_stages WHERE id=$1',[unused.id]))[0].deleted_at).not.toBeNull();
  });
  it('rolls business and command receipt back when audit persistence fails',async()=>{
    const spy=jest.spyOn(app,'auditIn').mockRejectedValueOnce(new Error('synthetic audit storage failure')),key=randomUUID();
    try{await expect(app.save('abnormal-occurrence-stages',null,{stage_code:'SYNTHETIC_AUDIT_ROLLBACK',stage_name:'合成事务回滚'},key,actor)).rejects.toMatchObject({status:500});}finally{spy.mockRestore();}
    expect(await db.query("SELECT id FROM abnormal_occurrence_stages WHERE stage_code='SYNTHETIC_AUDIT_ROLLBACK'")).toEqual([]);
    expect(await db.query('SELECT command_key FROM abnormal_expense_command_receipts WHERE command_key=$1',[key])).toEqual([]);
  });
  it('does not resurrect an intentionally removed initialized rule on replay',async()=>{
    const [stage]=await db.query("SELECT id,version FROM abnormal_occurrence_stages WHERE tenant_id=$1 AND stage_code='STAGE_12'",[tenant]);
    await app.remove('abnormal-occurrence-stages',stage.id,stage.version,randomUUID(),actor);await seed();
    const rows=await db.query("SELECT id,deleted_at FROM abnormal_occurrence_stages WHERE tenant_id=$1 AND stage_code='STAGE_12'",[tenant]);
    expect(rows).toHaveLength(1);expect(rows[0].id).toBe(stage.id);expect(rows[0].deleted_at).not.toBeNull();
  });
  it('returns real row capabilities through the public table endpoint and clips hidden fields',async()=>{
    const code='abnormal-occurrence-stages',record=await app.save(code,null,{stage_code:'SYNTHETIC_TABLE_API',stage_name:'合成标准表'},randomUUID(),actor);
    const request={user:{sub:user,tenantId:tenant,permissions:['*'],isSystemAdmin:true}} as never;
    const result=await rows.rows({resource:code,search:'合成标准表'},request);
    expect(result.total).toBe(1);expect(result.rows[0]).toMatchObject({id:record.id,stage_name:'合成标准表',canUpdate:true,canDelete:true});
    expect(result.rows[0]).not.toHaveProperty('tenant_id');
    const expense=await syntheticExpense();await db.query('INSERT INTO extra_logistics_expense_stages(tenant_id,expense_id,stage_id) VALUES($1,$2,$3)',[tenant,expense.id,record.id]);
    const used=await rows.rows({resource:code,search:'合成标准表'},request);expect(used.rows[0].canDelete).toBe(false);
    const scopedRequest={user:{sub:user,tenantId:tenant,permissions:[`${code}:*:read`,`${code}:*:update`,`${code}:stage_name:read`,`${code}:stage_name:update`],tableDataScopes:[{resource:code,scope:'ALL',actions:['read']},{resource:code,scope:'CUSTOM',actions:['update'],rules:[{fieldKey:'stage_code',operator:'EQ',value:'NOT_THIS_ROW'}]}]}} as never;
    const scoped=await rows.rows({resource:code},scopedRequest);expect(scoped.rows.length).toBeGreaterThan(0);
    for(const row of scoped.rows){expect(row.canUpdate).toBe(false);expect(row.canDelete).toBe(false);expect(row).not.toHaveProperty('stage_code');}
  });
  const workbook=async(code:string,records:Record<string,unknown>[])=>{
    const book=new ExcelJS.Workbook();await book.xlsx.load(await xlsx.template(code,'CREATE',{},actor) as never);
    const sheet=book.worksheets[0],headers=sheet.getRow(1).values as string[];
    for(const record of records){const values:unknown[]=[];headers.forEach((label,index)=>{if(index)values[index-1]=record[label]??null;});sheet.addRow(values);}
    return Buffer.from(await book.xlsx.writeBuffer());
  };
  it('previews Excel through real commands without persisting business rows or receipts, then confirms exactly once',async()=>{
    const code='abnormal-occurrence-stages',file=await workbook(code,[{'环节编码':'SYNTHETIC_XLSX_CREATE','异常发生环节':'合成Excel新增','是否启用':'是','排序':18}]);
    const preview=await xlsx.preview(code,file,actor);expect(preview).toMatchObject({total:1,errors:[]});expect(preview.previewId).toBeTruthy();
    expect(await db.query("SELECT id FROM abnormal_occurrence_stages WHERE stage_code='SYNTHETIC_XLSX_CREATE'")).toEqual([]);
    expect(await db.query("SELECT command_key FROM abnormal_expense_command_receipts WHERE command_key LIKE 'xlsx:%'")).toEqual([]);
    expect(await xlsx.confirm(code,preview.previewId,actor)).toMatchObject({created:1,updated:0,total:1});
    expect(await xlsx.confirm(code,preview.previewId,actor)).toMatchObject({created:1,total:1,repeated:true});
    expect(await db.query("SELECT id FROM abnormal_occurrence_stages WHERE stage_code='SYNTHETIC_XLSX_CREATE'")).toHaveLength(1);
    const duplicate=await xlsx.preview(code,file,actor);expect(duplicate.errors).toEqual([]);
    expect(await xlsx.confirm(code,duplicate.previewId,actor)).toMatchObject({created:0,repeated:1});
  });
  it('uses Chinese filters consistently in update templates, imports clears, and rejects stale previews atomically',async()=>{
    const code='abnormal-judgment-factors',buffer=await xlsx.template(code,'UPDATE',{search:'用户确认原则'},actor),book=new ExcelJS.Workbook();
    await book.xlsx.load(buffer as never);const sheet=book.worksheets[0];
    const request={user:{sub:user,tenantId:tenant,permissions:['*'],isSystemAdmin:true}} as never;
    const matching=await rows.rows({resource:code,search:'用户确认原则'},request);expect(matching.total).toBeGreaterThan(0);expect(sheet.rowCount-1).toBe(matching.total);
    const stage=await app.save('abnormal-occurrence-stages',null,{stage_code:'SYNTHETIC_XLSX_UPDATE',stage_name:'合成更新',remark:'原备注'},randomUUID(),actor);
    const file=await workbook('abnormal-occurrence-stages',[{'记录ID':stage.id,'版本':stage.version,'异常发生环节':'合成Excel更新','备注':'【清空】'}]);
    const preview=await xlsx.preview('abnormal-occurrence-stages',file,actor);expect(preview.errors).toEqual([]);
    await app.save('abnormal-occurrence-stages',stage.id,{expectedVersion:1,remark:'并发保存'},randomUUID(),actor);
    await expect(xlsx.confirm('abnormal-occurrence-stages',preview.previewId,actor)).rejects.toMatchObject({status:409});
    expect(await app.detail('abnormal-occurrence-stages',stage.id,actor)).toMatchObject({stage_name:'合成更新',remark:'并发保存',version:2});
    const fresh=await workbook('abnormal-occurrence-stages',[{'记录ID':stage.id,'版本':2,'异常发生环节':'合成Excel更新','备注':'【清空】'}]);
    const next=await xlsx.preview('abnormal-occurrence-stages',fresh,actor);await xlsx.confirm('abnormal-occurrence-stages',next.previewId,actor);
    expect(await app.detail('abnormal-occurrence-stages',stage.id,actor)).toMatchObject({stage_name:'合成Excel更新',remark:null,version:3});
  });
  it('rolls back the whole Excel batch on invalid rows and rechecks write permissions and preview ownership',async()=>{
    const code='abnormal-occurrence-stages';
    const invalid=await xlsx.preview(code,await workbook(code,[{'环节编码':'SYNTHETIC_XLSX_ROLLBACK','异常发生环节':'整批回滚'},{'环节编码':'SYNTHETIC_XLSX_BAD'}]),actor);
    expect(invalid.errors.length).toBeGreaterThan(0);expect(invalid.previewId).toBeUndefined();
    expect(await db.query("SELECT id FROM abnormal_occurrence_stages WHERE stage_code='SYNTHETIC_XLSX_ROLLBACK'")).toEqual([]);
    const file=await workbook(code,[{'环节编码':'SYNTHETIC_XLSX_GRANT','异常发生环节':'权限复核'}]);
    const preview=await xlsx.preview(code,file,actor);
    const importOnly={...actor,isSystemAdmin:false,permissions:[`${code}:*:import`],tableDataScopes:[{resource:code,scope:'ALL'}]};
    await expect(xlsx.confirm(code,preview.previewId,importOnly)).rejects.toMatchObject({status:403});
    const other=randomUUID();await db.query('INSERT INTO users(id,tenant_id) VALUES($1,$2)',[other,tenant]);
    await expect(xlsx.confirm(code,preview.previewId,{...actor,userId:other})).rejects.toMatchObject({status:404});
    expect(await db.query("SELECT id FROM abnormal_occurrence_stages WHERE stage_code='SYNTHETIC_XLSX_GRANT'")).toEqual([]);
    await expect(xlsx.template('abnormal-cost-orders','CREATE',{},actor)).rejects.toMatchObject({status:403});
  });
  it('detects encrypted spreadsheets before parsing and rejects formulas, forged metadata and hidden-field writes',async()=>{
    const code='abnormal-occurrence-stages';
    await expect(xlsx.preview(code,Buffer.from([0x88,0x7d,0x1c,0,0]),actor)).rejects.toThrow('该文件被加密,请解密后再导入.');
    const formula=await xlsx.preview(code,await workbook(code,[{'环节编码':'SYNTHETIC_FORMULA','异常发生环节':{formula:'1+1',result:2}}]),actor);expect(formula.errors[0].reason).toContain('公式');
    const file=await workbook(code,[{'环节编码':'SYNTHETIC_HIDDEN','异常发生环节':'隐藏字段'}]);
    const limited={...actor,isSystemAdmin:false,permissions:[`${code}:*:read`,`${code}:*:create`,`${code}:*:import`,`${code}:stage_name:read`,`${code}:stage_name:update`],tableDataScopes:[{resource:code,scope:'ALL'}]};
    const hidden=await xlsx.preview(code,file,limited);expect(hidden.errors[0].reason).toContain('权限');
    const book=new ExcelJS.Workbook();await book.xlsx.load(file as never);book.getWorksheet('格式版本')!.getCell('B1').value='incident-severity-levels';
    await expect(xlsx.preview(code,Buffer.from(await book.xlsx.writeBuffer()),actor)).rejects.toMatchObject({status:400});
  });

  const setupLogistics=async()=>{
    const root=randomUUID(),primary=randomUUID(),secondary=randomUUID();
    await db.query("INSERT INTO organization_units(id,name,level,parent_id) VALUES($1::uuid,'合成公司',1,NULL),($2::uuid,'合成一级部门',2,$1::uuid),($3::uuid,'合成二级部门',3,$2::uuid)",[root,primary,secondary]);
    await db.query("UPDATE users SET department_paths=$3::jsonb,position='合成岗位' WHERE tenant_id=$1 AND id=$2::uuid",[tenant,user,JSON.stringify([['合成公司','合成一级部门','合成二级部门']])]);
    await db.query("INSERT INTO mps_order_allocations(tenant_id,customer_code,order_number,item_code) VALUES($1,'SYNTHETIC_CUSTOMER','SYNTHETIC_ORDER','SYNTHETIC_ITEM')",[tenant]);
    await db.query("INSERT INTO abnormal_workflow_roles(tenant_id,role_code,department_id,user_ids,is_enabled) VALUES($1,$2,$3::uuid,'[]',true)",[tenant,'RECEIVING_DIVISION_1',primary]);
    const [category]=await db.query("SELECT id FROM abnormal_expense_categories WHERE tenant_id=$1 AND major_category_code='EXTRA_LOGISTICS' AND is_enabled LIMIT 1",[tenant]);
    const [stage]=await db.query("SELECT id FROM abnormal_occurrence_stages WHERE tenant_id=$1 AND is_enabled AND deleted_at IS NULL LIMIT 1",[tenant]);
    return {root,primary,secondary,category:category.id,stage:stage.id};
  };
  let logisticsSetup:Awaited<ReturnType<typeof setupLogistics>>;
  it('persists a draft graph, keeps child identities and historical names, clears/refills fields, and preserves manual actual money',async()=>{
    logisticsSetup=await setupLogistics();const {primary,secondary}=logisticsSetup;
    const created=await logistics.save(null,{shop_name:'合成店铺',estimated_amount:'100.00',departments:[{client_key:'new_department',primary_department_id:primary,secondary_department_id:secondary,leader_id:user}],personnel:[{department_row_id:'new_department',user_id:user,position:'本次岗位',duties:'原职责'}]},randomUUID(),actor);
    expect(created).toMatchObject({status:'DRAFT',actual_amount:'100.00',shop_name:'合成店铺',version:1});
    expect(created.initiator_department_id).toBe(secondary);expect(created.departments[0].id).toMatch(/^[a-f0-9-]{14}7/);
    const departmentId=created.departments[0].id,personId=created.personnel[0].id;
    await db.query("UPDATE organization_units SET name='当前已改名' WHERE id=$1",[primary]);
    const changed=await logistics.save(created.id,{expectedVersion:1,actual_amount:'80.00',shop_name:null,personnel:[{...created.personnel[0],duties:null}]},randomUUID(),actor);
    expect(changed).toMatchObject({version:2,actual_amount:'80.00',shop_name:null});expect(changed.personnel[0]).toMatchObject({id:personId,duties:null,position:'本次岗位'});expect(changed.departments[0]).toMatchObject({id:departmentId,primary_department_name:'合成公司 / 合成一级部门'});
    const refilled=await logistics.save(created.id,{expectedVersion:2,estimated_amount:'200.00',shop_name:'重新填写'},randomUUID(),actor);
    expect(refilled).toMatchObject({actual_amount:'80.00',estimated_amount:'200.00',shop_name:'重新填写'});
    await expect(logistics.save(created.id,{expectedVersion:1,description:'过期版本'},randomUUID(),actor)).rejects.toMatchObject({status:409});
    await expect(logistics.save(created.id,{expectedVersion:3,departments:[]},randomUUID(),actor)).rejects.toMatchObject({status:400});
    expect((await logistics.detail(created.id,actor)).personnel[0].id).toBe(personId);
    await db.query("UPDATE organization_units SET name='合成一级部门' WHERE id=$1",[primary]);
  });
  it('submits complete original facts atomically with a unique daily number and one persistent AI job, without confirmed responsibility',async()=>{
    const {primary,secondary,category,stage}=logisticsSetup;
    await db.query("DELETE FROM extra_logistics_daily_counters WHERE tenant_id=$1 AND business_date=(now() AT TIME ZONE 'Asia/Shanghai')::date",[tenant]);
    const body={initiator_department_id:secondary,receiving_department_id:primary,customer_code:'SYNTHETIC_CUSTOMER',order_number:'SYNTHETIC_ORDER',item_codes:['SYNTHETIC_ITEM'],description:'合成正式提交，不含真实业务',quantity:0,estimated_amount:'0.00',subcategory_id:category,stage_ids:[stage],departments:[{client_key:'d',primary_department_id:primary,secondary_department_id:secondary,leader_id:user}],personnel:[]};
    const key=randomUUID();await expect(logistics.save(null,body,key,actor,true,false)).rejects.toMatchObject({status:400});
    expect(await db.query("SELECT id FROM extra_logistics_expenses WHERE description='合成正式提交，不含真实业务'")).toEqual([]);
    const submitted=await logistics.save(null,body,key,actor,true,true);expect(submitted.status).toBe('AI_PENDING');expect(submitted.document_no).toMatch(/^YCWL[0-9]{11}$/);expect(submitted.contentVersion).toBe(1);expect(submitted.actual_amount).toBe('0.00');
    expect(await db.query('SELECT id FROM extra_logistics_ai_jobs WHERE expense_id=$1',[submitted.id])).toHaveLength(1);
    expect(await db.query('SELECT id FROM extra_logistics_responsibility_decisions WHERE expense_id=$1',[submitted.id])).toEqual([]);
    expect(await logistics.save(null,body,key,actor,true,true)).toMatchObject({id:submitted.id,repeated:true});
    await expect(logistics.save(submitted.id,{expectedVersion:submitted.version,description:'审批中覆盖'},randomUUID(),actor)).rejects.toMatchObject({status:409});
    await expect(logistics.remove(submitted.id,submitted.version,randomUUID(),actor)).rejects.toMatchObject({status:409});
  });
  it('enforces main-field, ownership, child-deletion, tenant and real order relationships without leaking hidden fields',async()=>{
    const {primary,secondary}=logisticsSetup,code='extra-logistics-expenses';
    const created=await logistics.save(null,{departments:[{primary_department_id:primary,secondary_department_id:secondary,leader_id:user}]},randomUUID(),actor);
    const limited={...actor,isSystemAdmin:false,permissions:[`${code}:*:read`,`${code}:*:update`,`${code}:departments:read`,`${code}:departments:update`,`${code}:shop_name:read`,`${code}:shop_name:update`],tableDataScopes:[{resource:code,scope:'OWN'}]};
    expect(await logistics.detail(created.id,limited)).not.toHaveProperty('estimated_amount');
    await expect(logistics.save(created.id,{expectedVersion:1,estimated_amount:'1.00'},randomUUID(),limited)).rejects.toMatchObject({status:403});
    await expect(logistics.save(created.id,{expectedVersion:1,departments:[]},randomUUID(),limited)).rejects.toMatchObject({status:403});
    await expect(logistics.save(created.id,{expectedVersion:1,customer_code:'SYNTHETIC_CUSTOMER',order_number:'虚拟订单',item_codes:['虚拟品号']},randomUUID(),actor)).rejects.toMatchObject({status:400});
    const other=randomUUID();await db.query('INSERT INTO users(id,tenant_id) VALUES($1,$2)',[other,tenant]);
    await expect(logistics.save(created.id,{expectedVersion:1,shop_name:'他人越权'},randomUUID(),{...actor,userId:other})).rejects.toMatchObject({status:403});
    await expect(logistics.detail(created.id,{...actor,tenantId:'OTHER_SYNTHETIC_TENANT'})).rejects.toMatchObject({status:403});
    const removed=await logistics.save(created.id,{expectedVersion:1,departments:[]},randomUUID(),actor);expect(removed.departments).toEqual([]);
    await logistics.remove(created.id,removed.version,randomUUID(),actor);await expect(logistics.detail(created.id,actor)).rejects.toMatchObject({status:404});
  });

  it('serves the main graph through the actual standard table API and keeps export scope and field authorization',async()=>{
    const code='extra-logistics-expenses',created=await logistics.save(null,{shop_name:'SYNTHETIC_PUBLIC_MAIN',estimated_amount:'200.00'},randomUUID(),actor),request={user:{sub:user,tenantId:tenant,permissions:['*'],isSystemAdmin:true}} as never;
    const result=await rows.rows({resource:code,search:'SYNTHETIC_PUBLIC_MAIN'},request);expect(result.total).toBe(1);
    expect(result.rows[0]).toMatchObject({id:created.id,shop_name:'SYNTHETIC_PUBLIC_MAIN',canUpdate:true,canDelete:true});expect(result.rows[0]).not.toHaveProperty('tenant_id');
    const scoped={...actor,isSystemAdmin:false,permissions:[`${code}:*:read`,`${code}:*:export`,`${code}:shop_name:read`],tableDataScopes:[{resource:code,scope:'ALL',actions:['read']},{resource:code,scope:'CUSTOM',actions:['export'],rules:[{fieldKey:'shop_name',operator:'EQ',value:'NOT_ALLOWED'}]}]};
    const page=await logisticsQuery.page({actor:scoped,action:'export',page:1,pageSize:100,search:'',context:{},fieldKeys:['shop_name','actual_amount']} as never);expect(page.total).toBe(0);
    await expect(logisticsQuery.page({actor:scoped,action:'read',page:1,pageSize:100,search:'',context:{},fieldKeys:['shop_name'],sortField:'actual_amount'} as never)).rejects.toMatchObject({status:403});
    const candidates=await logisticsQuery.orderOptions({kind:'orders',customerCode:'SYNTHETIC_CUSTOMER'},actor);expect(candidates.options).toContainEqual({value:'SYNTHETIC_ORDER',label:'SYNTHETIC_ORDER'});
    await expect(logisticsQuery.orderOptions({kind:'orders',customerCode:'SYNTHETIC_CUSTOMER'},scoped)).rejects.toMatchObject({status:403});
  });

  it('binds private attachments to their real expense, enforces field/owner access, and removes a failed object write',async()=>{
    const objects=new Map<string,Buffer>(),deleted:string[]=[],storage={put:async(input:{key:string;body:Buffer})=>{const key='.private/'+input.key;objects.set(key,input.body);return {key,url:''};},get:async(key:string)=>objects.has(key)?{key,contentType:'text/plain',body:objects.get(key)!}:null,delete:async(key:string)=>{deleted.push(key);objects.delete(key);}};
    const files=new ExtraLogisticsFiles(logistics,app,storage as never),content=Buffer.from('仅限隔离测试的合成证据正文'),uploaded=await files.upload({originalname:'合成证据.txt',buffer:content} as Express.Multer.File,'EVIDENCE',actor);
    expect(uploaded.extractionStatus).toBe('PENDING');expect((await files.download(uploaded.id,actor)).body.equals(content)).toBe(true);
    const created=await logistics.save(null,{evidence_files:[{id:uploaded.id,name:'客户端不得冒充的名称'}]},randomUUID(),actor);expect(created.evidence_files[0].name).toBe('合成证据.txt');
    const limited={...actor,isSystemAdmin:false,permissions:['extra-logistics-expenses:*:read'],tableDataScopes:[{resource:'extra-logistics-expenses',scope:'ALL'}]};
    await expect(files.download(uploaded.id,limited)).rejects.toMatchObject({status:403});
    await logistics.save(created.id,{expectedVersion:1,evidence_files:[]},randomUUID(),actor);await expect(files.download(uploaded.id,actor)).rejects.toMatchObject({status:404});
    const spy=jest.spyOn(app,'auditIn').mockRejectedValueOnce(new Error('synthetic audit failure'));
    try{await expect(files.upload({originalname:'事务失败.txt',buffer:content} as Express.Multer.File,'SOP',actor)).rejects.toMatchObject({status:500});}finally{spy.mockRestore();}
    expect(deleted).toHaveLength(1);expect(objects.size).toBe(1);expect(await db.query("SELECT id FROM extra_logistics_attachments WHERE name='事务失败.txt'")).toEqual([]);
  });
  it('captures all six metric inputs, readable evidence and policy versions for AI without inventing coverage or repeat facts',async()=>{
    const {primary,secondary,category,stage}=logisticsSetup;
    const created=await logistics.save(null,{initiator_department_id:secondary,receiving_department_id:primary,customer_code:'SYNTHETIC_CUSTOMER',order_number:'SYNTHETIC_ORDER',item_codes:['SYNTHETIC_ITEM'],description:'合成AI输入，未核实事实不得编造',estimated_amount:'100.00',subcategory_id:category,stage_ids:[stage],departments:[{client_key:'d',primary_department_id:primary,secondary_department_id:secondary,leader_id:user}],personnel:[{department_row_id:'d',user_id:user,position:'合成岗位',duties:'合成职责'}]},randomUUID(),actor,true);
    const query=new ExtraLogisticsAiQuery(db,logistics,new ResponsibilityHistoryQuery(db)),capture=await query.capture(created.id,1,actor);
    expect(capture.input.history.subjects).toHaveLength(3);for(const subject of capture.input.history.subjects)expect(subject).toMatchObject({totalResponsibilityCount:null,categoryResponsibilityCount:null,verifiedTotalCount:0,verifiedCategoryCount:0});
    expect(capture.input.history.excludedDocumentId).toBe(created.id);expect(capture.input.history.coverage.status).toBe('UNKNOWN');expect(capture.input.historicalRecords).toEqual([]);expect(capture.input.subjects).toHaveLength(3);
    expect(capture.input.incident).not.toHaveProperty('tenant_id');expect(capture.input.incident).not.toHaveProperty('created_by');expect(capture.input.rules.length).toBeGreaterThan(30);expect(capture.policyReferences.length).toBe(capture.input.rules.length);
    await expect(query.capture(created.id,2,actor)).rejects.toMatchObject({code:'AI_EVIDENCE_UNAVAILABLE'});
    const denied={...actor,isSystemAdmin:false,permissions:['extra-logistics-expenses:*:read',...['description','actual_amount','departments','personnel'].map(key=>`extra-logistics-expenses:${key}:read`)],tableDataScopes:[{resource:'extra-logistics-expenses',scope:'ALL'}]};
    await expect(query.capture(created.id,1,denied)).rejects.toMatchObject({status:403});
  });

  let jobSequence=0;
  const queuedJob=async()=>{
    const [expense]=await db.query("INSERT INTO extra_logistics_expenses(tenant_id,initiator_id,initiator_name,initiated_on,created_by,updated_by,status,document_no,content_version,actual_amount,estimated_amount,description) VALUES($1,$2::uuid,'合成AI发起人','2026-12-07',$2::uuid,$2::text,'AI_PENDING',$3,1,100,100,'仅合成持久任务验证') RETURNING id",[tenant,user,'YCWL20990101'+String(++jobSequence).padStart(3,'0')]);
    await db.query("INSERT INTO extra_logistics_ai_jobs(tenant_id,expense_id,content_version,requested_by,status) VALUES($1,$2::uuid,1,$3::uuid,'QUEUED')",[tenant,expense.id,user]);return expense;
  };
  const aiOutput:LogisticsAiOutput={outcome:'NEEDS_INFORMATION',questions:['请补充当时职责、实际行为和因果的可靠证据。'],verified_facts:'当前只有合成描述。',incident_nature:'REVIEW',reasoning:'尚不足以确认经济责任。',basic_skill:{decision:'UNKNOWN',skill:'',basis:'缺少履职事实',deviation:'尚未核实',causality:'尚未核实'},history_analysis:{total_count_interpretation:'全部大类历史次数不等于累犯',category_count_interpretation:'本大类次数不等于实际同因重复',same_cause_analysis:'未发现已确认的同类责任记录。',same_cause_confirmed_count:null,cited_document_ids:[]},ratios:{company:null,department:null,personnel:null,third_party:null},subjects:[],corrective_action:'先核实事实',corrective_due_on:null};
  const jobService=()=>new ExtraLogisticsAiJobs(db,new ExtraLogisticsAiQuery(db,logistics,new ResponsibilityHistoryQuery(db)),new ExtraLogisticsAiAnalyzer({complete:async()=>({provider:'deepseek',modelId:'deepseek-flash',content:aiOutput,inputTokens:120,outputTokens:80,startedAt:new Date().toISOString(),finishedAt:new Date().toISOString(),providerRequestId:'synthetic'})} as never),app);
  it('claims persistent AI jobs once under concurrent consumers and recovers only an expired lease',async()=>{
    await db.query("UPDATE extra_logistics_ai_jobs SET status='STALE' WHERE tenant_id=$1 AND status IN('QUEUED','RETRY','PROCESSING')",[tenant]);
    await queuedJob();await queuedJob();await queuedJob();const service=jobService(),claims=await Promise.all(Array.from({length:5},()=>service.claim(tenant))),claimed=claims.filter(claim=>claim!==null);
    expect(claimed).toHaveLength(3);expect(new Set(claimed.map(job=>job.id)).size).toBe(3);expect(claimed.every(job=>job.attempts===1)).toBe(true);
    expect(await service.claim(tenant)).toBeNull();
    const first=claimed[0]!;await db.query("UPDATE extra_logistics_ai_jobs SET lease_until=now()-interval '1 second' WHERE id=$1",[first.id]);
    const recovered=await service.claim(tenant);expect(recovered).toMatchObject({id:first.id,attempts:2});expect(recovered!.lease_token).not.toBe(first.lease_token);
    await db.query("UPDATE extra_logistics_ai_jobs SET status='STALE' WHERE tenant_id=$1 AND status='PROCESSING'",[tenant]);
  });
  it('persists immutable input before the model call and commits an information return with real usage in one transaction',async()=>{
    const expense=await queuedJob(),service=jobService(),transition=jest.fn(async()=>undefined);
    const result=await service.processNext(tenant,async()=>actor,transition);expect(result).toEqual({status:'SUCCESS'});expect(transition).toHaveBeenCalledTimes(1);
    const [row]=await db.query('SELECT status,latest_ai_run_id FROM extra_logistics_expenses WHERE id=$1',[expense.id]);expect(row.status).toBe('AI_RETURNED');
    const [run]=await db.query('SELECT * FROM extra_logistics_ai_runs WHERE id=$1',[row.latest_ai_run_id]);expect(run).toMatchObject({status:'SUCCESS',model_id:'deepseek-flash',input_tokens:120,output_tokens:80,cost_amount:null});
    expect(run.analysis.output.questions).toHaveLength(1);expect(run.input_snapshot.history.coverage.status).toBe('UNKNOWN');
    const [input]=await db.query('SELECT * FROM extra_logistics_ai_attempt_inputs WHERE job_id=$1',[run.job_id]);expect(input.input_sha256).toBe(run.analysis.inputSha256);expect(input.input_snapshot).toEqual(run.input_snapshot);
    await expect(db.query("UPDATE extra_logistics_ai_attempt_inputs SET input_snapshot='{}' WHERE job_id=$1",[run.job_id])).rejects.toThrow('ABNORMAL_HISTORY_IMMUTABLE');
  });
  it('rejects late AI results after a new content version and keeps technical failure separate from information return',async()=>{
    const expense=await queuedJob(),service=jobService(),job=(await service.claim(tenant))!,query=new ExtraLogisticsAiQuery(db,logistics,new ResponsibilityHistoryQuery(db)),capture=await query.capture(expense.id,1,actor),instructions=await logisticsAiInstructions();
    expect(await service.recordInput(job,capture,instructions)).toBe(true);
    const analysis=await new ExtraLogisticsAiAnalyzer({complete:async()=>({provider:'deepseek',modelId:'deepseek-flash',content:aiOutput,inputTokens:1,outputTokens:1,startedAt:new Date().toISOString(),finishedAt:new Date().toISOString(),providerRequestId:null})} as never).analyze(capture.input,instructions);
    await db.query('UPDATE extra_logistics_expenses SET content_version=2 WHERE id=$1',[expense.id]);const transition=jest.fn(async()=>undefined);
    expect(await service.finish(job,actor,analysis,null,transition)).toEqual({status:'STALE'});expect(transition).not.toHaveBeenCalled();
    expect((await db.query('SELECT status,latest_ai_run_id FROM extra_logistics_expenses WHERE id=$1',[expense.id]))[0]).toEqual({status:'AI_PENDING',latest_ai_run_id:null});
    const failed=await queuedJob(),failureJob=(await service.claim(tenant))!;
    expect(await service.finish(failureJob,actor,null,new AiCallError('AI_RATE_LIMITED',true),transition)).toEqual({status:'RETRY'});
    expect((await db.query('SELECT status FROM extra_logistics_expenses WHERE id=$1',[failed.id]))[0].status).toBe('AI_PENDING');
    await db.query("UPDATE extra_logistics_ai_jobs SET next_attempt_at=now()-interval '1 second' WHERE id=$1",[failureJob.id]);const retried=(await service.claim(tenant))!;
    expect(await service.finish(retried,actor,null,new AiCallError('AI_UNAUTHORIZED'),transition)).toEqual({status:'FAILED'});
    expect((await db.query('SELECT status FROM extra_logistics_expenses WHERE id=$1',[failed.id]))[0].status).toBe('AI_FAILED');
    expect(await db.query('SELECT id FROM extra_logistics_responsibility_decisions WHERE expense_id=$1',[failed.id])).toEqual([]);
  });

  it('retains an explicit manual actual amount even when it initially equals the estimate',async()=>{
    const created=await logistics.save(null,{estimated_amount:'100.00'},randomUUID(),actor);expect(created.actualAmountManuallyChanged).toBe(false);
    const chosen=await logistics.save(created.id,{expectedVersion:1,actual_amount:'100.00'},randomUUID(),actor);expect(chosen.actualAmountManuallyChanged).toBe(true);
    const updated=await logistics.save(created.id,{expectedVersion:2,estimated_amount:'200.00'},randomUUID(),actor);expect(updated.actual_amount).toBe('100.00');
  });
  it('extracts a pending private attachment once across document consumers and makes missing source integrity explicit',async()=>{
    const body=Buffer.from('合成解析证据'),id=randomUUID(),hash=await import('node:crypto').then(crypto=>crypto.createHash('sha256').update(body).digest('hex'));
    await db.query("UPDATE extra_logistics_attachments SET extraction_status='UNAVAILABLE' WHERE tenant_id=$1 AND extraction_status='PENDING'",[tenant]);
    await db.query("INSERT INTO extra_logistics_attachments(id,tenant_id,object_key,name,mime_type,size,sha256,purpose,original_name,created_by) VALUES($1::uuid,$2,'synthetic/private-key','合成解析.txt','text/plain',$3,$4,'EVIDENCE','合成解析.txt',$5::uuid)",[id,tenant,body.length,hash,user]);
    const extract=jest.fn(async()=>({status:'READ' as const,text:'合成解析证据',error:null})),service=new ExtraLogisticsEvidenceJobs(db,{get:async()=>({key:'synthetic/private-key',contentType:'text/plain',body})} as never);
    const results=await Promise.all([service.processNext(tenant,extract),service.processNext(tenant,extract)]);expect(results.sort()).toEqual([false,true]);expect(extract).toHaveBeenCalledTimes(1);
    expect((await db.query('SELECT extraction_status,extracted_text,extraction_attempts FROM extra_logistics_attachments WHERE id=$1',[id]))[0]).toEqual({extraction_status:'READ',extracted_text:'合成解析证据',extraction_attempts:1});
    const bad=randomUUID();await db.query("INSERT INTO extra_logistics_attachments(id,tenant_id,object_key,name,mime_type,size,sha256,purpose,original_name,created_by) VALUES($1::uuid,$2,'synthetic/missing','缺少原件.txt','text/plain',1,$3,'SOP','缺少原件.txt',$4::uuid)",[bad,tenant,hash,user]);
    expect(await new ExtraLogisticsEvidenceJobs(db,{get:async()=>null} as never).processNext(tenant,extract)).toBe(true);
    expect((await db.query('SELECT extraction_status,extraction_error FROM extra_logistics_attachments WHERE id=$1',[bad]))[0]).toEqual({extraction_status:'FAILED',extraction_error:'EVIDENCE_SOURCE_INTEGRITY_FAILED'});expect(extract).toHaveBeenCalledTimes(1);
  });

  it('archives only current human-confirmed responsibility, counts formal zero amounts once, and compensates a void without erasing facts',async()=>{
    const {primary,secondary,category,stage}=logisticsSetup;
    const expense=await logistics.save(null,{initiator_department_id:secondary,receiving_department_id:primary,customer_code:'SYNTHETIC_CUSTOMER',order_number:'SYNTHETIC_ORDER',item_codes:['SYNTHETIC_ITEM'],description:'合成正式零金额责任事实',estimated_amount:'0.00',subcategory_id:category,stage_ids:[stage],departments:[{client_key:'d',primary_department_id:primary,secondary_department_id:secondary,leader_id:user}],personnel:[{department_row_id:'d',user_id:user,position:'合成岗位'}]},randomUUID(),actor,true);
    const [definition]=await db.query("SELECT id,definition FROM abnormal_workflow_definitions WHERE tenant_id=$1 AND definition_code='EXTRA_LOGISTICS_APPROVAL'",[tenant]);
    const [instance]=await db.query("INSERT INTO abnormal_workflow_instances(tenant_id,definition_id,resource_code,business_id,initial_content_version,content_version,status,current_stage,definition_snapshot,created_by,updated_by) VALUES($1,$2::uuid,'extra-logistics-expenses',$3::uuid,1,1,'ACTIVE','LIU_LIQIU',$4::jsonb,$5::uuid,$5::text) RETURNING id",[tenant,definition.id,expense.id,JSON.stringify(definition.definition),user]);
    await db.query("UPDATE extra_logistics_expenses SET status='APPROVING',workflow_instance_id=$3::uuid,current_stage='LIU_LIQIU',company_ratio=100,department_ratio=0,personnel_ratio=0,third_party_ratio=0 WHERE tenant_id=$1 AND id=$2::uuid",[tenant,expense.id,instance.id]);
    let taskId:string='';for(const key of ['DEPARTMENT','MARKETING_FINANCE','ZHU_YONGYUAN','LIU_LIQIU']){const [task]=await db.query("INSERT INTO extra_logistics_approval_tasks(tenant_id,expense_id,workflow_instance_id,stage_key,assignee_id,represented_roles,content_version,status,due_at,completed_at) VALUES($1,$2::uuid,$3::uuid,$4,$5::uuid,'[\"合成审批角色\"]',1,'APPROVED',now()+interval '5 days',now()) RETURNING id",[tenant,expense.id,instance.id,key,user]);taskId=task.id;}
    const service=new ExtraLogisticsResponsibility(app),current=()=>db.query('SELECT * FROM extra_logistics_expenses WHERE id=$1',[expense.id]).then(rows=>rows[0]);
    const before=await current();expect(await db.transaction(m=>service.readyIn(m,before))).toMatchObject({ready:false});
    await db.query("INSERT INTO extra_logistics_approval_events(tenant_id,expense_id,workflow_instance_id,task_id,stage_key,actor_id,event_type,content_version,after_json) VALUES($1,$2::uuid,$3::uuid,$4::uuid,'LIU_LIQIU',$5::uuid,'APPROVED',1,'{\"financialConfirmed\":true}')",[tenant,expense.id,instance.id,taskId,user]);
    for(const [type,id] of [['DEPARTMENT',primary],['DEPARTMENT',secondary],['PERSONNEL',user]])await db.query("INSERT INTO extra_logistics_responsibility_decisions(tenant_id,expense_id,input_content_version,subject_type,subject_id,subject_name,primary_department_id,secondary_department_id,primary_department_name,secondary_department_name,confirmation_status,responsibility_nature,facts,causality,confirmed_by,confirmed_at,confirmed_content_version) VALUES($1,$2::uuid,1,$3,$4,'合成正式主体',$5::uuid,$6::uuid,'历史一级','历史二级','CONFIRMED','管理责任','已人工核实的实际偏差','已人工核实的因果关系',$7::uuid,now(),1)",[tenant,expense.id,type,id,primary,id===primary?null:secondary,user]);
    const spy=jest.spyOn(app,'auditIn').mockRejectedValueOnce(new Error('synthetic archive audit failure'));
    try{await expect(app.transaction(actor,m=>service.archiveIn(m,before,actor))).rejects.toMatchObject({status:500});}finally{spy.mockRestore();}
    expect(await db.query('SELECT document_id FROM abnormal_responsibility_sources WHERE source_document_id=$1',[expense.id])).toEqual([]);expect((await current()).status).toBe('APPROVING');
    const archived=await app.transaction(actor,m=>service.archiveIn(m,before,actor));expect(archived.ready).toBe(true);expect((await current()).status).toBe('ARCHIVED');
    const history=new ResponsibilityHistoryQuery(db),subjects=[{type:'PRIMARY_DEPARTMENT',id:primary},{type:'SECONDARY_DEPARTMENT',id:secondary},{type:'PERSONNEL',id:user}];
    const result=await history.batch({categoryCode:'EXTRA_LOGISTICS',subjects},actor);for(const subject of result.subjects)expect(subject).toMatchObject({verifiedTotalCount:1,verifiedCategoryCount:1});
    const testReader={...actor,isSystemAdmin:false,permissions:[],moduleAdminCodes:[],abnormalExpenseTestMode:true};
    const testModeResult=await history.batch({categoryCode:'EXTRA_LOGISTICS',subjects},testReader);
    expect(testModeResult.subjects.map((subject:ExpenseRow)=>[subject.verifiedTotalCount,subject.verifiedCategoryCount])).toEqual(result.subjects.map((subject:ExpenseRow)=>[subject.verifiedTotalCount,subject.verifiedCategoryCount]));
    const self=await history.batch({categoryCode:'EXTRA_LOGISTICS',subjects,excludedDocumentId:expense.id},actor);expect(self.subjects.every(subject=>subject.verifiedTotalCount===0)).toBe(true);
    const [facts]=await db.query("SELECT count(*) total,count(*) FILTER(WHERE bearing_amount=0) zeros FROM abnormal_responsibility_facts");expect(facts).toEqual({total:'3',zeros:'3'});
    const after=await current();await app.transaction(actor,async m=>{await service.retractIn(m,after,'VOID','合成受控作废',actor);await m.query("UPDATE extra_logistics_expenses SET status='VOID' WHERE id=$1",[expense.id]);});
    const voided=await history.batch({categoryCode:'EXTRA_LOGISTICS',subjects},actor);expect(voided.subjects.every(subject=>subject.verifiedTotalCount===0)).toBe(true);expect(await db.query('SELECT id FROM abnormal_responsibility_facts')).toHaveLength(3);
  });

  it('enqueues once in the business transaction and resolves only the current valid workflow recipient for the real dispatcher',async()=>{
    const expense=await syntheticExpense(),[definition]=await db.query("SELECT id,definition FROM abnormal_workflow_definitions WHERE tenant_id=$1 AND definition_code='EXTRA_LOGISTICS_APPROVAL'",[tenant]);
    const [instance]=await db.query("INSERT INTO abnormal_workflow_instances(tenant_id,definition_id,resource_code,business_id,initial_content_version,content_version,status,current_stage,definition_snapshot,created_by,updated_by) VALUES($1,$2::uuid,'extra-logistics-expenses',$3::uuid,1,1,'ACTIVE','DEPARTMENT',$4::jsonb,$5::uuid,$5::text) RETURNING id",[tenant,definition.id,expense.id,JSON.stringify(definition.definition),user]);
    await db.query("UPDATE extra_logistics_expenses SET status='APPROVING',document_no='YCWL20981231001',workflow_instance_id=$3::uuid,current_stage='DEPARTMENT',content_version=1 WHERE tenant_id=$1 AND id=$2::uuid",[tenant,expense.id,instance.id]);
    const [task]=await db.query("INSERT INTO extra_logistics_approval_tasks(tenant_id,expense_id,workflow_instance_id,stage_key,assignee_id,represented_roles,content_version,status,due_at) VALUES($1,$2::uuid,$3::uuid,'DEPARTMENT',$4::uuid,'[\"合成角色\"]',1,'PENDING',now()+interval '5 days') RETURNING id,due_at",[tenant,expense.id,instance.id,user]);
    await db.query("UPDATE users SET wechat_user_id='synthetic-no-real-delivery' WHERE id=$1",[user]);
    const notifications=new NotificationService(db),notice=new ExtraLogisticsNotifications(notifications),[row]=await db.query('SELECT * FROM extra_logistics_expenses WHERE id=$1',[expense.id]);
    const enqueue=()=>app.transaction(actor,m=>notice.enqueueIn(m,row,'ASSIGNED',user,actor,{taskId:task.id,dueAt:task.due_at}));
    expect((await enqueue()).created).toBe(true);expect((await enqueue()).created).toBe(false);
    const claims=await notifications.claimForDispatcher(tenant,'synthetic-dispatcher');expect(claims).toHaveLength(1);expect(claims[0].recipients).toHaveLength(1);expect(claims[0].recipients[0].userId).toBe(user);expect(claims[0].content).toContain('责任部门负责人会签');expect(claims[0].content).not.toContain(user);
    const stale=await app.transaction(actor,m=>notice.enqueueIn(m,row,'RECONFIRM',user,actor,{taskId:task.id,dueAt:task.due_at}));
    await db.query("UPDATE extra_logistics_approval_tasks SET status='APPROVED' WHERE id=$1",[task.id]);
    expect(await notifications.claimForDispatcher(tenant,'synthetic-dispatcher')).toEqual([]);
    expect((await db.query('SELECT status,last_error FROM notification_outbox WHERE id=$1',[stale.row.id]))[0]).toEqual({status:'FAILED',last_error:'EXTRA_LOGISTICS_NOT_DELIVERABLE'});
    const spy=jest.spyOn(notifications,'enqueueEvent').mockRejectedValueOnce(new Error('synthetic outbox unavailable'));
    try{await expect(app.transaction(actor,async m=>{await m.query("UPDATE extra_logistics_expenses SET shop_name='不应提交' WHERE id=$1",[expense.id]);await notice.enqueueIn(m,row,'COMPLETED',user,actor);})).rejects.toMatchObject({status:500});}finally{spy.mockRestore();}
    expect((await db.query('SELECT shop_name FROM extra_logistics_expenses WHERE id=$1',[expense.id]))[0].shop_name).toBeNull();
  });

  const submitWorkflow=async(secondLeader=user,extra:ExpenseRow={})=>{
    const {primary,secondary,category,stage}=logisticsSetup;
    await db.query("UPDATE organization_units SET approval_user_id=CASE WHEN id=$1 THEN $3::uuid ELSE $4::uuid END WHERE id IN ($1,$2)",[primary,secondary,secondLeader,user]);
    return logistics.save(null,{initiator_department_id:secondary,receiving_department_id:primary,customer_code:'SYNTHETIC_CUSTOMER',order_number:'SYNTHETIC_ORDER',item_codes:['SYNTHETIC_ITEM'],description:'合成持久审批衔接',estimated_amount:'100.00',subcategory_id:category,stage_ids:[stage],departments:[{client_key:'d1',primary_department_id:primary,secondary_department_id:secondary,leader_id:user},{client_key:'d2',primary_department_id:primary,leader_id:secondLeader}],personnel:[{department_row_id:'d1',user_id:user,position:'合成第一岗位',duties:'合成第一职责'},{department_row_id:'d2',user_id:user,position:'合成第二岗位',duties:'合成第二职责'}],...extra},randomUUID(),actor,true);
  };
  const workflowOutput:LogisticsAiOutput={...aiOutput,outcome:'SUGGESTION',questions:[],subjects:[]};
  const workflowJobs=()=>new ExtraLogisticsAiJobs(db,new ExtraLogisticsAiQuery(db,logistics,new ResponsibilityHistoryQuery(db)),new ExtraLogisticsAiAnalyzer({complete:async(_alias:string,_instructions:string,input:{subjects:Array<{type:string;id:string}>})=>({provider:'deepseek',modelId:'deepseek-flash',content:{...workflowOutput,subjects:input.subjects.map(subject=>({subject_type:subject.type,subject_id:subject.id,responsibility_nature:'合成待核实管理责任',facts:'合成拟核实的具体履职偏差',causality:'合成待人工核实因果',rule_references:[],evidence_ids:[],suggested_ratio:null}))},inputTokens:150,outputTokens:100,startedAt:new Date().toISOString(),finishedAt:new Date().toISOString(),providerRequestId:'synthetic-workflow'})} as never),app);
  it('keeps AI suggestions out of history and reports missing stable approval configuration without substituting an administrator',async()=>{
    await db.query("UPDATE extra_logistics_ai_jobs SET status='STALE' WHERE tenant_id=$1 AND status IN('QUEUED','RETRY','PROCESSING')",[tenant]);
    const created=await submitWorkflow(),workflow=new ExtraLogisticsWorkflow(logistics,app,new ExtraLogisticsNotifications(new NotificationService(db)));
    expect(await workflowJobs().processNext(tenant,async()=>actor,(...args)=>workflow.startIn(...args))).toEqual({status:'SUCCESS'});
    const [row]=await db.query('SELECT status,workflow_instance_id,workflow_definition_snapshot FROM extra_logistics_expenses WHERE id=$1',[created.id]);expect(row.status).toBe('CONFIG_ERROR');expect(row.workflow_definition_snapshot.configurationErrors[0]).toContain('营销中心负责人');
    expect(await db.query('SELECT id FROM extra_logistics_approval_tasks WHERE expense_id=$1',[created.id])).toEqual([]);
    const decisions=await db.query('SELECT subject_type,confirmation_status,department_snapshots,primary_department_id FROM extra_logistics_responsibility_decisions WHERE expense_id=$1',[created.id]);expect(decisions).toHaveLength(3);expect(decisions.every((decision:{confirmation_status:string})=>decision.confirmation_status==='SUGGESTED')).toBe(true);
    const person=decisions.find((decision:{subject_type:string})=>decision.subject_type==='PERSONNEL');expect(person.department_snapshots).toHaveLength(2);expect(person.primary_department_id).toBeNull();
    expect(await db.query('SELECT document_id FROM abnormal_responsibility_sources WHERE source_document_id=$1',[created.id])).toEqual([]);
  });
  it('starts a persistent parallel stage with one deduplicated user, all represented department roles and five calendar days',async()=>{
    const finance=randomUUID();await db.query("INSERT INTO organization_units(id,name,level,parent_id,leader_user_ids) VALUES($1::uuid,'合成财务组织',2,$2::uuid,$3::jsonb)",[finance,logisticsSetup.root,JSON.stringify([user])]);
    await db.query('UPDATE organization_units SET leader_user_ids=$2::jsonb WHERE id=$1',[logisticsSetup.primary,JSON.stringify([user])]);
    await db.query('UPDATE organization_units SET approval_user_id=$1 WHERE id=ANY($2::uuid[])',[user,[finance,logisticsSetup.primary,logisticsSetup.secondary]]);
    await app.save('abnormal-workflow-roles',null,{role_code:'MARKETING' ,department_id:logisticsSetup.primary,user_ids:[user]},randomUUID(),actor);await app.save('abnormal-workflow-roles',null,{role_code:'FINANCE',department_id:finance,user_ids:[user]},randomUUID(),actor);
    for(const role of ['ZHU_YONGYUAN','LIU_LIQIU','LIU_YIXIANG','CC_HUANG_KAILIANG','CC_JIANG_CAI_E']){const fixed=randomUUID();await db.query('INSERT INTO users(id,tenant_id,username,display_name) VALUES($1,$2,$3,$3)',[fixed,tenant,'synthetic_'+role]);await app.save('abnormal-workflow-roles',null,{role_code:role,user_ids:[fixed]},randomUUID(),actor);}
    const created=await submitWorkflow(),workflow=new ExtraLogisticsWorkflow(logistics,app,new ExtraLogisticsNotifications(new NotificationService(db)));
    expect(await workflowJobs().processNext(tenant,async()=>actor,(...args)=>workflow.startIn(...args))).toEqual({status:'SUCCESS'});
    const [row]=await db.query('SELECT * FROM extra_logistics_expenses WHERE id=$1',[created.id]);expect(row.status).toBe('APPROVING');expect(row.current_stage).toBe('DEPARTMENT');
    const tasks=await db.query('SELECT * FROM extra_logistics_approval_tasks WHERE expense_id=$1',[created.id]);expect(tasks).toHaveLength(1);expect(tasks[0].assignee_id).toBe(user);expect(tasks[0].represented_roles).toHaveLength(2);
    expect(new Date(tasks[0].due_at).getTime()-new Date(tasks[0].created_at).getTime()).toBeGreaterThan(5*86400000-1000);expect(new Date(tasks[0].due_at).getTime()-new Date(tasks[0].created_at).getTime()).toBeLessThan(5*86400000+1000);
    const snapshot=row.workflow_definition_snapshot;expect(snapshot.assignments.MARKETING_FINANCE).toHaveLength(1);expect(snapshot.assignments.MARKETING_FINANCE[0].roles).toEqual(['FINANCE','MARKETING']);expect(snapshot.ccUserIds).toHaveLength(2);expect(snapshot.definition.deadline).toMatchObject({value:5,unit:'CALENDAR_DAY'});
    expect(await db.query("SELECT id FROM notification_outbox WHERE payload->>'taskId'=$1",[tasks[0].id])).toHaveLength(1);
    expect(await db.query("SELECT id FROM extra_logistics_responsibility_decisions WHERE expense_id=$1 AND confirmation_status='CONFIRMED'",[created.id])).toEqual([]);
  });

  it('repairs a configuration-error instance without rerunning AI, changing content version or duplicating stage tasks',async()=>{
    const [before]=await db.query("SELECT * FROM extra_logistics_expenses WHERE tenant_id=$1 AND status='CONFIG_ERROR' ORDER BY created_at LIMIT 1",[tenant]);
    const workflow=new ExtraLogisticsWorkflow(logistics,app,new ExtraLogisticsNotifications(new NotificationService(db))),key=randomUUID(),body={expectedVersion:before.version,reason:'合成已核实固定审批人员及组织配置'};
    await expect(workflow.resumeConfiguration(before.id,body,randomUUID(),{...actor,isSystemAdmin:false,permissions:[]})).rejects.toMatchObject({status:403});
    const result=await workflow.resumeConfiguration(before.id,body,key,actor);expect(result.status).toBe('APPROVING');
    const [after]=await db.query('SELECT * FROM extra_logistics_expenses WHERE id=$1',[before.id]);expect(after.workflow_instance_id).toBe(before.workflow_instance_id);expect(after.content_version).toBe(before.content_version);
    const tasks=await db.query('SELECT id,due_at FROM extra_logistics_approval_tasks WHERE expense_id=$1',[before.id]);expect(tasks).toHaveLength(1);
    expect(await workflow.resumeConfiguration(before.id,body,key,actor)).toMatchObject({id:before.id,repeated:true});expect(await db.query('SELECT id,due_at FROM extra_logistics_approval_tasks WHERE expense_id=$1',[before.id])).toEqual(tasks);
    expect(await db.query('SELECT id FROM extra_logistics_ai_runs WHERE expense_id=$1',[before.id])).toHaveLength(1);
  });
  it('rolls a failed workflow/outbox transition back while retaining the completed model snapshot and real usage as a technical retry',async()=>{
    const created=await submitWorkflow(),notifications=new NotificationService(db),workflow=new ExtraLogisticsWorkflow(logistics,app,new ExtraLogisticsNotifications(notifications)),spy=jest.spyOn(notifications,'enqueueEvent').mockRejectedValueOnce(new Error('synthetic transactional outbox failure'));
    try{expect(await workflowJobs().processNext(tenant,async()=>actor,(...args)=>workflow.startIn(...args))).toEqual({status:'RETRY'});}finally{spy.mockRestore();}
    const [row]=await db.query('SELECT status,workflow_instance_id FROM extra_logistics_expenses WHERE id=$1',[created.id]);expect(row).toEqual({status:'AI_PENDING',workflow_instance_id:null});
    expect(await db.query('SELECT id FROM abnormal_workflow_instances WHERE business_id=$1',[created.id])).toEqual([]);expect(await db.query('SELECT id FROM extra_logistics_approval_tasks WHERE expense_id=$1',[created.id])).toEqual([]);
    const [run]=await db.query('SELECT status,error_code,input_tokens,output_tokens,analysis FROM extra_logistics_ai_runs WHERE expense_id=$1',[created.id]);expect(run).toMatchObject({status:'FAILED',error_code:'AI_WORKFLOW_UNAVAILABLE',input_tokens:150,output_tokens:100});expect(run.analysis.output.outcome).toBe('SUGGESTION');
    expect(await db.query('SELECT record_id FROM abnormal_policy_references WHERE expense_id=$1',[created.id])).not.toHaveLength(0);
    await db.query("UPDATE extra_logistics_ai_jobs SET status='STALE' WHERE expense_id=$1",[created.id]);
  });

  const approvalServices=()=>{
    const notices=new ExtraLogisticsNotifications(new NotificationService(db)),workflow=new ExtraLogisticsWorkflow(logistics,app,notices);
    return {workflow,approval:new ExtraLogisticsApprovalApplication(logistics,app,workflow,new ExtraLogisticsResponsibility(app),notices)};
  };
  const freshApproval=async(secondLeader=user,extra:ExpenseRow={})=>{
    await db.query("UPDATE extra_logistics_ai_jobs SET status='STALE' WHERE tenant_id=$1 AND status IN('QUEUED','RETRY','PROCESSING')",[tenant]);
    const created=await submitWorkflow(secondLeader,extra),services=approvalServices();
    expect(await workflowJobs().processNext(tenant,async()=>actor,(...args)=>services.workflow.startIn(...args))).toEqual({status:'SUCCESS'});
    return {id:created.id,...services};
  };
  const currentApproval=async(id:string)=>{
    const [expense]=await db.query('SELECT * FROM extra_logistics_expenses WHERE id=$1',[id]);
    const tasks=await db.query("SELECT * FROM extra_logistics_approval_tasks WHERE expense_id=$1 AND workflow_instance_id=$2 AND stage_key=$3 AND status='PENDING' ORDER BY id",[id,expense.workflow_instance_id,expense.current_stage]);return {expense,tasks};
  };
  const ownActor=(id:string):ExpenseActor=>({...actor,isSystemAdmin:false,permissions:[],userId:id});
  const approveBody=(expense:any,task:any,more:Record<string,unknown>={})=>({action:'APPROVE',expectedVersion:expense.version,taskVersion:task.version,...more});
  it('uses real assigned human approvals, four exact pools and zero-amount confirmed facts to archive once and enqueue CC',async()=>{
    const {id,approval}=await freshApproval();let {expense,tasks}=await currentApproval(id);
    const decisions=await db.query('SELECT id FROM extra_logistics_responsibility_decisions WHERE expense_id=$1',[id]);
    const body=approveBody(expense,tasks[0],{changes:{actual_amount:'5000.00',company_ratio:'100.0',department_ratio:'0.0',personnel_ratio:'0.0',third_party_ratio:'0.0'},changeReason:'合成人工核实本单成本和四方承担',confirmDecisionIds:decisions.map((d:any)=>d.id),confirmFinancial:true,opinion:'合成事实已核实'}),key=randomUUID();
    await expect(approval.act(tasks[0].id,body,randomUUID(),{...actor,userId:expense.workflow_definition_snapshot.assignments.ZHU_YONGYUAN[0].userId})).rejects.toMatchObject({status:403});
    const result=await approval.act(tasks[0].id,body,key,ownActor(tasks[0].assignee_id));expect(result.status).toBe('APPROVING');
    expect(await approval.act(tasks[0].id,body,key,ownActor(tasks[0].assignee_id))).toMatchObject({repeated:true});
    for(const stage of ['MARKETING_FINANCE','ZHU_YONGYUAN','LIU_LIQIU']){
      ({expense,tasks}=await currentApproval(id));expect(expense.current_stage).toBe(stage);expect(tasks).toHaveLength(1);
      await approval.act(tasks[0].id,approveBody(expense,tasks[0],{confirmFinancial:true}),randomUUID(),ownActor(tasks[0].assignee_id));
    }
    ({expense}=await currentApproval(id));expect(expense.status).toBe('ARCHIVED');expect(expense.actual_amount).toBe('5000.00');
    expect(await db.query("SELECT id FROM extra_logistics_approval_tasks WHERE expense_id=$1 AND stage_key='LIU_YIXIANG'",[id])).toEqual([]);
    const [source]=await db.query("SELECT document_id FROM abnormal_responsibility_sources WHERE source_system='KDOS_EXTRA_LOGISTICS' AND source_document_id=$1",[id]);
    expect(await db.query('SELECT bearing_amount FROM abnormal_responsibility_facts WHERE document_id=$1',[source.document_id])).toEqual([{bearing_amount:'0.00'},{bearing_amount:'0.00'},{bearing_amount:'0.00'}]);
    expect(await db.query("SELECT id FROM notification_outbox WHERE payload->>'expenseId'=$1 AND payload->>'kind'='CC'",[id])).toHaveLength(2);
    expect((await db.query('SELECT company_amount,department_amount,personnel_amount,third_party_amount FROM extra_logistics_expenses WHERE id=$1',[id]))[0]).toEqual({company_amount:'5000.00',department_amount:'0.00',personnel_amount:'0.00',third_party_amount:'0.00'});
  });
  it('preserves no-op versions, saves and clears an opinion, and rejects readonly changes, missing reasons and stale versions',async()=>{
    const {id,approval}=await freshApproval();let {expense,tasks}=await currentApproval(id),task=tasks[0];
    const count=(await db.query('SELECT id FROM extra_logistics_approval_events WHERE expense_id=$1',[id])).length;
    const noOp=await approval.act(task.id,approveBody(expense,task,{action:'SAVE'}),randomUUID(),ownActor(task.assignee_id));expect(noOp.version).toBe(expense.version);
    expect(await db.query('SELECT id FROM extra_logistics_approval_events WHERE expense_id=$1',[id])).toHaveLength(count);
    await expect(approval.act(task.id,approveBody(expense,task,{changes:{description:'非法改原始信息'}}),randomUUID(),ownActor(task.assignee_id))).rejects.toMatchObject({status:400});
    await expect(approval.act(task.id,approveBody(expense,task,{action:'SAVE',changes:{actual_amount:'120.00'}}),randomUUID(),ownActor(task.assignee_id))).rejects.toThrow('修改实际金额');
    const stale=approveBody(expense,task,{action:'SAVE',opinion:'旧意见'});
    await approval.act(task.id,stale,randomUUID(),ownActor(task.assignee_id));
    await expect(approval.act(task.id,stale,randomUUID(),ownActor(task.assignee_id))).rejects.toMatchObject({status:409});
    ({expense,tasks}=await currentApproval(id));task=tasks[0];await approval.act(task.id,approveBody(expense,task,{action:'SAVE',opinion:null}),randomUUID(),ownActor(task.assignee_id));
    expect((await db.query("SELECT opinion FROM extra_logistics_approval_events WHERE task_id=$1 AND event_type='DRAFT_SAVED' ORDER BY created_at DESC,id DESC LIMIT 1",[task.id]))[0].opinion).toBeNull();
  });
  it('does not turn timeouts into human approval or responsibility history and processes each overdue stage once',async()=>{
    const {id,approval}=await freshApproval();
    for(const stage of ['DEPARTMENT','MARKETING_FINANCE','ZHU_YONGYUAN','LIU_LIQIU']){
      const {expense,tasks}=await currentApproval(id);expect(expense.current_stage).toBe(stage);
      await db.query("UPDATE extra_logistics_approval_tasks SET due_at=clock_timestamp()-interval '1 second' WHERE id=ANY($1::uuid[])",[tasks.map((t:any)=>t.id)]);
      await expect(approval.act(tasks[0].id,approveBody(expense,tasks[0]),randomUUID(),ownActor(tasks[0].assignee_id))).rejects.toMatchObject({status:409});
      await approval.timeoutDue(actor);expect(await approval.timeoutDue(actor)).toEqual({expired:0});
    }
    const {expense}=await currentApproval(id);expect(expense.status).toBe('PENDING_REVIEW');
    expect(await db.query("SELECT id FROM extra_logistics_approval_events WHERE expense_id=$1 AND event_type='APPROVED'",[id])).toEqual([]);
    const events=await db.query("SELECT actor_id,after_json FROM extra_logistics_approval_events WHERE expense_id=$1 AND event_type='TIMED_OUT'",[id]);expect(events).toHaveLength(4);expect(events.every((e:any)=>e.actor_id===null&&e.after_json.financialConfirmed===false)).toBe(true);
    expect(await db.query('SELECT document_id FROM abnormal_responsibility_sources WHERE source_document_id=$1',[id])).toEqual([]);
  });
  it('returns to the initiator without rewriting original data or discarding the prior task and immutable opinion',async()=>{
    const {id,approval}=await freshApproval(),{expense,tasks}=await currentApproval(id),task=tasks[0];
    await expect(approval.act(task.id,approveBody(expense,task,{action:'RETURN'}),randomUUID(),ownActor(task.assignee_id))).rejects.toThrow('必须填写原因');
    const result=await approval.act(task.id,approveBody(expense,task,{action:'RETURN',opinion:'请补充合成实际履职证据'}),randomUUID(),ownActor(task.assignee_id));expect(result.status).toBe('RETURNED');
    const [after]=await db.query('SELECT * FROM extra_logistics_expenses WHERE id=$1',[id]);expect(after.description).toBe(expense.description);expect(after.content_version).toBe(expense.content_version);expect(after.document_no).toBe(expense.document_no);
    expect((await db.query('SELECT status FROM extra_logistics_approval_tasks WHERE id=$1',[task.id]))[0].status).toBe('RETURNED');
    expect(await db.query("SELECT opinion FROM extra_logistics_approval_events WHERE task_id=$1 AND event_type='RETURNED'",[task.id])).toEqual([{opinion:'请补充合成实际履职证据'}]);
  });

  it('reopens all same-stage human approvals on a new content version while retaining the original deadlines and old opinions',async()=>{
    const other=randomUUID();await db.query("INSERT INTO users(id,tenant_id,username,display_name) VALUES($1,$2,'synthetic_parallel','合成第二会签人')",[other,tenant]);
    const {id,approval}=await freshApproval(other);let {expense,tasks}=await currentApproval(id);expect(tasks).toHaveLength(2);
    const first=tasks.find((t:any)=>t.assignee_id===user),second=tasks.find((t:any)=>t.assignee_id===other),deadlines=Object.fromEntries(tasks.map((t:any)=>[t.id,new Date(t.due_at).toISOString()]));
    const decisions=await db.query('SELECT id FROM extra_logistics_responsibility_decisions WHERE expense_id=$1',[id]);
    await approval.act(first.id,approveBody(expense,first,{changes:{company_ratio:'100',department_ratio:'0',personnel_ratio:'0',third_party_ratio:'0'},changeReason:'合成四方分配核实',confirmDecisionIds:decisions.map((d:any)=>d.id),confirmFinancial:true,opinion:'第一会签人确认上一版本'}),randomUUID(),ownActor(user));
    ({expense,tasks}=await currentApproval(id));expect(tasks).toHaveLength(1);const oldBody=approveBody(expense,tasks[0]);
    await approval.act(second.id,approveBody(expense,tasks[0],{action:'SAVE',changes:{actual_amount:'101.00'},changeReason:'合成实际成本复核增加1元'}),randomUUID(),ownActor(other));
    ({expense,tasks}=await currentApproval(id));expect(tasks).toHaveLength(2);expect(tasks.every((t:any)=>t.content_version===expense.content_version&&new Date(t.due_at).toISOString()===deadlines[t.id])).toBe(true);
    await expect(approval.act(second.id,oldBody,randomUUID(),ownActor(other))).rejects.toMatchObject({status:409});
    expect(await db.query("SELECT opinion FROM extra_logistics_approval_events WHERE task_id=$1 AND event_type='APPROVED'",[first.id])).toEqual([{opinion:'第一会签人确认上一版本'}]);
    expect(await db.query("SELECT id FROM extra_logistics_responsibility_decisions WHERE expense_id=$1 AND confirmation_status='CONFIRMED'",[id])).toEqual([]);
    const body=approveBody(expense,tasks.find((t:any)=>t.assignee_id===user),{confirmDecisionIds:decisions.map((d:any)=>d.id),confirmFinancial:true});
    await approval.act(first.id,body,randomUUID(),ownActor(user));({expense,tasks}=await currentApproval(id));expect(expense.current_stage).toBe('DEPARTMENT');
    await approval.act(second.id,approveBody(expense,tasks[0],{confirmFinancial:true}),randomUUID(),ownActor(other));
    expect((await currentApproval(id)).expense.current_stage).toBe('MARKETING_FINANCE');
    expect(await db.query("SELECT id FROM notification_outbox WHERE payload->>'expenseId'=$1 AND payload->>'kind'='RECONFIRM'",[id])).toHaveLength(3);
  });
  it('requires the actual greater-than-5000 final stage and keeps unresolved AI subjects out of formally archived history',async()=>{
    const {id,approval}=await freshApproval();let {expense,tasks}=await currentApproval(id);
    await approval.act(tasks[0].id,approveBody(expense,tasks[0],{changes:{actual_amount:'5000.01',company_ratio:'100',department_ratio:'0',personnel_ratio:'0',third_party_ratio:'0'},changeReason:'合成核实超过5000元',confirmFinancial:true}),randomUUID(),ownActor(tasks[0].assignee_id));
    for(const stage of ['MARKETING_FINANCE','ZHU_YONGYUAN','LIU_LIQIU','LIU_YIXIANG']){({expense,tasks}=await currentApproval(id));expect(expense.current_stage).toBe(stage);await approval.act(tasks[0].id,approveBody(expense,tasks[0],{confirmFinancial:true}),randomUUID(),ownActor(tasks[0].assignee_id));}
    ({expense}=await currentApproval(id));expect(expense.status).toBe('PENDING_REVIEW');
    const [event]=await db.query("SELECT after_json FROM extra_logistics_approval_events WHERE expense_id=$1 AND event_type='PENDING_REVIEW' ORDER BY created_at DESC LIMIT 1",[id]);expect(event.after_json.reason).toContain('责任建议');
    expect(await db.query('SELECT document_id FROM abnormal_responsibility_sources WHERE source_document_id=$1',[id])).toEqual([]);
  });

  it('serves actual public task rows and frozen detail only to the assigned person or explicitly scoped readers with field cropping',async()=>{
    const {id,approval}=await freshApproval(),{expense,tasks}=await currentApproval(id),task=tasks[0],registry=new TableFilterRegistry(),query=new ExtraLogisticsApprovalQuery(db,registry,logistics,app);query.onModuleInit();
    const controller=new TableFilterController(new FieldCandidateService(db),registry,{listEnabled:async()=>[]} as never,db),request=(who:ExpenseActor)=>({user:{...who,sub:who.userId,tenantId:who.tenantId},headers:{}} as never);
    const list=await controller.rows({resource:'extra-logistics-approval-tasks',search:expense.document_no,pageSize:'100'},request(ownActor(user)));expect(list.rows).toHaveLength(1);expect(list.rows[0]).toMatchObject({id:task.id,canUpdate:true,document_no:expense.document_no,status:'PENDING'});
    const reader=expense.workflow_definition_snapshot.assignments.ZHU_YONGYUAN[0].userId;
    await expect(query.detail(task.id,ownActor(reader))).rejects.toMatchObject({status:404});
    const fields=extraLogisticsApprovalFields.filter(field=>!['actual_amount','personnel_ratio','personnel_amount','opinion','financial_confirmation'].includes(field.key)).map(field=>`extra-logistics-approval-tasks:${field.key}:read`);
    const limited:ExpenseActor={...ownActor(reader),permissions:['extra-logistics-approval-tasks:*:read',...fields],tableDataScopes:[{resource:'extra-logistics-approval-tasks',scope:'ALL',actions:['read']}]};
    let detail=await query.detail(task.id,limited);expect(detail).not.toHaveProperty('actual_amount');expect(detail.canUpdate).toBe(false);expect(detail.description).toBe('合成持久审批衔接');
    const denied={...limited,tableDataScopes:[{resource:'extra-logistics-approval-tasks',scope:'CUSTOM',rules:[{fieldKey:'assignee_id',operator:'EQ',value:reader}]}]};await expect(query.detail(task.id,denied)).rejects.toMatchObject({status:404});
    await approval.act(task.id,approveBody(expense,task,{action:'SAVE',changes:{company_ratio:'100',department_ratio:'0',personnel_ratio:'0',third_party_ratio:'0'},changeReason:'合成人工核实',opinion:'合成受保护意见'}),randomUUID(),ownActor(user));
    detail=await query.detail(task.id,limited);const saved=detail.approval_history.find((e:any)=>e.event_type==='DRAFT_SAVED');expect(saved.after_json.financial).not.toHaveProperty('actual_amount');expect(saved.after_json.financial).not.toHaveProperty('personnel_ratio');expect(saved).not.toHaveProperty('opinion','合成受保护意见');expect(saved.after_json).not.toHaveProperty('financialConfirmed');expect(detail.responsibility_decisions.find((d:any)=>d.subject_type==='PERSONNEL')).not.toHaveProperty('ratio');
    const current=await currentApproval(id);await approval.act(task.id,approveBody(current.expense,current.tasks[0],{action:'RETURN',opinion:'合成原始信息需补充'}),randomUUID(),ownActor(user));
    const [returned]=await db.query('SELECT version FROM extra_logistics_expenses WHERE id=$1',[id]);await logistics.save(id,{expectedVersion:returned.version,description:'发起人补充后的新原始版本'},randomUUID(),actor);
    detail=await query.detail(task.id,ownActor(user));expect(detail.description).toBe('合成持久审批衔接');expect(detail.canUpdate).toBe(false);expect(detail.status).toBe('RETURNED');
  });

  it('opens an explicit human review cycle from pending verification without rewriting old timeouts or treating them as approval',async()=>{
    const {id,approval}=await freshApproval();
    for(let stage=0;stage<4;stage++){const {tasks}=await currentApproval(id);await db.query("UPDATE extra_logistics_approval_tasks SET due_at=now()-interval '1 second' WHERE id=ANY($1::uuid[])",[tasks.map((t:any)=>t.id)]);await approval.timeoutDue(actor);}
    let {expense}=await currentApproval(id);expect(expense.status).toBe('PENDING_REVIEW');const old=await db.query('SELECT id,status,due_at,version FROM extra_logistics_approval_tasks WHERE expense_id=$1 ORDER BY id',[id]),body={expectedVersion:expense.version,reason:'合成财务发起专门人工复核，逐节点核验实际责任'},key=randomUUID();
    await expect(approval.reopenReview(id,body,randomUUID(),ownActor(expense.workflow_definition_snapshot.assignments.ZHU_YONGYUAN[0].userId))).rejects.toMatchObject({status:403});
    await approval.reopenReview(id,body,key,ownActor(user));expect(await approval.reopenReview(id,body,key,ownActor(user))).toMatchObject({repeated:true});
    expect(await db.query('SELECT id,status,due_at,version FROM extra_logistics_approval_tasks WHERE id=ANY($1::uuid[]) ORDER BY id',[old.map((t:any)=>t.id)])).toEqual(old);
    let current=await currentApproval(id);expect(current.tasks).toHaveLength(1);expect(current.tasks[0].review_round).toBe(1);
    const decisions=await db.query('SELECT id FROM extra_logistics_responsibility_decisions WHERE expense_id=$1',[id]);
    await approval.act(current.tasks[0].id,approveBody(current.expense,current.tasks[0],{changes:{company_ratio:'100',department_ratio:'0',personnel_ratio:'0',third_party_ratio:'0'},changeReason:'合成实际人工核实四方责任',confirmDecisionIds:decisions.map((d:any)=>d.id),confirmFinancial:true}),randomUUID(),ownActor(user));
    for(let stage=0;stage<3;stage++){current=await currentApproval(id);await approval.act(current.tasks[0].id,approveBody(current.expense,current.tasks[0],{confirmFinancial:true}),randomUUID(),ownActor(current.tasks[0].assignee_id));}
    ({expense}=await currentApproval(id));expect(expense.status).toBe('ARCHIVED');
    expect(await db.query("SELECT id FROM extra_logistics_approval_events WHERE expense_id=$1 AND event_type='TIMED_OUT'",[id])).toHaveLength(4);expect(await db.query("SELECT id FROM extra_logistics_approval_events WHERE expense_id=$1 AND event_type='APPROVED'",[id])).toHaveLength(4);
    expect(await db.query('SELECT document_id FROM abnormal_responsibility_sources WHERE source_document_id=$1',[id])).toHaveLength(1);
  });

  const completeStages=async(id:string,approval:ExtraLogisticsApprovalApplication,firstExtra:Record<string,unknown>={})=>{
    let current=await currentApproval(id);const decisions=await db.query('SELECT id FROM extra_logistics_responsibility_decisions WHERE expense_id=$1 AND input_content_version=$2',[id,current.expense.content_version]);
    await approval.act(current.tasks[0].id,approveBody(current.expense,current.tasks[0],{changes:{company_ratio:'100',department_ratio:'0',personnel_ratio:'0',third_party_ratio:'0'},changeReason:'合成人工确认四方及零金额责任事实',confirmDecisionIds:decisions.map((d:any)=>d.id),confirmFinancial:true,...firstExtra}),randomUUID(),ownActor(current.tasks[0].assignee_id));
    for(let stage=0;stage<3;stage++){current=await currentApproval(id);await approval.act(current.tasks[0].id,approveBody(current.expense,current.tasks[0],{confirmFinancial:true}),randomUUID(),ownActor(current.tasks[0].assignee_id));}
    return currentApproval(id);
  };
  it('blocks archival on a retired fixed CC recipient and resumes after configuration repair without rebuilding completed human tasks',async()=>{
    const {id,approval}=await freshApproval();let current=await currentApproval(id);const decisions=await db.query('SELECT id FROM extra_logistics_responsibility_decisions WHERE expense_id=$1',[id]);
    await approval.act(current.tasks[0].id,approveBody(current.expense,current.tasks[0],{changes:{company_ratio:'100',department_ratio:'0',personnel_ratio:'0',third_party_ratio:'0'},changeReason:'合成人工核实',confirmDecisionIds:decisions.map((d:any)=>d.id),confirmFinancial:true}),randomUUID(),ownActor(current.tasks[0].assignee_id));
    for(let stage=0;stage<2;stage++){current=await currentApproval(id);await approval.act(current.tasks[0].id,approveBody(current.expense,current.tasks[0],{confirmFinancial:true}),randomUUID(),ownActor(current.tasks[0].assignee_id));}
    current=await currentApproval(id);const recipient=current.expense.workflow_definition_snapshot.ccUserIds[0];await db.query('UPDATE users SET enabled=false WHERE id=$1',[recipient]);
    await approval.act(current.tasks[0].id,approveBody(current.expense,current.tasks[0],{confirmFinancial:true}),randomUUID(),ownActor(current.tasks[0].assignee_id));
    current=await currentApproval(id);expect(current.expense.status).toBe('CONFIG_ERROR');expect(current.expense.workflow_definition_snapshot.completionPending).toBe(true);expect(await db.query('SELECT document_id FROM abnormal_responsibility_sources WHERE source_document_id=$1',[id])).toEqual([]);
    const tasks=await db.query('SELECT id,status,due_at,version FROM extra_logistics_approval_tasks WHERE expense_id=$1 ORDER BY id',[id]);
    await db.query('UPDATE users SET enabled=true WHERE id=$1',[recipient]);const result=await approval.resumeConfiguration(id,{expectedVersion:current.expense.version,reason:'合成核实固定抄送人员已恢复'},randomUUID(),actor);expect(result.status).toBe('ARCHIVED');
    expect(await db.query('SELECT id,status,due_at,version FROM extra_logistics_approval_tasks WHERE expense_id=$1 ORDER BY id',[id])).toEqual(tasks);expect(await db.query("SELECT id FROM notification_outbox WHERE payload->>'expenseId'=$1 AND payload->>'kind'='CC'",[id])).toHaveLength(2);
  });
  it('rejudges using one canonical document, retains old confirmed facts and AI snapshots, and counts only the latest formally approved revision',async()=>{
    const {id,approval,workflow}=await freshApproval();let {expense}=await completeStages(id,approval);expect(expense.status).toBe('ARCHIVED');
    const notices=new ExtraLogisticsNotifications(new NotificationService(db)),lifecycle=new ExtraLogisticsLifecycle(logistics,app,workflow,new ExtraLogisticsResponsibility(app),notices),history=new ResponsibilityHistoryQuery(db),input={categoryCode:'EXTRA_LOGISTICS',subjects:[{type:'PERSONNEL',id:user}]},before=await history.batch(input,actor);
    const [source]=await db.query('SELECT document_id FROM abnormal_responsibility_sources WHERE source_document_id=$1',[id]),oldFacts=await db.query('SELECT * FROM abnormal_responsibility_facts WHERE document_id=$1 ORDER BY id',[source.document_id]),oldRuns=await db.query('SELECT * FROM extra_logistics_ai_runs WHERE expense_id=$1 ORDER BY id',[id]),body={expectedVersion:expense.version,action:'REJUDGE',reason:'合成可靠新证据申请重新核验个人责任'},key=randomUUID();
    await expect(lifecycle.act(id,body,randomUUID(),ownActor(user))).rejects.toMatchObject({status:403});
    const spy=jest.spyOn(app,'auditIn').mockRejectedValueOnce(new Error('synthetic audit failure'));try{await expect(lifecycle.act(id,body,randomUUID(),actor)).rejects.toMatchObject({status:500});}finally{spy.mockRestore();}
    expect((await currentApproval(id)).expense.status).toBe('ARCHIVED');
    await lifecycle.act(id,body,key,actor);expect(await lifecycle.act(id,body,key,actor)).toMatchObject({repeated:true});
    expect((await history.batch(input,actor)).subjects[0].verifiedTotalCount).toBe(before.subjects[0].verifiedTotalCount!-1);
    ({expense}=await currentApproval(id));await logistics.save(id,{expectedVersion:expense.version,description:'合成新证据表明人员已实际履职，重新完整核验'},randomUUID(),actor,true);
    await db.query("UPDATE extra_logistics_ai_jobs SET status='STALE' WHERE tenant_id=$1 AND expense_id<>$2 AND status IN('QUEUED','RETRY','PROCESSING')",[tenant,id]);
    expect(await workflowJobs().processNext(tenant,async()=>actor,(...args)=>workflow.startIn(...args))).toEqual({status:'SUCCESS'});
    let current=await currentApproval(id);const decisions=await db.query('SELECT id,subject_type FROM extra_logistics_responsibility_decisions WHERE expense_id=$1 AND input_content_version=$2',[id,current.expense.content_version]);
    await completeStages(id,approval,{confirmDecisionIds:decisions.filter((d:any)=>d.subject_type!=='PERSONNEL').map((d:any)=>d.id),decisions:decisions.filter((d:any)=>d.subject_type==='PERSONNEL').map((d:any)=>({id:d.id,confirmation_status:'EXCLUDED'})),changeReason:'合成新证据排除人员责任，部门管理责任经人工核实仍成立'});
    current=await currentApproval(id);expect(current.expense.status).toBe('ARCHIVED');expect((await db.query('SELECT current_revision,status FROM abnormal_responsibility_documents WHERE id=$1',[source.document_id]))[0]).toEqual({current_revision:2,status:'CONFIRMED'});
    expect(await db.query('SELECT document_id FROM abnormal_responsibility_sources WHERE source_document_id=$1',[id])).toEqual([source]);expect(await db.query('SELECT * FROM abnormal_responsibility_facts WHERE document_id=$1 AND responsibility_revision=1 ORDER BY id',[source.document_id])).toEqual(oldFacts);
    expect(await db.query('SELECT * FROM extra_logistics_ai_runs WHERE id=ANY($1::uuid[]) ORDER BY id',[oldRuns.map((r:any)=>r.id)])).toEqual(oldRuns);
    expect((await history.batch(input,actor)).subjects[0].verifiedTotalCount).toBe(before.subjects[0].verifiedTotalCount!-1);
    const captured=await db.transaction(m=>history.captureIn(m,input,actor));expect(captured.records.some(record=>record.id===source.document_id)).toBe(false);
    const archived=current.expense,voidBody={expectedVersion:archived.version,action:'VOID',reason:'合成管理员经核实作废本单'};await lifecycle.act(id,voidBody,randomUUID(),actor);expect((await currentApproval(id)).expense.status).toBe('VOID');expect((await db.query('SELECT status FROM abnormal_responsibility_documents WHERE id=$1',[source.document_id]))[0].status).toBe('VOID');expect(await db.query('SELECT id FROM abnormal_responsibility_facts WHERE document_id=$1',[source.document_id])).toHaveLength(5);
  });

  it('keeps an earlier signed task on its own financial snapshot when a later serial stage changes the current instance',async()=>{
    const {id,approval}=await freshApproval();let current=await currentApproval(id);const first=current.tasks[0],decisions=await db.query('SELECT id FROM extra_logistics_responsibility_decisions WHERE expense_id=$1',[id]);
    await approval.act(first.id,approveBody(current.expense,first,{changes:{company_ratio:'100',department_ratio:'0',personnel_ratio:'0',third_party_ratio:'0'},changeReason:'合成第一阶段实际核实',confirmDecisionIds:decisions.map((d:any)=>d.id),confirmFinancial:true}),randomUUID(),ownActor(user));
    current=await currentApproval(id);await approval.act(current.tasks[0].id,approveBody(current.expense,current.tasks[0],{changes:{actual_amount:'120.00'},changeReason:'合成财务后续核实120元',confirmDecisionIds:decisions.map((d:any)=>d.id),confirmFinancial:true}),randomUUID(),ownActor(current.tasks[0].assignee_id));
    const registry=new TableFilterRegistry(),query=new ExtraLogisticsApprovalQuery(db,registry,logistics,app);query.onModuleInit();const old=await query.detail(first.id,ownActor(user));expect(old.actual_amount).toBe('100.00');expect(old.company_amount).toBe('100.00');expect(old.canUpdate).toBe(false);
    const [latest]=await db.query('SELECT actual_amount,company_amount FROM extra_logistics_expenses WHERE id=$1',[id]);expect(latest).toEqual({actual_amount:'120.00',company_amount:'120.00'});
    expect((await db.query('SELECT review_snapshot FROM extra_logistics_approval_tasks WHERE id=$1',[first.id]))[0].review_snapshot.actual_amount).toBe('100.00');
  });

  it('recomputes exact subject pools and requires a dedicated full human review after a later increase in personal liability',async()=>{
    const {id,approval}=await freshApproval();let current=await currentApproval(id);const decisions=await db.query('SELECT id,subject_type FROM extra_logistics_responsibility_decisions WHERE expense_id=$1 ORDER BY id',[id]),ids=decisions.map((d:any)=>d.id);
    await approval.act(current.tasks[0].id,approveBody(current.expense,current.tasks[0],{changes:{company_ratio:'50',department_ratio:'20',personnel_ratio:'30',third_party_ratio:'0'},decisions:decisions.map((d:any)=>({id:d.id,ratio:d.subject_type==='PERSONNEL'?'100':'50'})),changeReason:'合成经核实的具体经济责任及池内分摊',confirmDecisionIds:ids,confirmFinancial:true}),randomUUID(),ownActor(current.tasks[0].assignee_id));
    expect((await db.query("SELECT amount FROM extra_logistics_responsibility_decisions WHERE expense_id=$1 AND subject_type='PERSONNEL'",[id]))[0].amount).toBe('30.00');
    current=await currentApproval(id);await approval.act(current.tasks[0].id,approveBody(current.expense,current.tasks[0],{changes:{company_ratio:'40',personnel_ratio:'40'},changeReason:'合成后序发现需加重个人承担10元，明确触发专门复核',confirmDecisionIds:ids,confirmFinancial:true}),randomUUID(),ownActor(current.tasks[0].assignee_id));
    const amounts=await db.query('SELECT subject_type,amount FROM extra_logistics_responsibility_decisions WHERE expense_id=$1 ORDER BY subject_type,id',[id]);expect(amounts.map((d:any)=>d.amount)).toEqual(['10.00','10.00','40.00']);
    for(let stage=0;stage<2;stage++){current=await currentApproval(id);await approval.act(current.tasks[0].id,approveBody(current.expense,current.tasks[0],{confirmFinancial:true}),randomUUID(),ownActor(current.tasks[0].assignee_id));}
    current=await currentApproval(id);expect(current.expense.status).toBe('PENDING_REVIEW');expect(current.expense.requires_manual_review).toBe(true);expect(await db.query('SELECT document_id FROM abnormal_responsibility_sources WHERE source_document_id=$1',[id])).toEqual([]);
    await approval.reopenReview(id,{expectedVersion:current.expense.version,reason:'合成重新组织全部审批人核实人员承担加重及完整责任事实'},randomUUID(),ownActor(user));
    for(let stage=0;stage<4;stage++){current=await currentApproval(id);await approval.act(current.tasks[0].id,approveBody(current.expense,current.tasks[0],{confirmFinancial:true}),randomUUID(),ownActor(current.tasks[0].assignee_id));}
    current=await currentApproval(id);expect(current.expense.status).toBe('ARCHIVED');const [source]=await db.query('SELECT document_id FROM abnormal_responsibility_sources WHERE source_document_id=$1',[id]);expect((await db.query("SELECT bearing_amount FROM abnormal_responsibility_facts WHERE document_id=$1 AND subject_type='PERSONNEL'",[source.document_id]))[0].bearing_amount).toBe('40.00');
  });

  it('uses an explicitly configured AI reader with fresh claims rather than the initiator or an arbitrary administrator',async()=>{
    await db.query("UPDATE extra_logistics_ai_jobs SET status='STALE' WHERE tenant_id=$1 AND status IN('QUEUED','RETRY','PROCESSING')",[tenant]);
    const created=await submitWorkflow(),{workflow}=approvalServices(),[expense]=await db.query('SELECT * FROM extra_logistics_expenses WHERE id=$1',[created.id]),[role]=await db.query("SELECT user_ids FROM abnormal_workflow_roles WHERE tenant_id=$1 AND role_code='ZHU_YONGYUAN'",[tenant]),principal=role.user_ids[0],jobs=workflowJobs(),resolve=jest.fn(async(id:string)=>({...actor,sub:id,tenantId:tenant,permissions:['*'],isSystemAdmin:true,tableDataScopes:[]})),runtime=new ExtraLogisticsAiRuntime(db,{get:()=>({claimsForEnabledUser:resolve})} as never,jobs,workflow);
    const previousTenant=process.env.KDOS_DEFAULT_TENANT_CODE;process.env.KDOS_DEFAULT_TENANT_CODE=tenant;try{
    await expect(runtime.resolveActor({tenant_id:tenant,requested_by:user} as never)).rejects.toMatchObject({code:'AI_CONFIG_UNAVAILABLE'});expect(resolve).not.toHaveBeenCalled();
    await app.save('abnormal-workflow-roles',null,{role_code:'AI_ANALYST',user_ids:[principal]},randomUUID(),actor);
    const reader=await runtime.resolveActor({tenant_id:tenant,requested_by:user} as never);expect(reader.userId).toBe(principal);expect(reader.isSystemAdmin).toBe(false);expect(reader.moduleAdminCodes).toEqual([]);expect(reader.permissions.every(permission=>permission.endsWith(':read'))).toBe(true);
    await expect(logistics.save(created.id,{expectedVersion:expense.version,description:'不可由模型写入'},randomUUID(),reader)).rejects.toMatchObject({status:403});resolve.mockClear();
    expect(await jobs.processNext(tenant,job=>runtime.resolveActor(job),(...args)=>workflow.startIn(...args))).toEqual({status:'SUCCESS'});expect(resolve).toHaveBeenCalledTimes(2);expect(resolve.mock.calls.every(([id])=>id===principal)).toBe(true);
    const [input]=await db.query('SELECT query_actor_id,authorization_sha256,input_snapshot FROM extra_logistics_ai_attempt_inputs WHERE job_id IN(SELECT id FROM extra_logistics_ai_jobs WHERE expense_id=$1)',[created.id]);expect(input.query_actor_id).toBe(principal);expect(input.authorization_sha256).toMatch(/^[a-f0-9]{64}$/);expect(input.input_snapshot.history.readableMetrics).toEqual({total:true,category:true});expect((await currentApproval(created.id)).expense.status).toBe('APPROVING');expect(expense.initiator_id).toBe(user);
    expect(await db.query('SELECT document_id FROM abnormal_responsibility_sources WHERE source_document_id=$1',[created.id])).toEqual([]);
    await expect(runtime.resolveActor({tenant_id:'OTHER_TENANT',requested_by:user} as never)).rejects.toMatchObject({code:'AI_AUTHORIZATION_CHANGED'});
    }finally{if(previousTenant===undefined)delete process.env.KDOS_DEFAULT_TENANT_CODE;else process.env.KDOS_DEFAULT_TENANT_CODE=previousTenant;}
  });
  it('retains real completed model usage but prevents workflow transition if authorization changes while the model is running',async()=>{
    await db.query("UPDATE extra_logistics_ai_jobs SET status='STALE' WHERE tenant_id=$1 AND status IN('QUEUED','RETRY','PROCESSING')",[tenant]);
    const created=await submitWorkflow(),{workflow}=approvalServices();let calls=0;
    const result=await workflowJobs().processNext(tenant,async()=>++calls===1?actor:{...actor,isSystemAdmin:false,permissions:[]},(...args)=>workflow.startIn(...args));expect(result).toEqual({status:'FAILED'});expect(calls).toBe(2);
    const [run]=await db.query('SELECT status,error_code,input_tokens,output_tokens,analysis FROM extra_logistics_ai_runs WHERE expense_id=$1',[created.id]);expect(run).toMatchObject({status:'FAILED',error_code:'AI_AUTHORIZATION_CHANGED',input_tokens:150,output_tokens:100});expect(run.analysis.output.outcome).toBe('SUGGESTION');expect((await currentApproval(created.id)).expense.status).toBe('AI_FAILED');expect(await db.query('SELECT id FROM abnormal_workflow_instances WHERE business_id=$1',[created.id])).toEqual([]);
  });

  it('exposes actual AI questions and frozen statistics while independently cropping restricted history and technical metadata',async()=>{
    await db.query("UPDATE extra_logistics_ai_jobs SET status='STALE' WHERE tenant_id=$1 AND status IN('QUEUED','RETRY','PROCESSING')",[tenant]);const created=await submitWorkflow(),{workflow}=approvalServices();expect(await jobService().processNext(tenant,async()=>actor,(...args)=>workflow.startIn(...args))).toEqual({status:'SUCCESS'});
    const registry=new TableFilterRegistry(),tasks=new ExtraLogisticsApprovalQuery(db,registry,logistics,app),query=new ExtraLogisticsAiResultQuery(logistics,tasks),result=await query.result(created.id,actor);expect(result.feedback).toMatchObject({state:'SUCCESS',outcome:'NEEDS_INFORMATION',questions:aiOutput.questions});expect(result.record.statistics.available).toBe(true);expect(result.record.statistics.subjects).toHaveLength(3);expect(result.record.technical).toMatchObject({inputTokens:120,outputTokens:80,costAmount:null});
    const resource='extra-logistics-expenses',keys=['ai_feedback','ai_record','description','actual_amount','departments','personnel','sop_situation'],limited:ExpenseActor={...ownActor(user),permissions:[`${resource}:*:read`,...keys.map(key=>`${resource}:${key}:read`)],tableDataScopes:[{resource,scope:'ALL'}]};
    const cropped=await query.result(created.id,limited);expect(cropped.feedback.questions).toEqual(aiOutput.questions);expect(cropped.feedback.historyAnalysis.available).toBe(false);expect(cropped.record.statistics.available).toBe(false);expect(cropped.record).not.toHaveProperty('technical');expect(cropped.record.referencesAvailable).toBe(false);expect(cropped.record.references).toEqual([]);expect(cropped).not.toHaveProperty('input_snapshot');
    await expect(query.result(created.id,{...limited,permissions:[`${resource}:*:read`]})).rejects.toMatchObject({status:403});
    const [row]=await db.query('SELECT version FROM extra_logistics_expenses WHERE id=$1',[created.id]);await expect(logistics.save(created.id,{expectedVersion:row.version,ai_feedback:{outcome:'SUGGESTION'}},randomUUID(),actor)).rejects.toMatchObject({status:400});
  });
  it('allows a real task assignee to read its frozen AI run without granting main-table or historical detail access',async()=>{
    const {id}=await freshApproval(),current=await currentApproval(id),task=current.tasks[0],query=new ExtraLogisticsAiResultQuery(logistics,new ExtraLogisticsApprovalQuery(db,new TableFilterRegistry(),logistics,app));
    await expect(query.result(id,ownActor(user))).rejects.toMatchObject({status:403});const result=await query.result(id,ownActor(user),task.id);expect(result.feedback.outcome).toBe('SUGGESTION');expect(result.feedback.historyAnalysis.available).toBe(false);expect(result.record.referencesAvailable).toBe(false);expect(result.record).not.toHaveProperty('technical');await expect(query.result(randomUUID(),ownActor(user),task.id)).rejects.toMatchObject({status:404});
  });
  it('does not display a completed-but-rejected model suggestion as a business result and preserves unknown cost rather than zero',async()=>{
    const [failed]=await db.query("SELECT id FROM extra_logistics_expenses WHERE tenant_id=$1 AND status='AI_FAILED' AND latest_ai_run_id IN(SELECT id FROM extra_logistics_ai_runs WHERE error_code='AI_AUTHORIZATION_CHANGED') ORDER BY created_at DESC LIMIT 1",[tenant]);
    const query=new ExtraLogisticsAiResultQuery(logistics,new ExtraLogisticsApprovalQuery(db,new TableFilterRegistry(),logistics,app)),result=await query.result(failed.id,actor);expect(result.feedback.state).toBe('FAILED');expect(result.feedback).not.toHaveProperty('outcome');expect(result.feedback).not.toHaveProperty('questions');expect(result.record.technical).toMatchObject({inputTokens:150,outputTokens:100,costAmount:null});expect(result.feedback.message).toContain('授权发生变化');
  });

  it('reads the dedicated consumer heartbeat from PostgreSQL in observer mode and marks stale workers unavailable',async()=>{
    const runtime=new ExtraLogisticsAiRuntime(db,{} as never,{} as never,{} as never),id=randomUUID(),last=new Date('2026-12-08T00:00:00Z');
    await db.query('INSERT INTO extra_logistics_ai_worker_health(tenant_id,worker_id,enabled,running,heartbeat_at,last_tick,last_success,error_code) VALUES($1,$2,true,true,now(),$3,$3,NULL)',[tenant,id,last]);
    const fresh=await runtime.status(actor);expect(fresh).toMatchObject({enabled:true,healthy:true,running:true,principalConfigured:true});expect(new Date(fresh.lastSuccess).toISOString()).toBe(last.toISOString());
    await db.query("UPDATE extra_logistics_ai_worker_health SET heartbeat_at=now()-interval '40 seconds' WHERE tenant_id=$1 AND worker_id=$2",[tenant,id]);expect(await runtime.status(actor)).toMatchObject({enabled:true,healthy:false});
  });

  it('boots the real dedicated Nest process with consumption disabled and persists its independent heartbeat',async()=>{
    const child=spawn(process.execPath,[path.resolve(__dirname,'../../../dist/modules/extra-logistics/extra-logistics-ai.worker.js')],{
      cwd:path.resolve(__dirname,'../../..'),env:{...process.env,DATABASE_HOST:socket,DATABASE_PORT:'5432',DATABASE_NAME:'postgres',DATABASE_USER:'postgres',DATABASE_PASSWORD:'isolated-test-only',DATABASE_URL:'',PGOPTIONS:`-c search_path=${schema},public`,KDOS_DEFAULT_TENANT_CODE:tenant,KDOS_ABNORMAL_AI_CONSUMER_ROLE:'worker',KDOS_ABNORMAL_AI_WORKER_ENABLED:'false'},stdio:['ignore','pipe','pipe']
    });
    let diagnostics='';child.stdout.on('data',part=>{diagnostics+=part.toString();});child.stderr.on('data',part=>{diagnostics+=part.toString();});
    const closed=new Promise<void>(resolve=>child.once('close',()=>resolve()));
    try{
      let actual:ExpenseRow|undefined;const start=Date.now();
      while(Date.now()-start<15000&&child.exitCode===null){
        [actual]=await db.query("SELECT enabled,running FROM extra_logistics_ai_worker_health WHERE tenant_id=$1 AND heartbeat_at>now()-interval '5 seconds' AND worker_id NOT IN(SELECT worker_id FROM extra_logistics_ai_worker_health WHERE last_tick IS NOT NULL) ORDER BY heartbeat_at DESC LIMIT 1",[tenant]);
        if(actual)break;await new Promise(resolve=>setTimeout(resolve,100));
      }
      if(!actual)throw new Error(`Dedicated worker did not persist heartbeat: ${diagnostics.slice(-3000)}`);
      expect(actual).toEqual({enabled:false,running:false});expect(child.exitCode).toBeNull();
    }finally{child.kill('SIGTERM');await closed;}
  },25000);

  const logisticsWorkbook=async(records:ExpenseRow[])=>{
    const spreadsheet=new ExtraLogisticsSpreadsheet(logistics,app),book=new ExcelJS.Workbook();await book.xlsx.load(await spreadsheet.template('CREATE',{},actor) as never);const sheet=book.worksheets[0],headers=sheet.getRow(1).values as string[];
    for(const record of records){const values:unknown[]=[];headers.forEach((label,index)=>{if(index)values[index-1]=record[label]??null;});sheet.addRow(values);}return Buffer.from(await book.xlsx.writeBuffer());
  };
  it('imports main-table drafts through the authoring command with rollback preview, mixed updates and exactly-once receipts',async()=>{
    const spreadsheet=new ExtraLogisticsSpreadsheet(logistics,app),draft=await logistics.save(null,{description:'Excel原始草稿',shop_name:'原店铺'},randomUUID(),actor),file=await logisticsWorkbook([{'异常内容':'Excel合成新增','预估金额':'22.15'},{'记录ID':draft.id,'版本':draft.version,'店铺名称':'【清空】'}]);
    const preview=await spreadsheet.preview(file,actor);expect(preview.errors).toEqual([]);expect((await logistics.detail(draft.id,actor)).shop_name).toBe('原店铺');expect(await db.query("SELECT id FROM extra_logistics_expenses WHERE description='Excel合成新增'")).toEqual([]);
    expect(await spreadsheet.confirm(preview.previewId,actor)).toEqual({created:1,updated:1,repeated:0,total:2});expect((await logistics.detail(draft.id,actor)).shop_name).toBeNull();
    const [created]=await db.query("SELECT id,status,document_no,actual_amount FROM extra_logistics_expenses WHERE description='Excel合成新增'");expect(created).toMatchObject({status:'DRAFT',document_no:null,actual_amount:'22.15'});expect(await db.query('SELECT id FROM extra_logistics_ai_jobs WHERE expense_id=$1',[created.id])).toEqual([]);
    expect(await spreadsheet.confirm(preview.previewId,actor)).toMatchObject({repeated:true});const again=await spreadsheet.preview(file,actor);expect(again.errors).toEqual([]);expect(await spreadsheet.confirm(again.previewId,actor)).toMatchObject({created:0,updated:0,repeated:2});
    expect((await db.query("SELECT source FROM audit_logs WHERE resource='extra-logistics-expenses' AND action='extra_logistics.created' AND record_id=$1",[created.id]))[0].source).toBe('import');
  });
  it('round-trips actual business labels and stable child IDs in a filtered update template',async()=>{
    const {primary,secondary}=logisticsSetup,spreadsheet=new ExtraLogisticsSpreadsheet(logistics,app),draft=await logistics.save(null,{description:'Excel更新模板唯一筛选',departments:[{client_key:'d',primary_department_id:primary,secondary_department_id:secondary,leader_id:user}],personnel:[{department_row_id:'d',user_id:user,position:'真实岗位',duties:'原职责'}]},randomUUID(),actor);
    const book=new ExcelJS.Workbook();await book.xlsx.load(await spreadsheet.template('UPDATE',{search:'Excel更新模板唯一筛选'},actor) as never);expect(book.worksheets[0].rowCount).toBe(2);const sheet=book.worksheets[0],headers=sheet.getRow(1).values as string[],personColumn=headers.indexOf('涉及责任人员'),departmentColumn=headers.indexOf('涉及责任部门');
    expect(sheet.getRow(2).getCell(departmentColumn).text).toContain('合成公司 / 合成一级部门');expect(sheet.getRow(2).getCell(personColumn).text).toContain('synthetic_creator');
    const persons=JSON.parse(sheet.getRow(2).getCell(personColumn).text);persons[0]['职责']='Excel修正职责';sheet.getRow(2).getCell(personColumn).value=JSON.stringify(persons);
    const preview=await spreadsheet.preview(Buffer.from(await book.xlsx.writeBuffer()),actor);expect(preview.errors).toEqual([]);await spreadsheet.confirm(preview.previewId,actor);const result=await logistics.detail(draft.id,actor);expect(result.departments[0].id).toBe(draft.departments[0].id);expect(result.personnel[0]).toMatchObject({id:draft.personnel[0].id,duties:'Excel修正职责'});
  });
  it('keeps an entire Excel batch unchanged if a concurrent edit makes any preview row stale',async()=>{
    const spreadsheet=new ExtraLogisticsSpreadsheet(logistics,app),draft=await logistics.save(null,{description:'Excel并发原值'},randomUUID(),actor),file=await logisticsWorkbook([{'异常内容':'Excel并发新增应回滚'},{'记录ID':draft.id,'版本':1,'异常内容':'过期覆盖'}]),preview=await spreadsheet.preview(file,actor);expect(preview.errors).toEqual([]);
    await logistics.save(draft.id,{expectedVersion:1,description:'并发已保存'},randomUUID(),actor);await expect(spreadsheet.confirm(preview.previewId,actor)).rejects.toMatchObject({status:409});expect((await logistics.detail(draft.id,actor)).description).toBe('并发已保存');expect(await db.query("SELECT id FROM extra_logistics_expenses WHERE description='Excel并发新增应回滚'")).toEqual([]);
  });
  it('rejects Excel permission revocation, cross-tenant access, non-initiator edits and already submitted originals',async()=>{
    const spreadsheet=new ExtraLogisticsSpreadsheet(logistics,app),file=await logisticsWorkbook([{'异常内容':'Excel权限必须复核'}]),preview=await spreadsheet.preview(file,actor),resource='extra-logistics-expenses',limited:ExpenseActor={...ownActor(user),permissions:[`${resource}:*:import`],tableDataScopes:[{resource,scope:'ALL'}]};
    await expect(spreadsheet.confirm(preview.previewId,limited)).rejects.toMatchObject({status:403});await expect(spreadsheet.confirm(preview.previewId,{...actor,tenantId:'OTHER'})).rejects.toMatchObject({status:403});
    const submitted=await submitWorkflow(),invalid=await spreadsheet.preview(await logisticsWorkbook([{'记录ID':submitted.id,'版本':submitted.version,'异常内容':'不允许覆盖审批原始事实'}]),actor);expect(invalid.errors[0].reason).toContain('当前状态');
    const other=randomUUID();await db.query('INSERT INTO users(id,tenant_id,username,enabled) VALUES($1,$2,$3,true)',[other,tenant,'excel_other']);const foreign=await logistics.save(null,{description:'另一个真实发起人'},randomUUID(),{...actor,userId:other});const denied=await spreadsheet.preview(await logisticsWorkbook([{'记录ID':foreign.id,'版本':1,'异常内容':'管理员也不能代改原始事实'}]),actor);expect(denied.errors[0].reason).toContain('仅发起人');
  });
  it('refuses encrypted workbooks, formulas, forged read-only metrics, unowned attachments and hidden field writes',async()=>{
    const spreadsheet=new ExtraLogisticsSpreadsheet(logistics,app);await expect(spreadsheet.preview(Buffer.from([0x88,0x7d,0x1c,0,0]),actor)).rejects.toThrow('该文件被加密,请解密后再导入.');
    const formula=await spreadsheet.preview(await logisticsWorkbook([{'异常内容':{formula:'1+1',result:2}}]),actor);expect(formula.errors[0].reason).toContain('公式');
    const attachment=await spreadsheet.preview(await logisticsWorkbook([{'相关证据':'["其他单据私有文件.pdf"]'}]),actor);expect(attachment.errors[0].reason).toContain('附件');
    const book=new ExcelJS.Workbook();await book.xlsx.load(await logisticsWorkbook([{'异常内容':'隐藏字段原始描述'}]) as never);book.worksheets[0].getRow(1).getCell(3).value='人员历史责任总次数';await expect(spreadsheet.preview(Buffer.from(await book.xlsx.writeBuffer()),actor)).rejects.toMatchObject({status:400});
    const resource='extra-logistics-expenses',limited:ExpenseActor={...ownActor(user),permissions:[`${resource}:*:read`,`${resource}:*:create`,`${resource}:*:import`,`${resource}:shop_name:read`,`${resource}:shop_name:update`],tableDataScopes:[{resource,scope:'ALL'}]},hidden=await spreadsheet.preview(await logisticsWorkbook([{'异常内容':'隐藏描述不能写'}]),limited);expect(hidden.errors[0].reason).toContain('权限');
  });

  let frozenArchive:ExpenseRow;
  it('gives only actual frozen CC recipients a read-only archived copy without granting main or history access',async()=>{
    const {id,approval}=await freshApproval();const {expense}=await completeStages(id,approval,{opinion:'仅归档审阅可见的合成意见'});expect(expense.status).toBe('ARCHIVED');frozenArchive=expense;
    const registry=new TableFilterRegistry(),query=new ExtraLogisticsArchiveQuery(db,registry,logistics,app);query.onModuleInit();const recipient=expense.workflow_definition_snapshot.ccUserIds[0],viewer=ownActor(recipient),copy=await query.detail(expense.workflow_instance_id,viewer);
    expect(copy).toMatchObject({expenseId:id,archive_valid:true,status:'ARCHIVED',current_expense_status:'ARCHIVED'});expect(copy.actual_amount).toBe('100.00');expect(copy.responsibility_decisions.length).toBeGreaterThan(0);expect(copy.approval_history.some((event:ExpenseRow)=>event.event_type==='ARCHIVED')).toBe(true);expect(copy.initiator_department_id).toContain('合成公司');
    await expect(logistics.detail(id,viewer)).rejects.toMatchObject({status:403});const controller=new TableFilterController(new FieldCandidateService(db),registry,{listEnabled:async()=>[]} as never,db),request={user:{...viewer,sub:viewer.userId},headers:{}} as never,list=await controller.rows({resource:'extra-logistics-archive-copies',search:expense.document_no},request);expect(list.rows).toHaveLength(1);expect(list.rows[0]).toMatchObject({id:expense.workflow_instance_id,responsibility_decisions:null,approval_history:null});expect(list.rows[0]).not.toHaveProperty('business_snapshot');
    const ai=new ExtraLogisticsAiResultQuery(logistics,new ExtraLogisticsApprovalQuery(db,registry,logistics,app),query),feedback=await ai.result(id,viewer,undefined,copy.id);expect(feedback.feedback.outcome).toBe('SUGGESTION');expect(feedback.feedback.historyAnalysis.available).toBe(false);expect(feedback.record.referencesAvailable).toBe(false);expect(feedback.record).not.toHaveProperty('technical');
    const stranger=randomUUID();await db.query('INSERT INTO users(id,tenant_id,username,enabled) VALUES($1,$2,$3,true)',[stranger,tenant,'archive_stranger']);await expect(query.detail(copy.id,ownActor(stranger))).rejects.toMatchObject({status:404});const denied=await controller.rows({resource:'extra-logistics-archive-copies',search:expense.document_no},{user:{...ownActor(stranger),sub:stranger},headers:{}} as never);expect(denied.rows).toEqual([]);
    const [notice]=await db.query("SELECT payload FROM notification_outbox WHERE tenant_id=$1 AND payload->>'expenseId'=$2 AND payload->>'kind'='CC' LIMIT 1",[tenant,id]);expect(notice.payload.link).toContain(`?copy=${expense.workflow_instance_id}`);
  });
  it('enforces explicit archive-copy field and row restrictions, including nested money and opinions',async()=>{
    const registry=new TableFilterRegistry(),query=new ExtraLogisticsArchiveQuery(db,registry,logistics,app);query.onModuleInit();const resource='extra-logistics-archive-copies',recipient=frozenArchive.workflow_definition_snapshot.ccUserIds[0],viewer:ExpenseActor={...ownActor(recipient),permissions:[`${resource}:*:read`,...extraLogisticsArchiveFields.filter(field=>!['actual_amount','personnel_ratio','personnel_amount','opinion'].includes(field.key)).map(field=>`${resource}:${field.key}:read`)],tableDataScopes:[{resource,scope:'ALL'}]},copy=await query.detail(frozenArchive.workflow_instance_id,viewer);
    expect(copy).not.toHaveProperty('actual_amount');expect(copy.responsibility_decisions.find((decision:ExpenseRow)=>decision.subject_type==='PERSONNEL')).not.toHaveProperty('amount');expect(copy.approval_history.every((event:ExpenseRow)=>!Object.hasOwn(event,'opinion'))).toBe(true);
    await expect(query.detail(copy.id,{...viewer,tableDataScopes:[{resource,scope:'CUSTOM',rules:[{fieldKey:'document_no',operator:'EQ',value:'OTHER_DOCUMENT'}]}]})).rejects.toMatchObject({status:404});
    await expect(query.detail(copy.id,{...viewer,tenantId:'OTHER_TENANT'})).rejects.toMatchObject({status:403});
  });
  it('retains the immutable original CC snapshot when responsibility is withdrawn, without presenting it as currently valid',async()=>{
    const {workflow}=approvalServices(),lifecycle=new ExtraLogisticsLifecycle(logistics,app,workflow,new ExtraLogisticsResponsibility(app),new ExtraLogisticsNotifications(new NotificationService(db))),query=new ExtraLogisticsArchiveQuery(db,new TableFilterRegistry(),logistics,app),viewer=ownActor(frozenArchive.workflow_definition_snapshot.ccUserIds[0]),before=await query.detail(frozenArchive.workflow_instance_id,viewer);
    await lifecycle.act(frozenArchive.id,{expectedVersion:frozenArchive.version,action:'WITHDRAW',reason:'合成核实撤销原责任认定'},randomUUID(),actor);const after=await query.detail(frozenArchive.workflow_instance_id,viewer);expect(after).toMatchObject({archive_valid:false,current_expense_status:'WITHDRAWN',status:'ARCHIVED',actual_amount:before.actual_amount});expect(after.responsibility_decisions).toEqual(before.responsibility_decisions);expect(after.approval_history).toEqual(before.approval_history);
    await expect(db.query("UPDATE abnormal_workflow_instances SET archived_snapshot='{}'::jsonb WHERE id=$1",[before.id])).rejects.toThrow('ABNORMAL_ARCHIVE_COPY_IMMUTABLE');
  });

  it('downloads only private files actually frozen in the authorized archive copy',async()=>{
    const objects=new Map<string,Buffer>(),storage={put:async(input:{key:string;body:Buffer})=>{objects.set(input.key,input.body);return {key:input.key,url:''};},get:async(key:string)=>objects.has(key)?{key,contentType:'text/plain',body:objects.get(key)!}:null,delete:async(key:string)=>{objects.delete(key);}},files=new ExtraLogisticsFiles(logistics,app,storage as never),body=Buffer.from('合成私有归档证据'),uploaded=await files.upload({originalname:'合成归档.txt',buffer:body} as Express.Multer.File,'EVIDENCE',actor);
    const evidence=new ExtraLogisticsEvidenceJobs(db,storage as never);for(let attempt=0;attempt<50;attempt++){const [state]=await db.query('SELECT extraction_status FROM extra_logistics_attachments WHERE id=$1',[uploaded.id]);if(state.extraction_status==='READ')break;await evidence.processNext(tenant);}expect((await db.query('SELECT extraction_status FROM extra_logistics_attachments WHERE id=$1',[uploaded.id]))[0].extraction_status).toBe('READ');
    const {id,approval}=await freshApproval(user,{evidence_files:[{id:uploaded.id,name:uploaded.name}]});await completeStages(id,approval);const {expense}=await currentApproval(id),copyId=expense.workflow_instance_id,viewer=ownActor(expense.workflow_definition_snapshot.ccUserIds[0]);expect((await files.download(uploaded.id,viewer,undefined,copyId)).body).toEqual(body);await expect(files.download(uploaded.id,viewer)).rejects.toMatchObject({status:403});
    const other=await files.upload({originalname:'其他单据.txt',buffer:Buffer.from('另一合成私有文件')} as Express.Multer.File,'EVIDENCE',actor);await expect(files.download(other.id,viewer,undefined,copyId)).rejects.toMatchObject({status:403});
    const resource='extra-logistics-archive-copies',restricted:ExpenseActor={...viewer,permissions:[`${resource}:*:read`,`${resource}:description:read`],tableDataScopes:[{resource,scope:'ALL'}]};await expect(files.download(uploaded.id,restricted,undefined,copyId)).rejects.toMatchObject({status:403});
  });

  let salesLine=1000;
  const salesFact=(id:string,changes:ExpenseRow={})=>canonicalSalesDelivery('tplus-kainan',{source_table:'SA_SaleDelivery_b',source_document_id:'100',source_line_id:id,line_number:id,
    document_no:'合成销货单',document_on:'2026-12-01',shipping_on:'2026-12-02',customer_code:'SYNTHETIC_CUSTOMER',customer_name:'合成客户',order_customer_code:'SYNTHETIC_CUSTOMER',
    source_order_id:'200',source_order_line_id:'201',order_number:'SYNTHETIC_ORDER',item_code:'SYNTHETIC_ITEM',item_name:'合成品名',native_quantity:'1.12345678',business_code:'65',header_state:'189',line_state:null,settlement_state:'428',order_link_verified:1,modified_at:'2026-12-01T10:00:00',...changes});
  const publishSales=async(facts:ReturnType<typeof salesFact>[])=>{
    const oldTenant=process.env.KDOS_DEFAULT_TENANT_CODE;process.env.KDOS_DEFAULT_TENANT_CODE=tenant;
    try{
      const repository=new OrderSyncRepository(db),sync=new OrderSyncApplicationService(repository,new FormalProjectionRepository(db),{enqueueEvent:async()=>undefined} as never);
      const service=new SalesDeliverySyncApplication({read:async()=>({records:facts,sourceDigest:'a'.repeat(64),since:'2026-01-01',capturedAt:new Date().toISOString(),tableCounts:{SA_SaleDelivery_b:facts.length}})} as never,new SalesDeliverySyncRepository(db),sync,repository);
      await service.refresh('tplus-kainan',{userId:user,displayName:'合成ERP同步',requestId:randomUUID(),source:'API'});
      return await db.query('SELECT id,source_line_id FROM sales_delivery_lines WHERE tenant_id=$1 AND source_present ORDER BY source_line_id',[tenant]);
    }finally{if(oldTenant===undefined)delete process.env.KDOS_DEFAULT_TENANT_CODE;else process.env.KDOS_DEFAULT_TENANT_CODE=oldTenant;}
  };
  const salesMain={customer_code:'SYNTHETIC_CUSTOMER',order_number:'SYNTHETIC_ORDER',item_codes:['SYNTHETIC_ITEM']};
  it('saves an authorized real sales reference, actual date and immutable business snapshot, exports its label and clears an invalid reference',async()=>{
    const lineId=String(++salesLine),fact=salesFact(lineId),[line]=await publishSales([fact]);
    const created=await logistics.save(null,{...salesMain,sales_delivery_id:line.id,description:'销货关联唯一模板'},randomUUID(),actor);
    expect(created.shipping_on).toBe('2026-12-02');expect(created.salesDeliveryLabel).toContain('合成销货单｜T+凯南智能｜SYNTHETIC_ITEM｜行'+lineId);expect(created.salesDeliveryLabel).not.toContain(line.id);
    const [before]=await db.query('SELECT sales_delivery_snapshot FROM extra_logistics_expenses WHERE id=$1',[created.id]);
    const edited=await logistics.save(created.id,{expectedVersion:created.version,shop_name:'合成其他字段'},randomUUID(),actor);expect(edited.shipping_on).toBe('2026-12-02');
    expect((await db.query('SELECT sales_delivery_snapshot FROM extra_logistics_expenses WHERE id=$1',[created.id]))[0]).toEqual(before);
    const spreadsheet=new ExtraLogisticsSpreadsheet(logistics,app),book=new ExcelJS.Workbook();await book.xlsx.load(await spreadsheet.template('UPDATE',{search:'销货关联唯一模板'},actor) as never);
    const sheet=book.worksheets[0],headers=sheet.getRow(1).values as string[],column=headers.indexOf('销货单');expect(sheet.getRow(2).getCell(column).value).toBe(created.salesDeliveryLabel);
    expect(JSON.stringify(sheet.getRow(2).values)).not.toContain(line.id);
    await publishSales([salesFact(lineId,{header_state:'607'})]);
    expect((await db.query('SELECT sales_delivery_snapshot FROM extra_logistics_expenses WHERE id=$1',[created.id]))[0]).toEqual(before);
    await expect(logistics.save(created.id,{expectedVersion:edited.version},randomUUID(),actor,true)).rejects.toMatchObject({status:409});
    const cleared=await logistics.save(created.id,{expectedVersion:edited.version,sales_delivery_id:null},randomUUID(),actor);expect(cleared.sales_delivery_id).toBeNull();expect(cleared.shipping_on).toBeNull();
    expect((await db.query('SELECT sales_delivery_snapshot,sales_delivery_label FROM extra_logistics_expenses WHERE id=$1',[created.id]))[0]).toEqual({sales_delivery_snapshot:null,sales_delivery_label:null});
  });
  it('restricts sales candidates and direct saves to matching business facts, explicit source scopes and field permissions',async()=>{
    const one=String(++salesLine),two=String(++salesLine),foreign=String(++salesLine),returned=String(++salesLine);
    const lines=await publishSales([salesFact(one),salesFact(two),salesFact(foreign,{customer_code:'OTHER_CUSTOMER'}),salesFact(returned,{business_code:'66',native_quantity:'-1'})]);
    const reference=new ExtraLogisticsSalesQuery(),createOnly:ExpenseActor={tenantId:tenant,userId:user,permissions:['extra-logistics-expenses:*:create']};
    const options=await app.transaction(createOnly,m=>reference.optionsIn(m,salesMain,createOnly));expect(options.options).toHaveLength(2);expect(options.options.every(option=>option.shippingOn==='2026-12-02')).toBe(true);
    const explicit:ExpenseActor={...createOnly,permissions:[...createOnly.permissions,'sales-delivery-lines:*:read',...['documentNo','sourceAccount','itemCode','orderNumber','lineNumber'].map(key=>'sales-delivery-lines:'+key+':read')],tableDataScopes:[{resource:'sales-delivery-lines',scope:'CUSTOM',rules:[{fieldKey:'lineNumber',operator:'EQ',value:two}]}]};
    const narrowed=await app.transaction(explicit,m=>reference.optionsIn(m,salesMain,explicit));expect(narrowed.options).toHaveLength(1);expect(narrowed.options[0]).not.toHaveProperty('shippingOn');
    await expect(logistics.save(null,{...salesMain,sales_delivery_id:lines.find((line:ExpenseRow)=>line.source_line_id===one).id},randomUUID(),explicit)).rejects.toMatchObject({status:409});
    const denied={...explicit,permissions:explicit.permissions.filter(permission=>permission!=='sales-delivery-lines:documentNo:read')};await expect(app.transaction(denied,m=>reference.optionsIn(m,salesMain,denied))).rejects.toMatchObject({status:403});
    await expect(logistics.save(null,{...salesMain,sales_delivery_id:lines.find((line:ExpenseRow)=>line.source_line_id===foreign).id},randomUUID(),actor)).rejects.toMatchObject({status:409});
    await expect(logistics.save(null,{...salesMain,sales_delivery_id:lines.find((line:ExpenseRow)=>line.source_line_id===returned).id},randomUUID(),actor)).rejects.toMatchObject({status:409});
    await expect(app.transaction(actor,m=>reference.currentIn(m,lines[0].id,salesMain,{...actor,tenantId:'OTHER_TENANT'}))).rejects.toMatchObject({status:409});
  });
  it('round-trips a sales business label through Excel without accepting a raw source UUID',async()=>{
    const [line]=await publishSales([salesFact(String(++salesLine),{shipping_on:null})]),reference=new ExtraLogisticsSalesQuery(),options=await app.transaction(actor,m=>reference.optionsIn(m,salesMain,actor)),label=options.options[0].label;
    const spreadsheet=new ExtraLogisticsSpreadsheet(logistics,app),book=new ExcelJS.Workbook();await book.xlsx.load(await spreadsheet.template('CREATE',{},actor) as never);const sheet=book.worksheets[0];
    const headers=sheet.getRow(1).values as string[],row:ExpenseRow={'客户':salesMain.customer_code,'销售订单号':salesMain.order_number,'产品图号':JSON.stringify(salesMain.item_codes),'销货单':label,'异常内容':'合成销货Excel引用'};
    for(const [key,value] of Object.entries(row))sheet.getRow(2).getCell(headers.indexOf(key)).value=value;
    const preview=await spreadsheet.preview(Buffer.from(await book.xlsx.writeBuffer()),actor);expect(preview.errors).toEqual([]);expect((await spreadsheet.confirm(preview.previewId,actor)).created).toBe(1);
    expect((await db.query("SELECT sales_delivery_id,shipping_on,sales_delivery_label FROM extra_logistics_expenses WHERE description='合成销货Excel引用'"))[0]).toEqual({sales_delivery_id:line.id,shipping_on:null,sales_delivery_label:label});
    sheet.getRow(2).getCell(headers.indexOf('销货单')).value=line.id;const invalid=await spreadsheet.preview(Buffer.from(await book.xlsx.writeBuffer()),actor);expect(invalid.errors[0].reason).toContain('销货业务标签');
  });
  it('captures verified sales and manual shipping assertions separately and removes hidden ERP facts from AI evidence',async()=>{
    const [line]=await publishSales([salesFact(String(++salesLine))]),{primary,secondary,category,stage}=logisticsSetup;
    const created=await logistics.save(null,{...salesMain,sales_delivery_id:line.id,initiator_department_id:secondary,receiving_department_id:primary,description:'合成AI销货事实',estimated_amount:'100.00',subcategory_id:category,stage_ids:[stage],departments:[{client_key:'d',primary_department_id:primary,secondary_department_id:secondary,leader_id:user}],personnel:[{department_row_id:'d',user_id:user,position:'合成岗位'}]},randomUUID(),actor);
    const manual=await logistics.save(created.id,{expectedVersion:created.version,shipping_on:'2026-12-03'},randomUUID(),actor);
    const submitted=await logistics.save(created.id,{expectedVersion:manual.version},randomUUID(),actor,true);
    const query=new ExtraLogisticsAiQuery(db,logistics,new ResponsibilityHistoryQuery(db));
    const capture=await query.capture(created.id,submitted.contentVersion,actor),incident=capture.input.incident as ExpenseRow;
    expect(incident.salesDelivery.current).toMatchObject({shippingOn:'2026-12-02',quantity:'1.12345678'});expect(incident.shippingDateEvidence).toEqual({claimed:'2026-12-03',erpActual:'2026-12-02',origin:'INITIATOR_ASSERTION_OR_UNKNOWN'});
    expect(capture.input.history.subjects).toHaveLength(3);
    const limited:ExpenseActor={tenantId:tenant,userId:user,moduleAdminCodes:['abnormal-expense'],permissions:['sales-delivery-lines:*:read',...['documentNo','sourceAccount','itemCode','orderNumber','lineNumber'].map(key=>'sales-delivery-lines:'+key+':read')],tableDataScopes:[{resource:'sales-delivery-lines',scope:'ALL'}]};
    const cropped=(await query.capture(created.id,submitted.contentVersion,limited)).input.incident as ExpenseRow;
    expect(cropped.salesDelivery.current).not.toHaveProperty('shippingOn');expect(cropped.salesDelivery.originalReference).not.toHaveProperty('shippingOn');expect(cropped.salesDelivery.current).not.toHaveProperty('quantity');expect(cropped.shippingDateEvidence.erpActual).toBeNull();
    const denied={...limited,permissions:limited.permissions.filter(permission=>permission!=='sales-delivery-lines:documentNo:read')};
    expect(((await query.capture(created.id,submitted.contentVersion,denied)).input.incident as ExpenseRow).salesDelivery).toMatchObject({status:'UNAVAILABLE'});
    await db.query("UPDATE extra_logistics_ai_jobs SET status='STALE' WHERE tenant_id=$1 AND expense_id<>$2::uuid AND status IN('QUEUED','RETRY','PROCESSING')",[tenant,created.id]);
    const {workflow}=approvalServices();expect(await jobService().processNext(tenant,async()=>actor,(...args)=>workflow.startIn(...args))).toEqual({status:'SUCCESS'});
    const resultQuery=new ExtraLogisticsAiResultQuery(logistics,new ExtraLogisticsApprovalQuery(db,new TableFilterRegistry(),logistics,app));
    expect((await resultQuery.result(created.id,limited)).feedback).toMatchObject({state:'SUCCESS',restricted:true});expect((await resultQuery.result(created.id,limited)).feedback).not.toHaveProperty('verifiedFacts');
    const fullyAllowed={...limited,permissions:['sales-delivery-lines:*:read',...salesDeliveryFields.map(field=>'sales-delivery-lines:'+field.key+':read')]};
    expect((await resultQuery.result(created.id,fullyAllowed)).feedback.questions).toEqual(aiOutput.questions);
  });
  it('serves migrated policy IDs and current fields with real edit capabilities while keeping old administrators and category scopes narrow',async()=>{
    const request=(who:ExpenseActor)=>({user:{...who,sub:who.userId},requestId:'synthetic-module-cutover'}) as never;
    const workflowAdmin:ExpenseActor={tenantId:tenant,userId:user,permissions:[],moduleAdminCodes:['workflow']};
    for(const resource of ['incident-severity-levels','abnormal-expense-categories','abnormal-cost-bearing-rules']){
      const result=await rows.rows({resource},request(workflowAdmin));expect(result.rows.length).toBeGreaterThan(0);expect(result.rows.every((row:ExpenseRow)=>row.canUpdate===true)).toBe(true);
      if(resource==='incident-severity-levels'){expect(result.rows.map((row:ExpenseRow)=>row.id)).toContain(oldGeneral);expect(result.rows[0]).toHaveProperty('include_min');}
      if(resource==='abnormal-expense-categories')expect(result.rows[0]).toHaveProperty('major_category_code');
      if(resource==='abnormal-cost-bearing-rules')expect(result.rows[0]).toHaveProperty('responsible_unit_ratio');
    }
    await expect(rows.rows({resource:'abnormal-department-responsibility-rules'},request(workflowAdmin))).rejects.toMatchObject({status:403});
    const resource='abnormal-expense-categories',scoped:ExpenseActor={tenantId:tenant,userId:user,permissions:[`${resource}:*:read`,`${resource}:major_category_code:read`],tableDataScopes:[{resource,scope:'CUSTOM',rules:[{fieldKey:'major_category',operator:'EQ',value:'额外运杂费'}]}]};
    const result=await rows.rows({resource},request(scoped));expect(result.total).toBeGreaterThan(0);expect(result.rows.every((row:ExpenseRow)=>row.major_category_code==='EXTRA_LOGISTICS')).toBe(true);expect(result.rows[0]).not.toHaveProperty('sub_category');
  });
  const withScheduled=async(work:(services:{scheduled:ExtraLogisticsScheduledCommands;approval:ExtraLogisticsApprovalApplication;notifications:NotificationService})=>Promise<void>)=>{
    const previous=process.env.KDOS_DEFAULT_TENANT_CODE;process.env.KDOS_DEFAULT_TENANT_CODE=tenant;
    try{
      await db.query("INSERT INTO users(id,tenant_id,username,display_name,enabled) VALUES($1,$2,'__kdos_system__','合成禁用系统任务',false) ON CONFLICT(id) DO UPDATE SET enabled=false",[KDOS_SYSTEM_TASK_USER_ID,tenant]);
      const {approval}=approvalServices(),notifications=new NotificationService(db);
      await work({approval,notifications,scheduled:new ExtraLogisticsScheduledCommands(db,approval,app,notifications)});
    }finally{if(previous===undefined)delete process.env.KDOS_DEFAULT_TENANT_CODE;else process.env.KDOS_DEFAULT_TENANT_CODE=previous;}
  };
  it('runs real due approvals through the non-login system command without human signatures or duplicate transitions',async()=>{
    const {id}=await freshApproval();
    await db.query("UPDATE extra_logistics_approval_tasks SET due_at=clock_timestamp()-interval '1 second' WHERE expense_id=$1 AND status='PENDING'",[id]);
    await withScheduled(async({scheduled})=>{
      await expect(app.transaction({...actor,userId:KDOS_SYSTEM_TASK_USER_ID},async()=>true)).rejects.toMatchObject({status:403});
      const result=await scheduled.run(tenant);expect(result).toMatchObject({interrupted:0});expect((result as {expired:number}).expired).toBeGreaterThan(0);
      expect((await currentApproval(id)).expense.current_stage).toBe('MARKETING_FINANCE');
      const events=await db.query("SELECT actor_id,after_json FROM extra_logistics_approval_events WHERE expense_id=$1 AND event_type='TIMED_OUT'",[id]);expect(events).toHaveLength(1);expect(events[0]).toMatchObject({actor_id:null,after_json:{financialConfirmed:false}});
      const audit=await db.query("SELECT action,source,after_json FROM audit_logs WHERE resource='extra-logistics-runtime' AND record_id=$1 ORDER BY id",[(result as {runId:string}).runId]);
      expect(audit.map((row:ExpenseRow)=>row.action)).toEqual(['extra_logistics.timeout_started','extra_logistics.timeout_completed']);expect(audit[1].after_json.expired).toBeGreaterThan(0);expect(audit[1].after_json.durationMs).toBeGreaterThanOrEqual(0);expect(audit[1]).toMatchObject({source:'api',after_json:{executionSource:'system'}});
      expect(await scheduled.run(tenant)).toMatchObject({expired:0,interrupted:0});
      expect(await db.query("SELECT id FROM extra_logistics_approval_events WHERE expense_id=$1 AND event_type='TIMED_OUT'",[id])).toHaveLength(1);
    });
  });
  it('rejects simultaneous timeout coordinators before creating run ledgers or changing tasks',async()=>{
    await withScheduled(async({scheduled})=>{
      const runner=db.createQueryRunner();await runner.connect();
      try{
        await runner.query('SELECT pg_advisory_lock(hashtextextended($1,0))',[`extra-logistics-timeout:${tenant}`]);
        const before=await db.query("SELECT id FROM audit_logs WHERE resource='extra-logistics-runtime'");
        await expect(scheduled.run(tenant)).rejects.toThrow('EXTRA_LOGISTICS_TIMEOUT_ALREADY_RUNNING');
        expect(await db.query("SELECT id FROM audit_logs WHERE resource='extra-logistics-runtime'")).toEqual(before);
      }finally{await runner.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[`extra-logistics-timeout:${tenant}`]);await runner.release();}
    });
  });
  it('records one safe technical failure and outbox intent without exposing an underlying financial SQL exception',async()=>{
    await withScheduled(async({scheduled,approval})=>{
      await scheduled.run(tenant,'DUE','90001');
      const spy=jest.spyOn(approval,'timeoutDueSystem').mockRejectedValueOnce(new Error('synthetic SQL secret amount=19876'));
      try{await expect(scheduled.run(tenant)).rejects.toThrow('EXTRA_LOGISTICS_TIMEOUT_FAILED');}finally{spy.mockRestore();}
      const [failure]=await db.query("SELECT record_id,after_json FROM audit_logs WHERE action='extra_logistics.timeout_failed' ORDER BY id DESC LIMIT 1");
      expect(failure.after_json.errorCode).toBe('EXTRA_LOGISTICS_TIMEOUT_FAILED');
      const [incident]=await db.query("SELECT after_json FROM audit_logs WHERE action='extra_logistics.incident_failed' AND after_json->>'runId'=$1 ORDER BY id DESC LIMIT 1",[failure.record_id]);
      const noticeQuery="SELECT payload FROM notification_outbox WHERE dedup_key LIKE $1",noticeKey=`extra-timeout-incident:${incident.after_json.incidentId}:%`;
      const notice=await db.query(noticeQuery,[noticeKey]);expect(notice).toHaveLength(1);expect(JSON.stringify(notice)).not.toMatch(/19876|synthetic SQL/);
      expect(await scheduled.run(tenant,'REPORT_INTERRUPTED')).toEqual({interrupted:0});expect(await db.query("SELECT id FROM notification_outbox WHERE dedup_key LIKE $1",[noticeKey])).toHaveLength(1);
    });
  });
  it('rolls back a failed failure-outbox transaction and repairs the orphan once after reacquiring its lock',async()=>{
    await withScheduled(async({scheduled,approval,notifications})=>{
      await scheduled.run(tenant,'DUE','90002');
      const execution=jest.spyOn(approval,'timeoutDueSystem').mockRejectedValueOnce(new Error('synthetic command failure'));
      const enqueue=jest.spyOn(notifications,'enqueueEvent').mockRejectedValueOnce(new Error('synthetic outbox failure'));
      try{await expect(scheduled.run(tenant)).rejects.toThrow('synthetic outbox failure');}finally{execution.mockRestore();enqueue.mockRestore();}
      const [start]=await db.query("SELECT record_id FROM audit_logs WHERE action='extra_logistics.timeout_started' ORDER BY id DESC LIMIT 1");
      expect(await db.query("SELECT id FROM audit_logs WHERE record_id=$1 AND action='extra_logistics.timeout_failed'",[start.record_id])).toHaveLength(0);
      expect(await scheduled.run(tenant,'REPORT_INTERRUPTED')).toEqual({interrupted:1});expect(await scheduled.run(tenant,'REPORT_INTERRUPTED')).toEqual({interrupted:0});
      const [failure]=await db.query("SELECT after_json FROM audit_logs WHERE record_id=$1 AND action='extra_logistics.timeout_failed'",[start.record_id]);expect(failure.after_json.errorCode).toBe('EXTRA_LOGISTICS_TIMEOUT_INTERRUPTED');
      const [incident]=await db.query("SELECT after_json FROM audit_logs WHERE action='extra_logistics.incident_failed' AND after_json->>'runId'=$1 ORDER BY id DESC LIMIT 1",[start.record_id]);
      expect(await db.query("SELECT id FROM notification_outbox WHERE dedup_key LIKE $1",[`extra-timeout-incident:${incident.after_json.incidentId}:%`])).toHaveLength(1);
    });
  });
  it('rejects enabled/substituted/foreign system identities and does not bypass normal user authentication',async()=>{
    await withScheduled(async({scheduled})=>{
      const before=await db.query("SELECT id FROM audit_logs WHERE resource='extra-logistics-runtime'");
      await db.query('UPDATE users SET enabled=true WHERE id=$1',[KDOS_SYSTEM_TASK_USER_ID]);
      try{await expect(scheduled.run(tenant)).rejects.toThrow('SYSTEM_JOB_IDENTITY_INVALID');}finally{await db.query('UPDATE users SET enabled=false WHERE id=$1',[KDOS_SYSTEM_TASK_USER_ID]);}
      await expect(scheduled.run('OTHER_TENANT')).rejects.toThrow('SYSTEM_JOB_TENANT_INVALID');
      expect(await db.query("SELECT id FROM audit_logs WHERE resource='extra-logistics-runtime'")).toEqual(before);
    });
  });
  it('reports only the two scheduled jobs once per execution, rejects injected identifiers and rolls audit back with a failed outbox',async()=>{
    await withScheduled(async({scheduled,notifications})=>{
      await scheduled.run(tenant,'DUE','90003');
      await expect(scheduled.reportSchedulerFailure(tenant,'unrelated','123')).rejects.toThrow('COMMAND_INVALID');
      await expect(scheduled.reportSchedulerFailure(tenant,'KdosAbnormalTimeoutV1','123;bad')).rejects.toThrow('COMMAND_INVALID');
      const failure=jest.spyOn(notifications,'enqueueEvent').mockRejectedValueOnce(Error('synthetic scheduler outbox failure'));
      try{await expect(scheduled.reportSchedulerFailure(tenant,'KdosAbnormalTimeoutV1','987654')).rejects.toThrow('synthetic scheduler outbox failure');}finally{failure.mockRestore();}
      expect(await db.query("SELECT id FROM audit_logs WHERE request_id='n8n:KdosAbnormalTimeoutV1:987654'")).toHaveLength(0);
      const result=await Promise.all([scheduled.reportSchedulerFailure(tenant,'KdosAbnormalTimeoutV1','987654'),scheduled.reportSchedulerFailure(tenant,'KdosAbnormalTimeoutV1','987654')]);
      expect(result.map(row=>row.changed).sort()).toEqual([false,true]);
      const [incident]=await db.query("SELECT after_json FROM audit_logs WHERE action='extra_logistics.incident_failed' AND after_json->>'executionId'='987654' ORDER BY id DESC LIMIT 1");
      expect(await db.query("SELECT id FROM notification_outbox WHERE dedup_key LIKE $1",[`extra-timeout-incident:${incident.after_json.incidentId}:%`])).toHaveLength(1);
      expect(await scheduled.reportSchedulerFailure(tenant,'KdosSalesDeliveriesDailyV1','987654')).toEqual({reported:true,changed:true});
    });
  });
  it('deduplicates application and n8n failures, summarizes one root after 60 minutes, alerts a new root and recovers once',async()=>{
    await withScheduled(async({scheduled,approval,notifications})=>{
      await scheduled.run(tenant,'DUE','90004');
      const enqueue=jest.spyOn(notifications,'enqueueEvent').mockResolvedValue(undefined as never);
      const undefinedRelation=Object.assign(new Error('QueryFailedError'),{driverError:{message:'relation "abnormal_expense_test_batches" does not exist',code:'42P01',table:'abnormal_expense_test_batches'}});
      const missingColumn=Object.assign(new Error('column "test_deadline" does not exist'),{code:'42703',column:'test_deadline'});
      const due=jest.spyOn(approval,'timeoutDueSystem');
      try{
        due.mockRejectedValueOnce(undefinedRelation);
        await expect(scheduled.run(tenant,'DUE','81001')).rejects.toThrow('EXTRA_LOGISTICS_TIMEOUT_FAILED');
        due.mockRejectedValueOnce(undefinedRelation);
        await expect(scheduled.run(tenant,'DUE','81002')).rejects.toThrow('EXTRA_LOGISTICS_TIMEOUT_FAILED');
        expect(enqueue).toHaveBeenCalledTimes(1);
        const [firstIncident]=await db.query("SELECT after_json FROM audit_logs WHERE action='extra_logistics.incident_failed' ORDER BY id DESC LIMIT 1");
        expect(firstIncident.after_json).toMatchObject({failureCount:2,rootCause:'DATABASE_SCHEMA_MISSING:abnormal_expense_test_batches'});
        await db.query("UPDATE audit_logs SET after_json=jsonb_set(after_json,'{lastSummaryAt}',to_jsonb($2::text)) WHERE record_id=$1 AND action='extra_logistics.incident_failed'",[firstIncident.after_json.incidentId,new Date(Date.now()-61*60*1000).toISOString()]);
        due.mockRejectedValueOnce(undefinedRelation);
        await expect(scheduled.run(tenant,'DUE','81003')).rejects.toThrow('EXTRA_LOGISTICS_TIMEOUT_FAILED');
        expect(enqueue).toHaveBeenCalledTimes(2);
        due.mockRejectedValueOnce(missingColumn);
        await expect(scheduled.run(tenant,'DUE','81004')).rejects.toThrow('EXTRA_LOGISTICS_TIMEOUT_FAILED');
        expect(enqueue).toHaveBeenCalledTimes(3);
        await expect(scheduled.reportSchedulerFailure(tenant,'KdosAbnormalTimeoutV1','81004')).resolves.toMatchObject({reported:true,changed:true});
        expect(enqueue).toHaveBeenCalledTimes(3);
        due.mockResolvedValueOnce({expired:0} as never);
        await expect(scheduled.run(tenant,'DUE','81005')).resolves.toMatchObject({expired:0});
        expect(enqueue).toHaveBeenCalledTimes(4);
        expect(enqueue.mock.calls.map(call=>call[1]?.eventType)).toEqual([
          'abnormal.expense.runtime_failed','abnormal.expense.runtime_failed','abnormal.expense.runtime_failed','abnormal.expense.runtime_recovered',
        ]);
        const [recovery]=await db.query("SELECT after_json FROM audit_logs WHERE action='extra_logistics.recovery_notice_sent' ORDER BY id DESC LIMIT 1");
        expect(recovery.after_json.failureCount).toBe(4);
        expect(await db.query("SELECT id FROM audit_logs WHERE action='extra_logistics.incident_recovered' AND after_json->>'recoveryExecutionId'='81005'")).toHaveLength(2);
        await expect(scheduled.reportSchedulerFailure(tenant,'KdosAbnormalTimeoutV1','81005')).resolves.toMatchObject({reported:true,changed:true});
        expect(enqueue).toHaveBeenCalledTimes(4);
        expect(await db.query("SELECT after_json FROM audit_logs WHERE action='extra_logistics.scheduler_failed' AND after_json->>'executionId'='81005'")).toHaveLength(1);
      }finally{due.mockRestore();enqueue.mockRestore();}
    });
  });
  it('retries a failed legacy recovery notice after later successful runs and does not repeat it',async()=>{
    await withScheduled(async({scheduled,notifications})=>{
      await scheduled.run(tenant,'DUE','92000');
      const [legacyRun]=await db.query("INSERT INTO audit_logs(tenant_id,resource,record_id,action,after_json,request_id,source,created_at) VALUES($1,'extra-logistics-runtime',$2,'extra_logistics.timeout_failed',$3::jsonb,'legacy-timeout-test','api',clock_timestamp()-interval '1 millisecond') RETURNING record_id,created_at",[tenant,randomUUID(),JSON.stringify({runId:'legacy-runtime-run',failedAt:new Date().toISOString(),errorCode:'EXTRA_LOGISTICS_TIMEOUT_FAILED'})]);
      // The command compares a JS millisecond timestamp to a PostgreSQL timestamp with a strict <.
      // Establish that the synthetic incident precedes the run on both clocks.
      const afterStoredTime=async(stamp:Date)=>{
        const delta=Date.now()-stamp.getTime();
        console.info('fixture app clock minus PG timestamp ms',delta);
        if(delta<=1)await new Promise(resolve=>setTimeout(resolve,2-delta));
        expect(Date.now()).toBeGreaterThan(stamp.getTime());
      };
      await afterStoredTime(legacyRun.created_at);
      const enqueue=jest.spyOn(notifications,'enqueueEvent').mockRejectedValueOnce(Error('synthetic recovery outbox failure')).mockResolvedValue(undefined as never);
      try{
        await expect(scheduled.run(tenant,'DUE','92001')).resolves.toMatchObject({expired:0});
        expect(enqueue).toHaveBeenCalledTimes(1);
        expect(await db.query("SELECT id FROM audit_logs WHERE record_id=$1 AND action='extra_logistics.incident_recovered'",[legacyRun.record_id])).toHaveLength(0);
        await expect(scheduled.run(tenant,'DUE','92002')).resolves.toMatchObject({expired:0});
        expect(enqueue).toHaveBeenCalledTimes(2);
        expect(enqueue.mock.calls[1]?.[1]?.eventType).toBe('abnormal.expense.runtime_recovered');
        const [recovered]=await db.query("SELECT after_json,created_at FROM audit_logs WHERE record_id=$1 AND action='extra_logistics.incident_recovered' AND after_json->>'recoveryExecutionId'='92002'",[legacyRun.record_id]);
        expect(recovered.after_json).toMatchObject({rootCause:'LEGACY_UNCLASSIFIED_TIMEOUT_FAILURE',failureCount:1});
        await afterStoredTime(recovered.created_at);
        await expect(scheduled.run(tenant,'DUE','92003')).resolves.toMatchObject({expired:0});
        expect(enqueue).toHaveBeenCalledTimes(2);
      }finally{enqueue.mockRestore();}
    });
  });
  it('seeds a separate runtime failure rule only from existing configured operations recipients and preserves later edits',async()=>{
    const migration=new AbnormalRuntimeFailureNotification1796622240000(),runner={query:(sql:string,params?:unknown[])=>db.query(sql,params)} as QueryRunner;
    await migration.up(runner);expect(await db.query("SELECT id FROM notification_rules WHERE event_type='abnormal.expense.runtime_failed'")).toHaveLength(0);
    const config={recipientTargets:[{type:'USER',userId:user}]};
    await db.query("INSERT INTO notification_rules(tenant_id,rule_key,name,event_type,channel,resource,recipient_rule,module_code,enabled,config) VALUES($1,'erp.sync.failed.cui-weijie','合成既有运维','erp.sync.failed','WECHAT_WORK','erp-order-sync','FIXED_USERS','data-operations',false,$2::jsonb)",[tenant,JSON.stringify(config)]);
    await migration.up(runner);const [rule]=await db.query("SELECT * FROM notification_rules WHERE tenant_id=$1 AND event_type='abnormal.expense.runtime_failed'",[tenant]);expect(rule.enabled).toBe(false);expect(rule.config.recipientTargets).toEqual(config.recipientTargets);
    await db.query("UPDATE notification_rules SET enabled=true,config=jsonb_set(config,'{recipientTargets}','[]'::jsonb),version=version+1 WHERE id=$1",[rule.id]);await migration.up(runner);
    expect((await db.query('SELECT enabled,config,version FROM notification_rules WHERE id=$1',[rule.id]))[0]).toMatchObject({enabled:true,version:2,config:{recipientTargets:[]}});
    expect(await db.query("SELECT id FROM audit_logs WHERE action='abnormal.runtime.failure_rule_seeded'")).toHaveLength(1);
    expect((await db.query("SELECT enabled,config FROM notification_rules WHERE tenant_id=$1 AND event_type='erp.sync.failed'",[tenant]))[0]).toEqual({enabled:false,config});
    await db.query('UPDATE notification_rules SET enabled=true,config=$2::jsonb WHERE id=$1',[rule.id,JSON.stringify(config)]);
    const recoveryMigration=new AbnormalRuntimeRecoveryNotification1797426000000();
    await recoveryMigration.up(runner);
    const [recoveryRule]=await db.query("SELECT enabled,config FROM notification_rules WHERE tenant_id=$1 AND event_type='abnormal.expense.runtime_recovered'",[tenant]);
    expect(recoveryRule).toEqual({enabled:true,config:{recipientTargets:config.recipientTargets,runtimeSeedSourceRuleId:rule.id}});
    await db.query("UPDATE notification_rules SET enabled=true,config=jsonb_set(config,'{recipientTargets}','[]'::jsonb),version=version+1 WHERE tenant_id=$1 AND event_type='abnormal.expense.runtime_recovered'",[tenant]);
    await recoveryMigration.up(runner);
    expect((await db.query("SELECT enabled,config,version FROM notification_rules WHERE tenant_id=$1 AND event_type='abnormal.expense.runtime_recovered'",[tenant]))[0]).toMatchObject({enabled:true,version:2,config:{recipientTargets:[]}});
  });
  it('executes the real compiled timeout CLI on the isolated schema and refuses an enabled system account',async()=>{
    await withScheduled(async()=>{
      const command=(mode:string)=>new Promise<{code:number|null;stdout:string;stderr:string}>((resolve,reject)=>{
        const child=spawn(process.execPath,[path.resolve(__dirname,'../../../dist/extra-logistics-timeout-cli.js'),mode],{cwd:path.resolve(__dirname,'../../..'),env:{...process.env,DATABASE_HOST:socket,DATABASE_PORT:'5432',DATABASE_NAME:'postgres',DATABASE_USER:'postgres',DATABASE_PASSWORD:'isolated-test-only',DATABASE_URL:'',PGOPTIONS:`-c search_path=${schema},public`,KDOS_DEFAULT_TENANT_CODE:tenant,KDOS_ABNORMAL_TIMEOUT_TENANT_ID:tenant},stdio:['ignore','pipe','pipe']});
        let stdout='',stderr='';child.stdout.on('data',part=>{stdout+=part.toString();});child.stderr.on('data',part=>{stderr+=part.toString();});child.once('error',reject);child.once('close',code=>resolve({code,stdout,stderr}));
      });
      const result=await command('DUE');expect(result.code).toBe(0);expect(result.stderr).toBe('');expect(JSON.parse(result.stdout.trim().split('\n').at(-1)!)).toMatchObject({mode:'DUE',expired:0,interrupted:0});
      expect(JSON.parse((await command('REPORT_INTERRUPTED')).stdout.trim().split('\n').at(-1)!)).toEqual({mode:'REPORT_INTERRUPTED',interrupted:0});
      await db.query('UPDATE users SET enabled=true WHERE id=$1',[KDOS_SYSTEM_TASK_USER_ID]);
      try{const denied=await command('DUE');expect(denied.code).toBe(1);expect(denied.stderr.trim()).toBe('SYSTEM_JOB_IDENTITY_INVALID');}finally{await db.query('UPDATE users SET enabled=false WHERE id=$1',[KDOS_SYSTEM_TASK_USER_ID]);}
    });
  },15000);

  it('binds only the explicitly selected existing enabled administrator as AI reader, audits the configuration and replays without mutations',async()=>{
    const previous=process.env.KDOS_DEFAULT_TENANT_CODE;process.env.KDOS_DEFAULT_TENANT_CODE=tenant;
    const configuration=new ExtraLogisticsAiConfiguration(db,app),adminId=randomUUID(),username='synthetic_env_admin';
    try{
      await expect(configuration.configureAdminReader(tenant,'missing_admin')).rejects.toThrow('AI_READER_ADMIN_IDENTITY_INVALID');
      await db.query("INSERT INTO users(id,tenant_id,username,display_name,enabled) VALUES($1,$2,$3,'合成env管理员',true)",[adminId,tenant,username]);
      await expect(configuration.configureAdminReader(tenant,username)).rejects.toThrow('AI_READER_ADMIN_IDENTITY_INVALID');
      await db.query('INSERT INTO administrator_grants(tenant_id,user_id,system_admin) VALUES($1,$2,true)',[tenant,adminId]);
      expect(await configuration.configureAdminReader(tenant,username)).toEqual({configured:true,changed:true});
      const [role]=await db.query("SELECT id,version,user_ids,is_enabled FROM abnormal_workflow_roles WHERE tenant_id=$1 AND role_code='AI_ANALYST' AND deleted_at IS NULL",[tenant]);expect(role.user_ids).toEqual([adminId]);expect(role.is_enabled).toBe(true);
      const audit=await db.query("SELECT actor_id,after_json FROM audit_logs WHERE resource='abnormal-workflow-roles' AND record_id=$1 ORDER BY id DESC LIMIT 1",[role.id]);expect(audit[0].actor_id).toBe(adminId);expect(audit[0].after_json.user_ids).toEqual([adminId]);
      expect(await configuration.configureAdminReader(tenant,username)).toEqual({configured:true,changed:false});expect((await db.query('SELECT version FROM abnormal_workflow_roles WHERE id=$1',[role.id]))[0].version).toBe(role.version);
      await db.query('UPDATE users SET enabled=false WHERE id=$1',[adminId]);await expect(configuration.configureAdminReader(tenant,username)).rejects.toThrow('AI_READER_ADMIN_IDENTITY_INVALID');
      await expect(configuration.configureAdminReader('OTHER_TENANT',username)).rejects.toThrow('AI_READER_ADMIN_CONFIGURATION_REQUIRED');
    }finally{if(previous===undefined)delete process.env.KDOS_DEFAULT_TENANT_CODE;else process.env.KDOS_DEFAULT_TENANT_CODE=previous;}
  });

  it('initializes only absent workflow role mappings by full organization paths and unique real IDs, with preview, atomic audit and disabled-setting preservation',async()=>{
    const configTenant='SYNTHETIC_ROLE_INITIALIZATION',adminId=randomUUID(),username='synthetic_role_admin',company=randomUUID(),planning=randomUUID(),marketing=randomUUID(),previous=process.env.KDOS_DEFAULT_TENANT_CODE;
    process.env.KDOS_DEFAULT_TENANT_CODE=configTenant;
    try{
      await db.query("INSERT INTO users(id,tenant_id,username,display_name) VALUES($1,$2,$3,'合成初始化管理员')",[adminId,configTenant,username]);await db.query('INSERT INTO administrator_grants(tenant_id,user_id,system_admin) VALUES($1,$2,true)',[configTenant,adminId]);
      await db.query("INSERT INTO organization_units(id,name,level,parent_id) VALUES($1,'凯南',1,NULL),($2,'计划中心',2,$1),($3,'营销中心',2,$1)",[company,planning,marketing]);
      await db.query('UPDATE organization_units SET leader_user_ids=$2::jsonb WHERE id=$1',[marketing,JSON.stringify([adminId])]);
      await db.query("INSERT INTO organization_units(id,name,level,parent_id,leader_user_ids) VALUES($1,'营销中心',3,$2,$3::jsonb)",[randomUUID(),marketing,JSON.stringify([adminId])]);
      for(const name of ['事业一部','事业二部','事业三部','事业四部','采购部','财务中心'])await db.query('INSERT INTO organization_units(id,name,level,parent_id,leader_user_ids) VALUES($1,$2,$3,$4,$5::jsonb)',[randomUUID(),name,name==='采购部'?3:2,name==='采购部'?planning:company,JSON.stringify(name==='事业四部'?[]:[adminId])]);
      const initialize=new ExtraLogisticsRoleInitialization(db,app);
      await expect(initialize.initialize(configTenant,username,true)).rejects.toMatchObject({status:400});expect(await db.query('SELECT id FROM abnormal_workflow_roles WHERE tenant_id=$1',[configTenant])).toEqual([]);
      for(const name of ['朱永远','刘丽秋','刘义响','黄开亮','蒋彩娥'])await db.query('INSERT INTO users(id,tenant_id,username,display_name) VALUES($1,$2,$3,$4)',[randomUUID(),configTenant,'synthetic_'+name,name]);
      expect(await initialize.initialize(configTenant,username)).toEqual({mode:'PLAN',created:0,pending:12,retained:0,warnings:['RECEIVING_DIVISION_4:ORGANIZATION_LEADER_NOT_CONFIGURED']});expect(await db.query('SELECT id FROM abnormal_workflow_roles WHERE tenant_id=$1',[configTenant])).toEqual([]);
      const audit=jest.spyOn(app,'auditIn').mockRejectedValueOnce(new Error('synthetic audit transaction failure'));try{await expect(initialize.initialize(configTenant,username,true)).rejects.toMatchObject({status:500});}finally{audit.mockRestore();}
      expect(await db.query('SELECT id FROM abnormal_workflow_roles WHERE tenant_id=$1',[configTenant])).toEqual([]);
      expect(await initialize.initialize(configTenant,username,true)).toMatchObject({mode:'APPLY',created:12,pending:0,retained:0});
      const roles=await db.query('SELECT id,role_code,department_id,user_ids,version,is_enabled FROM abnormal_workflow_roles WHERE tenant_id=$1 ORDER BY role_code',[configTenant]);expect(roles).toHaveLength(12);expect(roles.find((role:ExpenseRow)=>role.role_code==='MARKETING').department_id).toBe(marketing);
      expect(await db.query("SELECT id FROM audit_logs WHERE tenant_id=$1 AND resource='abnormal-workflow-roles'",[configTenant])).toHaveLength(12);
      await db.query("UPDATE abnormal_workflow_roles SET is_enabled=false,version=version+1 WHERE tenant_id=$1 AND role_code='RECEIVING_DIVISION_1'",[configTenant]);
      expect(await initialize.initialize(configTenant,username,true)).toEqual({mode:'APPLY',created:0,pending:0,retained:12,warnings:[]});
      expect((await db.query("SELECT is_enabled,version FROM abnormal_workflow_roles WHERE tenant_id=$1 AND role_code='RECEIVING_DIVISION_1'",[configTenant]))[0]).toEqual({is_enabled:false,version:2});
    }finally{if(previous===undefined)delete process.env.KDOS_DEFAULT_TENANT_CODE;else process.env.KDOS_DEFAULT_TENANT_CODE=previous;}
  });

  it('retires old writes and notifications while retaining exact original states, scoped details and private files, and leaves new flows and order sync writable',async()=>{
    const category=randomUUID(),attachment=randomUUID(),request=randomUUID(),judgment=randomUUID(),outsider=randomUUID();
    await db.query("INSERT INTO abnormal_categories(id,tenant_id,category_name) VALUES($1,$2,'合成旧异常类别')",[category,tenant]);
    await db.query("INSERT INTO abnormal_cost_attachments(id,tenant_id,object_key,name,mime_type,size,purpose) VALUES($1,$2,'private-synthetic-legacy','合成原附件.txt','text/plain',6,'DETAIL')",[attachment,tenant]);
    await db.query("INSERT INTO abnormal_responsibility_requests(id,tenant_id,abnormal_no,customer_code,order_no,division_id,initiator_id,abnormal_description,estimated_amount,confirmed_amount,severity_level_id,detail_attachment) VALUES($1,$2,'SYNTHETIC-LEGACY-001','SYNTHETIC-CUSTOMER','SYNTHETIC-OLD-ORDER',$3,$4,'合成尚未核实旧事项',120,123.45,$5,$6)",[request,tenant,logisticsSetup.primary,user,oldGeneral,attachment]);
    await db.query("INSERT INTO abnormal_responsibility_judgments(id,tenant_id,request_id,judgment_no,category_id,judgment_department_id,judge_user_id,judgment_status) VALUES($1,$2,$3,'SYNTHETIC-LEGACY-001-A',$4,$5,$6,'PENDING')",[judgment,tenant,request,category,logisticsSetup.secondary,user]);
    await db.query("INSERT INTO users(id,tenant_id,username,display_name) VALUES($1,$2,'synthetic_archive_outsider','合成无关成员')",[outsider,tenant]);
    const names=['abnormal_responsibility_requests','abnormal_responsibility_judgments','abnormal_categories','abnormal_cost_attachments'];
    const snapshot=async()=>Promise.all(names.map(table=>db.query(`SELECT row_to_json(record) value FROM ${table} record ORDER BY id`))),before=await snapshot();
    const notices=new NotificationService(db),event=await notices.enqueueEvent(tenant,{eventType:'workflow.abnormal.judgment_assigned',channel:'WECHAT_WORK',dedupKey:'synthetic-legacy-before-retirement',createdBy:user,payload:{judgmentId:judgment,judgeUserId:user}});
    await db.query("UPDATE notification_outbox SET status='PROCESSING',locked_at=now(),locked_by='synthetic-live-dispatcher' WHERE id=$1",[event.row.id]);
    const migration=new LegacyAbnormalCostReadonly1796622300000(),apply=()=>db.transaction(m=>migration.up({query:(sql:string,params?:unknown[])=>m.query(sql,params)} as QueryRunner));
    await expect(apply()).rejects.toThrow('LEGACY_ABNORMAL_NOTIFICATION_IN_FLIGHT_REVIEW_REQUIRED');expect(await db.query("SELECT tgname FROM pg_trigger WHERE tgrelid='abnormal_responsibility_requests'::regclass AND tgname='tr_legacy_abnormal_readonly'")).toEqual([]);
    await db.query("UPDATE notification_outbox SET status='PENDING',locked_at=NULL,locked_by=NULL WHERE id=$1",[event.row.id]);await apply();
    expect(await snapshot()).toEqual(before);
    for(let index=0;index<names.length;index++){
      const id=before[index][0].value.id;
      await expect(db.query(`UPDATE ${names[index]} SET version=version+1 WHERE id=$1`,[id])).rejects.toMatchObject({code:'55000'});
      await expect(db.query(`DELETE FROM ${names[index]} WHERE id=$1`,[id])).rejects.toMatchObject({code:'55000'});
    }
    await expect(db.query("INSERT INTO abnormal_categories(tenant_id,category_name) VALUES($1,'合成拒绝新建')",[tenant])).rejects.toMatchObject({code:'55000'});
    expect((await db.query('SELECT status,next_retry_at,last_error FROM notification_outbox WHERE id=$1',[event.row.id]))[0]).toEqual({status:'FAILED',next_retry_at:null,last_error:'LEGACY_ABNORMAL_COST_RETIRED'});
    expect((await db.query("SELECT enabled FROM notification_rules WHERE tenant_id=$1 AND event_type='workflow.abnormal.judgment_assigned'",[tenant]))[0].enabled).toBe(false);
    // An administrator re-enabling the old rule cannot revive a retired task.
    await db.query("UPDATE notification_rules SET enabled=true,version=version+1 WHERE tenant_id=$1 AND event_type='workflow.abnormal.judgment_assigned'",[tenant]);
    const replay=await notices.enqueueEvent(tenant,{eventType:'workflow.abnormal.judgment_assigned',channel:'WECHAT_WORK',dedupKey:'synthetic-legacy-after-retirement',createdBy:user,payload:{judgmentId:judgment,judgeUserId:user}});
    await db.query("UPDATE notification_outbox SET next_retry_at=now()+interval '1 day' WHERE tenant_id=$1 AND id<>$2::uuid AND status IN('PENDING','FAILED') AND next_retry_at IS NOT NULL",[tenant,replay.row.id]);
    await notices.claimForDispatcher(tenant,'synthetic-retired-dispatcher',100);
    expect((await db.query('SELECT status,last_error,next_retry_at FROM notification_outbox WHERE id=$1',[replay.row.id]))[0]).toEqual({status:'FAILED',last_error:'LEGACY_ABNORMAL_COST_RETIRED',next_retry_at:null});
    const old=new AbnormalCostApplicationService(db,notices,{get:async()=>({body:Buffer.from('legacy')})} as never);
    const detail=await old.detail('abnormal-responsibility-requests',request,actor);expect(detail.confirmed_amount).toBe('123.45');expect(detail.responsibility_judgments[0].judgment_status).toBe('PENDING');
    expect((await old.attachment('abnormal-responsibility-requests',request,attachment,actor)).content).toEqual(Buffer.from('legacy'));
    expect(await old.detail('abnormal-responsibility-judgments',judgment,ownActor(user))).toMatchObject({judgment_status:'PENDING',abnormal_request_link:`/workflow/abnormal-cost/requests/${request}`});
    await expect(old.detail('abnormal-responsibility-judgments',judgment,ownActor(outsider))).rejects.toMatchObject({status:404});
    const basic=(await app.detail('incident-severity-levels',oldGeneral,actor));await app.save('incident-severity-levels',oldGeneral,{expectedVersion:basic.version,policy_reference:'合成新模块仍可维护'},randomUUID(),actor);
    await db.query("UPDATE abnormal_cost_order_items SET version=version+1 WHERE tenant_id=$1",[tenant]);
    expect(await logistics.save(null,{description:'合成新流程仍可建草稿'},randomUUID(),actor)).toHaveProperty('id');
    expect(await db.query('SELECT document_id FROM abnormal_responsibility_sources WHERE source_document_id=$1',[request])).toEqual([]);expect(await snapshot()).toEqual(before);
  });

  it.each(['FIRST_REJECT','REJECT','UPSTREAM','ANALYSIS','MATERIALS'])('V6.2 merges classifications and enforces appeal %s under retry',async variant=>{
    const withMaterials=variant==='MATERIALS',mode=withMaterials?'ANALYSIS':variant;
    const beforeFlag=process.env.KDOS_ABNORMAL_MATERIALS_ENABLED;
    if(withMaterials)process.env.KDOS_ABNORMAL_MATERIALS_ENABLED='true';
    try{
    await db.transaction(async m=>{
      const runner={query:(sql:string,params?:unknown[])=>m.query(sql,params)} as QueryRunner;

      await new DepartmentApprover1797206400000().up(runner);
    });
    const {primary,secondary}=logisticsSetup;
    expect((await db.query('SELECT count(*)::int n FROM abnormal_ai_amount_rules WHERE tenant_id=$1',[tenant]))[0].n).toBe(11);
    await db.query("UPDATE users SET enabled=true,department_paths=$2::jsonb WHERE id=$1",[user,JSON.stringify([['合成公司','合成一级部门','合成二级部门']])]);
    await db.query('UPDATE organization_units SET enabled=true,approval_user_id=$1 WHERE id=ANY($2::uuid[])',[user,[primary,secondary]]);
    await db.query(`INSERT INTO abnormal_workflow_roles(tenant_id,role_code,department_id) SELECT $1,code,$2 FROM unnest(ARRAY['QUALITY_CENTER','PLANNING_CENTER']) code ON CONFLICT DO NOTHING`,[tenant,primary]);
    const code='RECEIVING_DIVISION_1';
    await db.query('UPDATE abnormal_workflow_roles SET is_enabled=true,department_id=$3 WHERE role_code=$2 AND tenant_id=$1',[tenant,code,primary]);
    const service=new ClassifiedApplication(app,logistics,new ExtraLogisticsSalesQuery(),new NotificationService(db),undefined,offlinePreview());
    const categories=await db.query("SELECT id,sub_category FROM abnormal_expense_categories WHERE tenant_id=$1 AND major_category_code='EXTRA_LOGISTICS' AND sub_category IN ('品质原因','交期原因') AND deleted_at IS NULL",[tenant]);
    expect(categories).toHaveLength(2);
    const input={...(withMaterials?{materials:{extra:[],values:{fee:'其他',basis:'实际',multi:'否',costRef:'合成账单第 3 行',conflict:'否',mreason:'合成工时记录按四比一分摊'}}}:{}),departmentId:secondary,receivingId:primary,occurrenceId:primary,discoveredOn:'2026-12-12',loss:'12000.00',quantity:0,reason:'合成测试',customer_code:'@NEW_CUSTOMER',order_number:'@VIRTUAL_ORDER',item_codes:['@VIRTUAL_ITEM'],categories:categories.map((c:ExpenseRow)=>({id:c.id,ratio:c.sub_category==='品质原因'?'80':'20'}))};
    if(withMaterials){
      await expect(service.submit({...input,materials:undefined},randomUUID(),actor)).rejects.toMatchObject({status:400});
      await expect(service.submit({...input,materials:{extra:[],values:{loss:'0'}}},randomUUID(),actor)).rejects.toMatchObject({status:400});
    }
    async function runJobs(personal:ExpenseRow[]){
      const adminReader=aiReadActor(actor);
      const requests:ExpenseRow[]=[];
      const ai=new ClassifiedAiJobs(db,new ClassifiedAiQuery(new ResponsibilityHistoryQuery(db),service),service,{
        complete:async(_alias:string,_system:string,evidence:ExpenseRow)=>{requests.push(evidence);return {content:{
          nature:'B',review:false,skill:'YES',special:'NONE',sop:'合成规则',basis:'合成操作偏差',facts:'合成事实',unknown:'无',history:'未知',skillReason:'合成培训',natureClause:'5',repeat:false,
          evidence:evidence.sources.map((s:ExpenseRow)=>s.id),
          findings:evidence.sources.map((s:ExpenseRow)=>({id:s.id,role:s.role,clause:s.rule.policy_clause,quote:s.localFact.slice(0,6),cause:'本岗偏差所致'})),
          posts:evidence.posts.map((post:ExpenseRow)=>({id:post.id,ratio:post.ratio,reason:'合成依据',fact:'本岗偏差',clause:'8',evidence:[evidence.sources[0].id]}))
        }}}
      } as never);
      await withScheduled(async()=>{
        for(let i=0;i<personal.length;i++)expect(await ai.process(tenant,async()=>adminReader)).toBe(true);
      });
      return {ai,adminReader,requests};
    }
    if(withMaterials){
      const fresh={...input,receivingId:secondary,estimatedLoss:'8000',intake:{stage:'生产装配',event:'延误',impact:'错过入仓'},materials:undefined};
      await expect(service.submit({...fresh,estimatedLoss:'-1'},randomUUID(),actor)).rejects.toMatchObject({status:400});
      const stamp=randomUUID(),submitted=await service.submit(fresh,stamp,actor);
      expect((await service.submit(fresh,stamp,actor)).id).toBe(submitted.id);
      const read=new ClassifiedQuery(service);
      const created=await read.detail(submitted.id,actor);
      expect(created.application).toMatchObject({estimatedLoss:'8000.00',loss:'12000.00',receivingId:secondary,intake:fresh.intake});
      expect(created.tasks).toHaveLength(2);
      expect(created.application.aiPreview).toMatchObject({stage:'BEFORE_DISPATCH',model:'deepseek-flash',strength:'待核'});
      const rules=await db.query('SELECT id,rule_code FROM abnormal_department_responsibility_rules WHERE tenant_id=$1',[tenant]);
      for(const t of created.tasks){
        const quality=t.payload.category==='品质原因';
        await service.act(submitted.id,{action:'DEPARTMENT',taskId:t.id,expectedVersion:t.version,data:{
          ruleId:rules.find((r:ExpenseRow)=>r.rule_code===(quality?'QUALITY_PROCESS_01':'DELIVERY_03')).id,
          compact:true,materials:{extra:[],values:quality?
            {qstep:'首检工序',qstd:'标准A',qobs:'孔位不符合图纸',qtotal:'10',qbad:'2',qinspect:'首次巡检记录',qrework:'否'}:
            {tplan:'2026-12-10T09:00',tend:'2026-12-10T12:00',tcut:'2026-12-10T10:00',tlink:'延误造成等待费',talert:'否'}},
          shares:quality?[{role:'PRODUCTION',unitId:primary,ratio:'100'}]:[{role:'PRODUCTION',unitId:primary,ratio:'80'},{role:'PMC',unitId:secondary,ratio:'20'}]
        }},randomUUID(),actor);
      }
      const jobs=(await read.detail(submitted.id,actor)).tasks.filter((r:ExpenseRow)=>r.kind==='PERSONAL');
      expect(jobs).toHaveLength(2);
      for(const task of jobs){
        const named=task.unit_id===primary;
        await service.act(submitted.id,{action:'PERSONAL',taskId:task.id,expectedVersion:task.version,data:{
          confirmed:true,people:named?{DIRECT:[user]}:{},duties:named?{statement:'已核无异议',record:'合成工单首件未检',
            jobs:{DIRECT:{action:'检查放行',result:'未执行',ability:'是',impact:'可以'}}}:{vacancy:'人员尚未确认'}
        }},randomUUID(),actor);
      }
      const facts=(await read.detail(submitted.id,actor)).tasks.filter((r:ExpenseRow)=>r.kind==='PERSONAL');
      expect(facts.map((t:ExpenseRow)=>t.payload.departmentFact).join()).toContain('检查放行');
      expect(facts.map((t:ExpenseRow)=>t.payload.departmentFact).join()).toContain('人员尚未确认');
      const {requests:captured}=await runJobs(jobs);
      expect(captured).toHaveLength(2);
      expect(captured[0]).toEqual(captured[1]);
      expect(captured[0]!.incident).toMatchObject({event:'延误',stage:'生产装配',estimatedLoss:'8000.00'});
      expect(captured[0]!.incident.amountVerified).toBeUndefined();
      expect(captured[0]!.jobChecks).toEqual([expect.objectContaining({role:'DIRECT',performance:'未执行',ability:'是'})]);
      const result=(await read.detail(submitted.id,actor)).tasks.filter((r:ExpenseRow)=>r.kind==='PERSONAL');
      expect(result.find((t:ExpenseRow)=>t.unit_id===primary)?.action).toBe('CONFIRM_AI');
      expect(result.find((t:ExpenseRow)=>t.unit_id===secondary)?.status).toBe('MANUAL');
    }
    const key=randomUUID();
    const [a,b]=await Promise.all([service.submit(input,key,actor),service.submit(input,key,actor)]);
    expect(a.id).toBe(b.id);
    const view=new ClassifiedQuery(service);
    expect((await view.list(actor)).some(row=>row.id===a.id)).toBe(true);
    expect((await view.detail(a.id,actor)).tasks).toHaveLength(2);
    const assignee={...actor,permissions:[],isSystemAdmin:false};
    expect((await view.detail(a.id,assignee)).tasks).toHaveLength(2);
    expect((await view.list(assignee)).some(t=>t.id===a.id)).toBe(true);
    await expect(view.export(assignee)).rejects.toMatchObject({status:403});
    await expect(view.detail(a.id,{...assignee,userId:KDOS_SYSTEM_TASK_USER_ID})).rejects.toMatchObject({status:403});
    const excel=await view.export(actor);
    const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(excel);
    const exported=workbook.worksheets[0]!.getSheetValues().flat().filter(v=>v===a.number);
    expect(exported).toHaveLength(1);
    const tasks=()=>db.query('SELECT * FROM classified_tasks WHERE tenant_id=$1 AND root_id=$2 ORDER BY number',[tenant,a.id]) as Promise<ExpenseRow[]>;
    const decisions=await tasks();expect(decisions.map(d=>d.amount).sort()).toEqual(['2400.00','9600.00']);
    for(const [i,t] of decisions.entries()){
      const quality=t.payload.category==='品质原因';
      const [rule]=await db.query('SELECT id FROM abnormal_department_responsibility_rules WHERE tenant_id=$1 AND rule_code=$2',[tenant,quality?'QUALITY_PROCESS_01':'DELIVERY_03']);
      const details=quality?{qstep:'首检工序',qstd:'标准A',qobs:'孔位不符合图纸',qtotal:'10',qbad:'2',qinspect:'首次巡检记录',qrework:'否'}:
        {tplan:'2026-12-10T09:00',tend:'2026-12-10T12:00',tcut:'2026-12-10T10:00',firstStep:'生产',tlink:'延误造成等待费',talert:'否',tno:'未记录预警'};
      const body={action:'DEPARTMENT',taskId:t.id,expectedVersion:t.version,data:{...(withMaterials?{materials:{extra:[],values:details}}:{}),ruleId:rule.id,shares:quality?[{role:'PRODUCTION',unitId:primary,ratio:'100'}]:[{role:'PRODUCTION',unitId:primary,ratio:'80'},{role:'PMC',unitId:secondary,ratio:'20'}]}};
      await expect(service.act(a.id,body,randomUUID(),{...actor,userId:randomUUID()})).rejects.toMatchObject({status:403});
      await service.act(a.id,body,randomUUID(),actor);
      if(i===0){
        const early=await tasks();
        if(withMaterials){
          const branch=early.filter(r=>r.kind==='PERSONAL');
          expect(branch.length).toBe(quality?1:2);
          const first=branch.find(r=>r.unit_id===primary)!;
          await service.act(a.id,{action:'PERSONAL',taskId:first.id,expectedVersion:first.version,data:{
            people:{DIRECT:[user]},confirmed:true,materials:{extra:[],values:{duty:'工序检查',defence:'已核对记录',jobRef:'工单01',dutyKind:'基本技能',
            trainingRef:'培训记录02',performance:'存在偏差',ability:'是',causality:'可以',statement:'已核无异议'}}}},randomUUID(),actor);
          const jobs=new ClassifiedAiJobs(db,{} as never,service,{} as never);
          await expect(jobs.process(tenant,async()=>actor)).resolves.toBe(false);
        }else expect(early).toHaveLength(2);
      }
    }
    const personal=(await tasks()).filter(t=>t.kind==='PERSONAL');
    expect(personal.map(t=>t.amount).sort()).toEqual(['11520.00','480.00']);
    if(withMaterials){
      const updated=personal.find(t=>t.unit_id===primary)!;
      expect(updated.payload.sourcesChanged).toBe(true);
      expect(updated.payload.members).toBeUndefined();
      expect(updated.status).toBe('PENDING');
      await expect(service.act(a.id,{action:'PERSONAL',taskId:updated.id,expectedVersion:1,data:{}},randomUUID(),actor)).rejects.toMatchObject({status:409});
    }
    const peer=mode==='ANALYSIS'?randomUUID():null;
    if(peer)await db.query("INSERT INTO users(id,tenant_id,username,display_name,enabled,wechat_user_id) VALUES($1,$2,$3,'合成同岗影响人员',true,'TEST_PEER')",
      [peer,tenant,'impact_'+peer]);
    await expect(service.act(a.id,{action:'PERSONAL',taskId:personal[0]!.id,expectedVersion:personal[0]!.version,
      data:{people:{DIRECT:[user]},confirmed:true}},randomUUID(),actor)).rejects.toMatchObject({status:400});
    for(const t of personal)await service.act(a.id,{action:'PERSONAL',taskId:t.id,expectedVersion:t.version,
      data:{...(withMaterials?{materials:{extra:[],values:{duty:'文件四第2条',defence:'已提交设备停机反证，经核不影响本岗操作',jobRef:'指令012',dutyKind:'基本技能',
        trainingRef:'培训记录01',performance:'未执行',ability:'是',causality:'可以',statement:'已核无异议'}}}:{}),departmentFact:t.unit_id===primary?'合成生产首件检查遗漏':'合成生管未及时改约',people:{DIRECT:[user],...(peer&&t.unit_id===primary?{TEAM_LEAD:[peer]}:{})},confirmed:true}},randomUUID(),actor);
    expect((await tasks()).filter(t=>t.status==='AI_PENDING')).toHaveLength(2);
    const {ai,adminReader,requests}=await runJobs(personal);
    if(withMaterials){
      const detail=await view.detail(a.id,actor);
      expect(detail.application.materials.values.fee).toBe('其他');
      expect(detail.tasks.filter((t:ExpenseRow)=>t.kind==='FINAL')).toHaveLength(0);
      for(const p of detail.tasks.filter((t:ExpenseRow)=>t.kind==='PERSONAL')){
        expect(p.action).toBe('CONFIRM_AI');
        await service.act(a.id,{action:'CONFIRM_AI',taskId:p.id,expectedVersion:p.version,data:{approve:true}},randomUUID(),actor);
      }
      expect(detail.tasks.filter((t:ExpenseRow)=>t.kind==='PERSONAL').every((t:ExpenseRow)=>t.payload.materials.values.duty==='文件四第2条')).toBe(true);
      expect(requests).toHaveLength(4);
      expect(requests[0]).toEqual(requests[1]);expect(requests[2]).toEqual(requests[3]);
      for(const request of requests){
        expect(JSON.stringify(request.applicationMaterials)).toContain('合成账单第 3 行');
        expect(JSON.stringify(request.departmentMaterials)).toContain('已提交设备停机反证');
        for(const origin of request.sources){
          const quality=origin.category==='品质原因';
          expect(JSON.stringify(origin.materials)).toContain(quality?'孔位不符合图纸':'延误造成等待费');
          expect(JSON.stringify(origin.materials)).not.toContain(quality?'延误造成等待费':'孔位不符合图纸');
        }
      }
    }
    const results=(await tasks()).filter(t=>t.kind==='FINAL');
    expect((await tasks()).filter(t=>t.kind==='PERSONAL').map(t=>t.payload.analysis.error)).toEqual([undefined,undefined]);
    for(const t of (await tasks()).filter(t=>t.kind==='PERSONAL')){
      expect(t.payload.analysis.assessment).toMatchObject({calls:2,first:'B',second:'B',retried:false});
      expect(t.payload.analysis.assessment.reasons).toContain('多部门');
    }
    expect(results).toHaveLength(10);
    const final=results.find(t=>t.assignee_id===user&&t.unit_id===primary)!;
    expect(final.delivered_at).toBeNull();
    expect(await db.transaction(m=>service.advance(m,actor))).toBe(0);
    const appeal={action:'APPEAL',taskId:final.id,expectedVersion:final.version,data:{reason:'合成申诉'}};
    await expect(service.act(a.id,appeal,randomUUID(),actor)).rejects.toMatchObject({status:409});
    await db.query("UPDATE users SET wechat_user_id='TEST_ONLY' WHERE id=$1",[user]);
    const notifications=new NotificationService(db);
    const deliveries=await notifications.claimForDispatcher(tenant,'classified-test',100);
    const expectedIds=await db.query(`SELECT id FROM notification_outbox WHERE tenant_id=$1 AND payload->>'expenseId'=$2
      AND payload->>'kind'='ASSIGNED' AND (payload->>'taskId')::uuid=ANY($3::uuid[])`,[tenant,a.id,results.filter(f=>f.assignee_id).map(f=>f.id)]);
    expect(expectedIds).toHaveLength(peer?3:2);
    const claims=deliveries.filter(c=>expectedIds.some((outbox:ExpenseRow)=>outbox.id===c.notificationId));
    expect(claims).toHaveLength(expectedIds.length);
    for(const claim of claims)expect(claim.content).toContain(a.number);
    for(const claim of claims)await notifications.markDeliverySuccess(tenant,claim.notificationId,'classified-test',{deliveryId:claim.recipients[0].deliveryId,errcode:'0'});
    const delivered=(await tasks()).find(t=>t.id===final.id)!;
    const peerBefore=(await tasks()).find(t=>t.assignee_id===peer&&peer);
    expect(delivered.deadline.getTime()-delivered.delivered_at.getTime()).toBe(432000000);
    const appealKey=randomUUID();
    appeal.expectedVersion=delivered.version;
    // A DB timestamp may be a few milliseconds ahead of the local application clock.
    const skew=delivered.delivered_at.getTime()-Date.now();
    if(skew>=0&&skew<100)await new Promise(resolve=>setTimeout(resolve,skew+2));
    const visibleFinal=(await view.detail(a.id,actor)).tasks.find((t:ExpenseRow)=>t.id===final.id);
    expect(visibleFinal.action).toBe('APPEAL');
    await service.act(a.id,appeal,appealKey,actor);await service.act(a.id,appeal,appealKey,actor);
    const duplicate=async()=>{
      const current=(await tasks()).find(t=>t.id===final.id)!;
      expect((await view.detail(a.id,actor)).tasks.find((t:ExpenseRow)=>t.id===final.id).action).toBeNull();
      await expect(service.act(a.id,{...appeal,expectedVersion:current.version},randomUUID(),actor)).rejects.toMatchObject({status:409});
    };
    await duplicate();
    expect((await tasks()).filter(t=>t.kind==='APPEAL')).toHaveLength(1);
    const decide=async(kind:string,action:string,data:ExpenseRow)=>{
      const task=(await tasks()).find(t=>t.kind===kind)!;
      expect(task.status).toBe('PENDING');
      await service.act(a.id,{action,taskId:task.id,expectedVersion:task.version,data},randomUUID(),{...actor,userId:task.assignee_id});
    };
    const elapse=()=>db.query("UPDATE classified_tasks SET deadline=now()-interval '1 day',delivered_at=now()-interval '6 days' WHERE root_id=$1 AND delivered_at IS NOT NULL",[a.id]);
    if(mode==='FIRST_REJECT'){
      await decide('APPEAL','DECIDE',{approve:false,opinion:'一审驳回'});
    }else{
      await decide('APPEAL','DECIDE',{approve:true,opinion:'合成初审'});
      await duplicate();
      if(mode==='REJECT'){
        await decide('APPEAL','DECIDE',{approve:false,opinion:'二审驳回'});
      }else{
        if(mode==='UPSTREAM')await elapse();
        const person=(await tasks()).find(t=>t.id===final.parent_id)!;
        const assigned=(await tasks()).find(t=>t.kind==='APPEAL')!.assignee_id;
        const reviewer=(await view.detail(a.id,{...actor,userId:assigned})).tasks.find((t:ExpenseRow)=>t.kind==='APPEAL');
        expect(reviewer.humanReview.version).toBe(person.version);
        expect(reviewer.appealCheck).toMatchObject({secondPass:true,highRisk:false,hasDepartmentFact:true});
        expect(reviewer.appealCheck.references).toHaveLength(2);
        expect(reviewer.appealCheck.references.every((r:ExpenseRow)=>r.matched)).toBe(true);
        const decision={approve:true,opinion:'合成人工确认依据',scope:mode,personalVersion:person.version,
          allocation:mode==='ANALYSIS'?{mode:'RATIO',nature:'A',ratios:{DIRECT:'25',TEAM_LEAD:'20',SUPERVISOR:'25',MANAGER:'20',DIRECTOR:'10'}}:{mode:'KEEP'}};
        await expect(decide('APPEAL','DECIDE',{...decision,personalVersion:person.version-1})).rejects.toMatchObject({status:409});
        await decide('APPEAL','DECIDE',decision);
        if(mode==='UPSTREAM'){
          expect(await db.transaction(m=>service.advance(m,actor))).toBe(0);
          const sources=(await tasks()).filter(t=>t.status==='VERIFY_SOURCE');
          expect(sources).toHaveLength(2);
          for(const t of sources)await service.act(a.id,{action:'VERIFY_SOURCE',taskId:t.id,expectedVersion:t.version,data:{opinion:'原金额仍正确',confirmed:true}},randomUUID(),actor);
        }
        const after=await tasks();
        const settled=after.find(t=>t.kind==='APPEAL')!;
        expect(settled.status).toBe('RESOLVED');
        expect(settled.payload.amendment.before.rows.find((r:ExpenseRow)=>r.id===final.id).amount).toBe(delivered.amount);
        const confirmed=after.find(t=>t.id===final.id)!;
        expect(confirmed.decision_version).toBe(2);
        expect(confirmed.amount).toBe(mode==='ANALYSIS'?'1440.00':delivered.amount);
        expect(after.find(t=>t.id===person.id)!.payload.analysis.nature).toBe('B');
        const guard=async()=>await withScheduled(async()=>expect(await ai.process(tenant,async()=>adminReader)).toBe(false));
        await guard();
        if(peerBefore){
          expect(confirmed.deadline).toEqual(delivered.deadline);
          const changed=after.find(t=>t.id===peerBefore.id)!;
          expect(changed.deadline).toEqual(peerBefore.deadline);
          expect(changed.amount).toBe('1152.00');
          const peerActor={...actor,userId:peer!};
          expect((await view.detail(a.id,peerActor)).tasks.find((t:ExpenseRow)=>t.id===changed.id).action).toBe('APPEAL');
          const notices=await notifications.claimForDispatcher(tenant,'classified-test',100);
          const [update]=await db.query(`SELECT id,status,last_error,payload->>'message' AS message FROM notification_outbox
            WHERE tenant_id=$1 AND payload->>'taskId'=$2 AND payload->>'kind'='RECONFIRM'`,[tenant,changed.id]);
          expect(update).toMatchObject({status:'PROCESSING',message:changed.number+' 判定已更新。原承担 '+peerBefore.amount+' 元，现承担 '+changed.amount+' 元。原申诉期限不变，详情见单据。'});
          expect(notices.find(n=>n.notificationId===update.id)?.recipients.map(r=>r.userId)).toEqual([peer]);
        }
      }
    }
    await duplicate();
    const resultNotices=await db.query("SELECT count(*)::int AS n FROM notification_outbox WHERE tenant_id=$1 AND payload->>'expenseId'=$2 AND payload->>'kind'='RESULT'",[tenant,a.id]);
    expect(resultNotices[0].n).toBe(1);
    await elapse();
    const unfiled=(await tasks()).find(t=>t.kind==='FINAL'&&t.assignee_id===user&&t.unit_id===secondary)!;
    expect((await view.detail(a.id,actor)).tasks.find((t:ExpenseRow)=>t.id===unfiled.id).action).toBeNull();
    await expect(service.act(a.id,{...appeal,taskId:unfiled.id,expectedVersion:unfiled.version},randomUUID(),actor)).rejects.toMatchObject({status:409});
    await db.query("INSERT INTO abnormal_workflow_roles(tenant_id,role_code,user_ids) VALUES($1,'GENERAL_MANAGER',$2::jsonb) ON CONFLICT DO NOTHING",[tenant,JSON.stringify([user])]);
    expect(await db.transaction(m=>service.advance(m,actor))).toBe(1);
    const checks={checked:true,vacantChecked:true,limitsChecked:true,opinion:'合成整单通过'};
    await decide('REVIEW','APPROVE',checks);
    expect((await tasks()).find(t=>t.kind==='REVIEW')!.payload.role).toBe('GENERAL_MANAGER');
    expect(await db.query('SELECT id FROM abnormal_responsibility_documents WHERE id=$1',[a.id])).toHaveLength(0);
    await decide('REVIEW','APPROVE',checks);
    expect((await tasks()).filter(t=>t.status==='EFFECTIVE')).toHaveLength(10);
    const counts=await new ResponsibilityHistoryQuery(db).batch({categoryCode:'EXTRA_LOGISTICS',subjects:[{type:'PERSONNEL',id:user},{type:'PRIMARY_DEPARTMENT',id:primary}]},actor);
    expect(counts.subjects).toHaveLength(2);
    const [facts]=await db.query('SELECT count(*)::int n,count(distinct document_id)::int roots FROM abnormal_responsibility_facts WHERE document_id=$1',[a.id]);
    expect(facts).toEqual({n:peer?5:4,roots:1});
    const archivedMessages=await db.query("SELECT payload->>'recipientId' AS recipient FROM notification_outbox WHERE payload->>'expenseId'=$1 AND payload->>'kind'='COMPLETED'",[a.id]);
    expect(archivedMessages.length).toBeGreaterThan(0);
    expect(new Set(archivedMessages.map((event:ExpenseRow)=>event.recipient)).size).toBe(archivedMessages.length);
    const history=await db.transaction(m=>new ResponsibilityHistoryQuery(db).captureIn(m,{categoryCode:'EXTRA_LOGISTICS',subjects:[{type:'PRIMARY_DEPARTMENT',id:primary}]},adminReader));
    const sample:ExpenseRow={...personal.find(t=>t.unit_id===primary)!,root_id:randomUUID()};
    const lookup=()=>db.transaction(async m=>approvedCases(m,tenant,sample,history,await m.query(
      'SELECT s.role,d.payload FROM classified_shares s JOIN classified_tasks d ON d.id=s.department_id WHERE s.personal_id=$1',[sample.id])));
    if(mode==='ANALYSIS'){
      expect(await lookup()).toEqual(expect.arrayContaining([expect.objectContaining({original:'B',revised:'A',count:1})]));
    }else expect(await lookup()).toEqual([]);
    const current=await view.detail(a.id,actor);
    const command={expectedVersion:current.version,reason:'合成试验',action:mode==='UPSTREAM'?'WITHDRAW':'REJUDGE'};
    await expect(service.lifecycle(a.id,command,randomUUID(),{...actor,isSystemAdmin:false,permissions:[]})).rejects.toMatchObject({status:403});
    const changed=await service.lifecycle(a.id,command,randomUUID(),actor);
    expect(await lookup()).toEqual([]);
    expect((await db.query("SELECT status FROM abnormal_responsibility_documents WHERE id=$1",[a.id]))[0].status).toBe(mode==='UPSTREAM'?'WITHDRAWN':'PENDING_REVIEW');
    if(mode==='REJECT'||mode==='ANALYSIS'){
      const key=randomUUID(),revision={id:a.id,version:changed.version};
      expect(await service.submit(input,key,actor,revision)).toEqual(a);
      expect(await service.submit(input,key,actor,revision)).toEqual(a);
      const updated=await view.detail(a.id,actor);
      expect(updated.previous[0].application.loss).toBe('12000.00');
      expect(updated.tasks).toHaveLength(2);
      expect(updated.shares).toEqual([]);
      expect(updated.revision).toBe(2);
      if(mode==='ANALYSIS'){
        const replacement=await db.transaction(async m=>{
          const [root]=await m.query('SELECT * FROM classified_expenses WHERE id=$1',[a.id]);
          return service.issue(m,actor,root,{kind:'FINAL',number:final.number,parentId:updated.tasks[0].id,unitId:primary,
            assignee:user,amount:final.amount,status:'PROPOSED',payload:final.payload});
        });
        expect(replacement.deadline).not.toBeNull();
        // Even a still-open stored deadline must not make the same matter eligible again.
        await db.query("UPDATE classified_tasks SET delivered_at=now()-interval '1 hour',deadline=now()+interval '1 day' WHERE id=$1",[replacement.id]);
        await expect(service.act(a.id,{...appeal,taskId:replacement.id,expectedVersion:replacement.version},randomUUID(),actor)).rejects.toMatchObject({status:409});
      }
      await elapse();
      await service.lifecycle(a.id,{...command,action:'VOID',expectedVersion:updated.version},randomUUID(),actor);
      expect((await view.detail(a.id,actor)).status).toBe('VOID');
    }
    }finally{
      if(beforeFlag===undefined)delete process.env.KDOS_ABNORMAL_MATERIALS_ENABLED;
      else process.env.KDOS_ABNORMAL_MATERIALS_ENABLED=beforeFlag;
    }
  },30000);

  it('allows an authorized test batch to choose an enabled synthetic department without relaxing formal department ownership',async()=>{
    const {primary,secondary}=logisticsSetup;
    await db.query("UPDATE users SET department_paths='[]'::jsonb WHERE tenant_id=$1 AND id=$2::uuid",[tenant,user]);
    const testActor={...actor,abnormalExpenseTestMode:true};
    const service=new ClassifiedApplication(app,logistics,new ExtraLogisticsSalesQuery(),new NotificationService(db),undefined,offlinePreview());
    const view=new ClassifiedQuery(service),options=await view.options(testActor);
    expect(options.own.map((unit:ExpenseRow)=>unit.id).sort()).toEqual(options.units.map((unit:ExpenseRow)=>unit.id).sort());
    const [category]=await db.query("SELECT id FROM abnormal_expense_categories WHERE tenant_id=$1 AND major_category_code='EXTRA_LOGISTICS' AND sub_category='品质原因' AND is_enabled AND deleted_at IS NULL",[tenant]);
    const input={departmentId:secondary,receivingId:primary,occurrenceId:secondary,discoveredOn:'2026-12-07',loss:'12000.00',quantity:1,
      reason:'隔离测试批次中的合成异常事实',customer_code:'@NEW_CUSTOMER',order_number:'@VIRTUAL_ORDER',item_codes:['@VIRTUAL_ITEM'],categories:[{id:category.id,ratio:'100'}]};
    await expect(service.submit(input,randomUUID(),testActor)).rejects.toMatchObject({status:409});
    const {batch}=await service.openTestBatch(testActor);expect(batch.status).toBe('OPEN');
    const created=await service.submit(input,randomUUID(),testActor);
    const [stored]=await db.query('SELECT test_batch_id,application->>\'department\' AS department FROM classified_expenses WHERE tenant_id=$1 AND id=$2::uuid',[tenant,created.id]);
    expect(stored.test_batch_id).toBe(batch.id);expect(stored.department).toContain('合成二级部门');
    expect((await view.list(testActor)).some((row:ExpenseRow)=>row.id===created.id)).toBe(true);
    expect((await view.list(actor)).some((row:ExpenseRow)=>row.id===created.id)).toBe(false);
    await expect(service.submit(input,randomUUID(),actor)).rejects.toMatchObject({status:403});
    const operatorId=randomUUID();await db.query("INSERT INTO users(id,tenant_id,username,display_name) VALUES($1,$2,'synthetic_test_operator','合成测试操作员')",[operatorId,tenant]);
    const testOperator={...testActor,userId:operatorId},[departmentTask]=await db.query("UPDATE classified_tasks SET status='PENDING',assignee_id=$3::uuid WHERE tenant_id=$1 AND root_id=$2::uuid AND kind='DEPARTMENT' RETURNING id",[tenant,created.id,user]);
    const objects=new Map<string,Buffer>(),storage={put:async({key,body}: {key:string;body:Buffer})=>{objects.set(key,body);return {key};},get:async(key:string)=>({body:objects.get(key)!}),delete:async(key:string)=>{objects.delete(key);}};
    const files=new ExtraLogisticsFiles(logistics,app,storage as never),sop={originalname:'synthetic-sop-note.txt',buffer:Buffer.from('合成SOP验证材料','utf8')} as Express.Multer.File;
    await expect(files.upload(sop,'SOP',testOperator,departmentTask.id)).resolves.toMatchObject({name:'synthetic-sop-note.txt',extractionStatus:'PENDING'});
    await expect(files.upload(sop,'SOP',{...testOperator,userId:randomUUID(),abnormalExpenseTestMode:false},departmentTask.id)).rejects.toMatchObject({status:403});
  },30000);
  it('separates leader and approver, preserving a manual clear and rejecting inactive, unauthorized and stale assignments',async()=>{
    await db.query(`ALTER TABLE organization_units ADD COLUMN IF NOT EXISTS updated_at timestamptz, ADD COLUMN IF NOT EXISTS updated_by text,
      ADD COLUMN IF NOT EXISTS sort_order integer, ADD COLUMN IF NOT EXISTS division text, ADD COLUMN IF NOT EXISTS created_by uuid,
      ADD COLUMN IF NOT EXISTS wechat_department_id text, ADD COLUMN IF NOT EXISTS created_at timestamptz`);
    await db.query("CREATE TABLE contacts(wechat_user_id varchar PRIMARY KEY)");
    await new OrganizationGovernance1797292800000().up({query:(sql:string)=>db.query(sql)} as QueryRunner);
    const manager=new AdminApplicationService(db,null!,null!,null!,null!);
    const operator={userId:user,name:'测试管理员',requestId:randomUUID()};
    const unit=await manager.createOrganization(tenant,{name:'合成部门',level:1,leaderUserIds:[user]},operator);
    expect(unit.approvalUserId).toBe(user);
    const patch=(approvalUserId:string|null,expectedVersion:number,op=operator)=>manager.setApprover(tenant,unit.id,{approvalUserId,expectedVersion},op);
    const read=()=>db.transaction(m=>resolveDepartmentApprover(m,tenant,unit.id));
    expect((await read())?.id).toBe(user);
    expect(await db.transaction(m=>resolveDepartmentApprover(m,'UNRELATED',unit.id))).toBeNull();
    await expect(patch(null,1,{...operator,userId:randomUUID()})).rejects.toMatchObject({status:403});
    await db.query("INSERT INTO administrator_grants(tenant_id,user_id,system_admin) VALUES($1,$2,true)",[tenant,user]);
    expect((await patch(null,1)).version).toBe(2);
    await new DepartmentApprover1797206400000().up({query:(sql:string)=>db.query(sql)} as QueryRunner);
    expect(await read()).toBeNull();
    await expect(patch(user,1)).rejects.toMatchObject({status:409});
    await expect(patch(KDOS_SYSTEM_TASK_USER_ID,2)).rejects.toMatchObject({status:400});
    const person=randomUUID();
    await db.query("INSERT INTO users(id,tenant_id,username,display_name) VALUES($1,$2,'synthetic_delegate','合成授权')",[person,tenant]);
    await patch(person,2);
    expect((await read())?.id).toBe(person);
    const organizationRegistry=new TableFilterRegistry();
    new SystemFilterSourceProvider(organizationRegistry,db,null!).onModuleInit();
    const organizationRows=new TableFilterController(new FieldCandidateService(db),organizationRegistry,{listEnabled:async()=>[]} as never,db);
    const previousOrganizationTenant=process.env.KDOS_DEFAULT_TENANT_CODE;
    process.env.KDOS_DEFAULT_TENANT_CODE=tenant;
    const organization=await organizationRows.rows({resource:'organization',search:'合成部门'},{user:{...actor,sub:user}} as never)
      .finally(()=>{if(previousOrganizationTenant===undefined)delete process.env.KDOS_DEFAULT_TENANT_CODE;else process.env.KDOS_DEFAULT_TENANT_CODE=previousOrganizationTenant;});
    expect(organization.rows).toEqual(expect.arrayContaining([expect.objectContaining({
      id:unit.id,version:3,approvalUserId:person,approverLabel:'合成授权',leaderNames:['合成发起人'],
    })]));

    await db.query("UPDATE users SET enabled=false WHERE id=$1",[person]);
    expect(await read()).toBeNull();
    expect((await db.query('SELECT leader_user_ids FROM organization_units WHERE id=$1',[unit.id]))[0].leader_user_ids).toEqual([user]);
    expect(await db.query("SELECT id FROM audit_logs WHERE record_id=$1 AND action='organization.approver.changed'",[unit.id])).toHaveLength(2);
  });

  it('projects real weekly and reporting columns with scoped order linkage and strips business identifiers',async()=>{
    const reader=aiReadActor(actor,true);
    const auth={tenantId:tenant,userId:user,username:'synthetic',requestId:randomUUID(),source:'system' as const,
      permissions:reader.permissions,tableDataScopes:reader.tableDataScopes??[]};
    const order={customer_code:'SCOPED_CUSTOMER',order_number:'SCOPED_ORDER',item_codes:['SCOPED_ITEM']};
    await db.transaction(async m=>{
      await m.query(`CREATE TEMP TABLE mps_weekly_plans(id uuid,tenant_id text,customer_code text,order_number text,item_code text,
        latest_customer_due_date date,latest_review_due_date date,planned_quantity numeric) ON COMMIT DROP;
        CREATE TEMP TABLE mps_process_reports(tenant_id text,weekly_plan_id uuid,order_number text,item_code text,process_code text,
        production_date date,production_quantity numeric,id uuid DEFAULT uuidv7()) ON COMMIT DROP`);
      const plan=randomUUID();
      await m.query(`INSERT INTO mps_weekly_plans VALUES ($1,$2,'SCOPED_CUSTOMER','SCOPED_ORDER','SCOPED_ITEM','2026-11-03','2026-11-02',100),
        (uuidv7(),'UNRELATED','SCOPED_CUSTOMER','SCOPED_ORDER','SCOPED_ITEM',null,null,90)`,[plan,tenant]);
      await m.query(`INSERT INTO mps_process_reports VALUES ($1,$2,'SCOPED_ORDER','SCOPED_ITEM','cutting','2026-11-01',20),
        ('UNRELATED',$2,'SCOPED_ORDER','SCOPED_ITEM','cutting','2026-11-01',70),($1,uuidv7(),'SCOPED_ORDER','SCOPED_ITEM','cutting','2026-11-01',50)`,[tenant,plan]);
      const result=await expenseProductionEvidence(m,auth,order);
      expect(result.plans).toHaveLength(1);
      expect(result.reports).toEqual([{plan:1,process:'cutting',day:'2026-11-01',quantity:'20'}]);
      expect(JSON.stringify(result)).not.toContain('SCOPED_');
      expect(JSON.stringify(result)).not.toContain(plan);
      expect((await expenseProductionEvidence(m,{...auth,tableDataScopes:[]},order)).plans).toBeUndefined();
      expect((await expenseProductionEvidence(m,{...auth,permissions:auth.permissions.filter(key=>key!=='mps-process-reports:productionQuantity:read')},order)).reports).toBeUndefined();
    });
  });

  it('V6.2 diagnostic - unconfigured functional leaders ignore explicit approver until leadership is restored',async()=>{
    const {primary,secondary}=logisticsSetup;
    const service=new ClassifiedApplication(app,logistics,new ExtraLogisticsSalesQuery(),new NotificationService(db),undefined,offlinePreview());
    const view=new ClassifiedQuery(service);
    const [c]=await db.query("SELECT id FROM abnormal_expense_categories WHERE tenant_id=$1 AND sub_category='品质原因' AND is_enabled AND deleted_at IS NULL",[tenant]);
    await db.query("UPDATE users SET department_paths=$2::jsonb WHERE id=$1",[user,JSON.stringify([['合成公司','合成一级部门','合成二级部门']])]);
    await db.query("UPDATE organization_units SET leader_user_ids='[]'::jsonb WHERE id IN ($1,$2)",[primary,logisticsSetup.root]);
    await db.query('UPDATE organization_units SET approval_user_id=$2 WHERE id=$1',[primary,user]);
    const a=await service.submit({departmentId:secondary,receivingId:primary,occurrenceId:primary,discoveredOn:'2026-12-12',loss:'5000.00',quantity:0,reason:'配置恢复验证',customer_code:'@NEW_CUSTOMER',order_number:'@VIRTUAL_ORDER',item_codes:['@VIRTUAL_ITEM'],categories:[{id:c.id,ratio:'100'}]},randomUUID(),actor);
    const t=(await view.detail(a.id,actor)).tasks[0];
    const missing={taskId:t.id,expectedVersion:t.version,action:'ASSIGN',data:{}};
    await expect(service.act(a.id,missing,randomUUID(),actor)).rejects.toMatchObject({status:409});
    await db.query('UPDATE organization_units SET leader_user_ids=$2::jsonb WHERE id=$1',[primary,JSON.stringify([user])]);
    expect(t.status).toBe('CONFIG');expect(t.action).toBe('ASSIGN');
    expect(t.assignment).toMatchObject({unitId:primary,recipientId:null,departmental:true,functional:true});
    const preview=async()=>{
      const {recipientId,unitId,roleVersion,departmentVersion}=(await view.detail(a.id,actor)).tasks[0].assignment;
      return {recipientId,unitId,roleVersion,departmentVersion};
    };
    const first=await preview();
    expect(first.recipientId).toBe(user);
    await expect(service.act(a.id,{...missing,data:{...first,recipientId:randomUUID()}},randomUUID(),actor)).rejects.toMatchObject({status:409});
    await db.query('UPDATE organization_units SET version=version+1 WHERE id=$1',[primary]);
    await expect(service.act(a.id,{...missing,data:first},randomUUID(),actor)).rejects.toMatchObject({status:409});
    const command={...missing,data:await preview()};
    await expect(service.act(a.id,command,randomUUID(),{...actor,isSystemAdmin:false,permissions:[]})).rejects.toMatchObject({status:403});
    await service.act(a.id,command,randomUUID(),actor);
    const next=(await view.detail(a.id,actor)).tasks[0];
    expect(next.status).toBe('PENDING');expect(next.assignee_id).toBe(user);
    expect(next.assignment).toBeUndefined();
    expect(next.payload.assignment.recipientId).toBe(user);
    expect(await db.query("SELECT id FROM notification_outbox WHERE tenant_id=$1 AND payload->>'taskId'=$2 AND payload->>'kind'='ASSIGNED'",[tenant,t.id])).toHaveLength(1);
    await expect(service.act(a.id,command,randomUUID(),actor)).rejects.toMatchObject({status:409});
  });
  it('matches only exact authorized order, allocation, BOM and production facts at the business date',async()=>{
    await db.transaction(async m=>{
      await m.query(`CREATE TEMP TABLE sales_orders(item_number text,source_system text,source_database text,order_date date,planned_delivery_date date,review_due_date date,customer_code text,order_number text) ON COMMIT DROP;
        CREATE TEMP TABLE sales_delivery_lines(tenant_id text,source_system text,source_database text) ON COMMIT DROP;
        CREATE TEMP TABLE mps_order_allocations(id uuid,tenant_id text,item_code text,item_name text,unit text,expected_shipping_date date,customer_code text,order_number text,archived_at date,order_date date) ON COMMIT DROP;
        CREATE TEMP TABLE rd_allocation_bom_state(tenant_id text,allocation_id uuid,rd_expected_date date) ON COMMIT DROP;
        CREATE TEMP TABLE mps_weekly_plans(id uuid,tenant_id text,customer_code text,order_number text,item_code text,latest_customer_due_date date,latest_review_due_date date,planned_quantity numeric,created_at timestamptz) ON COMMIT DROP;
        CREATE TEMP TABLE mps_process_reports(id uuid DEFAULT uuidv7(),tenant_id text,weekly_plan_id uuid,order_number text,item_code text,process_code text,production_date date,production_quantity numeric) ON COMMIT DROP;
        INSERT INTO sales_orders VALUES ('I','S','D','2026-01-01','2026-02-01','1900-01-01','C','O'),('I','S','D2','2026-01-01','2026-02-02',null,'C','O');
      `);
      const id=randomUUID();
      await m.query("INSERT INTO sales_delivery_lines VALUES ($1,'S','D'),('OTHER','S','D2')",[tenant]);
      await m.query("INSERT INTO mps_order_allocations VALUES ($1,$2,'I','测试展示架','个','2026-03-01','C','O',null,'2026-01-01')",[id,tenant]);
      await m.query("INSERT INTO rd_allocation_bom_state VALUES ($1,$2,'2026-01-04')",[tenant,id]);
      await m.query("INSERT INTO mps_weekly_plans VALUES ($1,$2,'C','O','I',null,null,10,'2026-01-01')",[id,tenant]);
      await m.query("INSERT INTO mps_process_reports VALUES (DEFAULT,$1,$2,'O','I','cut','2026-01-02',2),(DEFAULT,$1,$2,'O','I','cut','2026-04-01',5)",[tenant,id]);
      const s=await supportIn(m,aiReadActor(actor,true),{item_codes:['I'],order_number:'O',customer_code:'C',initiatedOn:'2026-01-03'});
      expect(s.lines.map(l=>l.value)).toEqual(['2026-01-01','2026-02-01','2026-03-01','2026-01-04']);
      expect(s.itemNames).toEqual({1:'测试展示架'});expect(s.itemUnit).toBe('I / 个');expect(s.production?.reports).toHaveLength(1);
    });
  });
  it.each([false,true])('V6.2 test batch - one named person, five days, 5000 exactly, station receipt %s',async station=>{
    const {primary,secondary}=logisticsSetup,operator={...actor,abnormalExpenseTestMode:true};
    const notices=new NotificationService(db),service=new ClassifiedApplication(app,logistics,new ExtraLogisticsSalesQuery(),notices,undefined,offlinePreview());
    const view=new ClassifiedQuery(service);
    const testIds=[randomUUID(),randomUUID()];
    for(const [i,id] of testIds.entries())await db.query("INSERT INTO users(id,tenant_id,username,display_name,wechat_user_id,enabled) VALUES($1,$2,$3,$4,$5,true)",[id,tenant,'simulated_'+i,['刘丽秋','崔玮杰'][i],'LOCAL_ONLY_'+i]);
    process.env.KDOS_ABNORMAL_TEST_MODE_ENABLED='true';process.env.KDOS_ABNORMAL_TEST_RECIPIENT_IDS=testIds.join(',');
    try{
    const {batch}=await service.openTestBatch(operator);
    const [c]=await db.query("SELECT id FROM abnormal_expense_categories WHERE tenant_id=$1 AND sub_category='品质原因' AND is_enabled AND deleted_at IS NULL",[tenant]);
    const [rule]=await db.query("SELECT id FROM abnormal_department_responsibility_rules WHERE tenant_id=$1 AND rule_code='QUALITY_PROCESS_01'",[tenant]);
    const receipt=randomUUID();
    if(station){
      process.env.KDOS_ABNORMAL_MATERIALS_ENABLED='true';
      process.env.KDOS_ABNORMAL_ACCEPTANCE_RECEIPT=receipt;
    }
    const body={...(station?{testAcceptance:true,materials:{extra:[],values:{fee:'其他',multi:'否',basis:'实际',conflict:'否',costRef:'账单行 3'}}}:{}),departmentId:secondary,receivingId:primary,occurrenceId:primary,discoveredOn:'2026-12-12',loss:'5000.00',quantity:0,reason:'空岗验证',customer_code:'@NEW_CUSTOMER',order_number:'@VIRTUAL_ORDER',item_codes:['@VIRTUAL_ITEM'],categories:[{id:c.id,ratio:'100'}]};
    if(station){
      await expect(service.submit(body,randomUUID(),operator)).rejects.toMatchObject({status:403});
      await expect(service.submit(body,receipt,actor)).rejects.toMatchObject({status:403});
    }
    const a=await service.submit(body,receipt,operator);
    const detail=()=>view.detail(a.id,operator);
    const wb=new ExcelJS.Workbook();await wb.xlsx.load(await view.export(operator));
    const rows=wb.worksheets[0]!.getSheetValues().filter(Array.isArray) as unknown[][];
    expect(rows[0]![8]).toBe('测试批次');
    expect(rows.find(r=>r[1]===a.number)?.[8]).toBe(batch.batch_code);
    expect(rows.some(r=>r[8]==='正式')).toBe(true);
    const formal=new ExcelJS.Workbook();await formal.xlsx.load(await view.export(actor));
    expect(formal.worksheets[0]!.columnCount).toBe(7);
    expect(formal.worksheets[0]!.getSheetValues().flat()).not.toContain(a.number);
    const act=async(action:string,data:ExpenseRow)=>{const t=(await detail()).tasks.find((t:ExpenseRow)=>t.action===action)!;await service.act(a.id,{action,taskId:t.id,expectedVersion:t.version,data},randomUUID(),operator);};
    await act('DEPARTMENT',{...(station?{materials:{extra:[],values:{qstep:'工序一',qstd:'规范甲',qobs:'尺寸异常',qtotal:'3',qbad:'1',qinspect:'质检报告',qrework:'否'}}}:{}),ruleId:rule.id,shares:[{role:'PRODUCTION',unitId:primary,ratio:'100'}]});
    await act('PERSONAL',{...(station?{materials:{extra:[],values:{duty:'首件复核岗位',defence:'对照记录',jobRef:'首件工单01',dutyKind:'基本技能',trainingRef:'培训记录01',
      performance:'存在偏差',ability:'是',causality:'可以',statement:'已核无异议'}}}:{}),departmentFact:'合成首件检查遗漏',people:{DIRECT:[testIds[0]]},confirmed:true});
    let round=0;
    const ai=new ClassifiedAiJobs(db,new ClassifiedAiQuery(new ResponsibilityHistoryQuery(db),service),service,{
      complete:async(_alias:string,_system:string,evidence:ExpenseRow)=>({content:round++===0?{review:true,reason:'需补充验证'}:{
        nature:'B',review:false,skill:'YES',special:'NONE',sop:'合成规则',basis:'合成操作偏差',facts:'合成事实',unknown:'无',history:'未知',skillReason:'合成培训',natureClause:'5',repeat:false,
        evidence:evidence.sources.map((s:ExpenseRow)=>s.id),
        findings:evidence.sources.map((s:ExpenseRow)=>({id:s.id,role:s.role,clause:s.rule.policy_clause,quote:s.localFact.slice(0,6),cause:'本岗偏差所致'})),
        posts:evidence.posts.map((post:ExpenseRow)=>({id:post.id,ratio:post.ratio,reason:'合成依据',fact:'本岗偏差',clause:'8',evidence:[evidence.sources[0].id]}))
      }})
    } as never);
    const run=()=>withScheduled(async()=>{expect(await ai.process(tenant,async()=>aiReadActor(actor))).toBe(true);});
    await run();await act('REASSESS',{...(station?{materials:{extra:[],values:{verified:'已补齐',verifyRef:'检验报告'}}}:{}),confirmed:true,opinion:'隔离合成首件报告'});await run();
    if(station){
      const state=await detail();
      expect(state.tasks.some((t:ExpenseRow)=>t.kind==='FINAL')).toBe(false);
      const pending=state.tasks.find((t:ExpenseRow)=>t.kind==='PERSONAL');
      expect(pending.action).toBe('CONFIRM_AI');
      expect(pending.payload.analysis.assessment).toMatchObject({first:'B',second:'B'});
      await expect(service.act(a.id,{taskId:pending.id,expectedVersion:pending.version,action:'PERSONAL',data:{}},randomUUID(),operator)).rejects.toMatchObject({status:409});
      await act('CONFIRM_AI',{approve:true});
      await expect(service.act(a.id,{taskId:pending.id,expectedVersion:pending.version,action:'CONFIRM_AI',data:{approve:true}},randomUUID(),operator)).rejects.toMatchObject({status:409});
    }
    const final=(await detail()).tasks.filter((t:ExpenseRow)=>t.kind==='FINAL');
    expect(final).toHaveLength(4);
    expect(final.filter((f:ExpenseRow)=>!f.assignee_id)).toHaveLength(3);
    const worker='isolated-check';
    const pending=async()=>db.query("SELECT id FROM notification_outbox WHERE payload->>'expenseId'=$1",[a.id]);
    const named=final.find((t:ExpenseRow)=>t.assignee_id)!;
    const stationAction=(t:ExpenseRow,action:string,data:ExpenseRow={})=>service.act(a.id,{action,taskId:t.id,expectedVersion:t.version,data},randomUUID(),operator);
    if(station){
      expect(await pending()).toHaveLength(0);
      await expect(stationAction(named,'TEST_ELAPSE')).rejects.toMatchObject({status:409});
      await stationAction(named,'TEST_ACK');
      await expect(stationAction(named,'TEST_ACK')).rejects.toMatchObject({status:409});
    }else await expect(stationAction(named,'TEST_ACK')).rejects.toMatchObject({status:403});
    const ids=(await db.query("SELECT id FROM notification_outbox WHERE payload->>'expenseId'=$1 AND payload->>'kind'='ASSIGNED' AND (payload->>'taskId')::uuid=ANY($2::uuid[])",[a.id,final.map((f:ExpenseRow)=>f.id)])).map((x:ExpenseRow)=>x.id);
    const claims=(await notices.claimForDispatcher(tenant,worker,100)).filter(c=>ids.includes(c.notificationId));
    expect(claims.length).toBe(ids.length);if(!station)expect(claims.length).toBeGreaterThan(0);
    for(const claim of claims){
      expect(claim.recipients).toHaveLength(2);
      expect(claim.content).toMatch(/^【KDOS异常费用测试】本消息为测试阶段发送的消息。/);
      for(const r of claim.recipients){
        expect((await notices.authorizeDelivery(tenant,claim.notificationId,worker,r.deliveryId)).authorized).toBe(true);
        await notices.markDeliverySuccess(tenant,claim.notificationId,worker,{deliveryId:r.deliveryId,errcode:'0'});
      }
    }
    const delivered=(await detail()).tasks.find((t:ExpenseRow)=>t.assignee_id===testIds[0]&&t.kind==='FINAL');
    expect(delivered.action).toBe('APPEAL');
    expect(delivered.deadline.getTime()-delivered.delivered_at.getTime()).toBe(432000000);
    expect(await db.transaction(m=>service.advance(m,actor))).toBe(0);
    if(station){
      await stationAction(delivered,'TEST_ELAPSE');
      expect((await service.testMode(operator)).batch.test_clock_at).toEqual(batch.test_clock_at);
      expect((await detail()).tasks.find((t:ExpenseRow)=>t.id===named.id).action).toBeNull();
    }else{
      await service.setTestClock(batch.id,new Date(delivered.deadline.getTime()+1000).toISOString(),batch.version,operator);
      expect(await db.transaction(m=>service.advance(m,actor))).toBe(1);
    }
    const review=(await detail()).tasks.find((t:ExpenseRow)=>t.kind==='REVIEW');
    expect(review.payload).toMatchObject({company:'3500.00',assigned:'450.00',unassigned:'1050.00'});
    await act('APPROVE',{checked:true,limitsChecked:true,vacantChecked:true,opinion:'合成金额核验'});
    if(station){
      expect(await pending()).toHaveLength(0);
      const done=(await detail()).tasks.find((t:ExpenseRow)=>t.kind==='REVIEW');
      const report={autofill:true,required:true,citation:true};
      expect((await detail()).application.silentRun).toBe(true);
      await expect(stationAction(done,'TEST_REPORT',report)).rejects.toMatchObject({status:403});
      expect(await pending()).toHaveLength(0);
      expect(await db.query("SELECT id FROM notification_outbox WHERE payload->>'expenseId'=$1",[a.id])).toHaveLength(0);
    }
    const completed=await db.query("SELECT id FROM notification_outbox WHERE payload->>'expenseId'=$1 AND payload->>'kind'='COMPLETED'",[a.id]);
    expect(completed).toHaveLength(station?0:1);
    if(!station){
      const merged=(await notices.claimForDispatcher(tenant,worker,100)).find(c=>c.notificationId===completed[0].id)!;
      expect(merged.recipients).toHaveLength(2);
      expect(merged.content).toMatch(/^【KDOS异常费用测试】本消息为测试阶段发送的消息。/);
      expect(merged.content).toContain('整单归档合并通知');
    }
    expect((await detail()).status).toBe('ARCHIVED');
    expect(final.filter((f:ExpenseRow)=>f.assignee_id)).toHaveLength(1);expect(claims).toHaveLength(station?0:1);
    expect(Number(review.payload.unassigned)).toBeGreaterThan(0);
    expect(await db.query("SELECT id FROM abnormal_responsibility_facts WHERE document_id=$1 AND subject_type='PERSONNEL'",[a.id])).toHaveLength(1);
    expect(await db.query("SELECT id FROM abnormal_responsibility_documents WHERE id=$1 AND test_batch_id=$2",[a.id,batch.id])).toHaveLength(1);
    if(station){
      const sourceId=randomUUID();
      await db.transaction(async m=>{
        await new ExpenseHistoryRun1798300000000().up({query:(sql:string)=>m.query(sql)} as QueryRunner);
        await m.query("SELECT set_config('app.tenant_id',$1,true)",[tenant]);
        await scopeHistory(m,operator);
        await m.query(`INSERT INTO expense_history_run(id,tenant_id,owner_id,batch,seq,source_no,source,root_id,stage,preview)
          VALUES($1,$2,$3,$4,1,'LOCAL01',$5,$6,'部门判定','{}')`,[sourceId,tenant,user,historyBatch,
          JSON.stringify({no:'LOCAL01',input:{x:1},aiFlow:{closed:false},application:{price:body.loss,fact:body.reason,day:'2026-12-12',
            client:'H-C',order:'H-O',item:'H-I',shipped:'1900-01-01',delivery:'H-D'}}),a.id]);
      });
      const copy={...body,customer_code:'H-C',order_number:'H-O',item_codes:['H-I'],testAcceptance:undefined,historyCopy:true,historyId:sourceId,historyVersion:1,
        materials:{extra:[],values:{fee:'其他',multi:'否',basis:'预估',conflict:'否',costRef:'估算记录02'}}};
      await expect(service.submit({...copy,item_codes:['DIFFERENT']},randomUUID(),operator)).rejects.toMatchObject({status:400});
      const created=await service.submit(copy,randomUUID(),operator);
      expect(created.id).not.toBe(a.id);
      expect((await view.detail(created.id,operator)).application).toMatchObject({evidenceVersion:2,evidenceSource:sourceId,silentRun:true,historyReference:{orderUnmatched:true,statedDay:null}});
      await expect(service.submit(copy,randomUUID(),operator)).rejects.toMatchObject({status:409});
      expect(await db.query("SELECT id FROM notification_outbox WHERE payload->>'expenseId'=$1",[created.id])).toHaveLength(0);
      const rd=randomUUID(),firstKey=randomUUID(),reason='定制冰箱模块图号错误，导致现场改切产生费用';
      process.env.KDOS_ABNORMAL_ACCEPTANCE_RECEIPT=firstKey;
      await db.query("INSERT INTO organization_units(id,name,level,parent_id,leader_user_ids) VALUES($1,'研发中心',2,$2,$3::jsonb)",[rd,logisticsSetup.root,JSON.stringify([testIds[0]])]);
      await db.query("UPDATE abnormal_workflow_roles SET department_id=$2,is_enabled=true WHERE tenant_id=$1 AND role_code='QUALITY_CENTER'",[tenant,primary]);
      const design={...body,materials:undefined,reason,estimatedLoss:body.loss,intake:{stage:'待核',event:'错漏'},categories:[]};
      const count=()=>db.query("SELECT id FROM classified_expenses WHERE application->>'reason'=$1",[reason]);
      let calls=0;
      const manual={reviews:new ManualReviewBook(),complete:async()=>{
        calls++;
        expect(await count()).toHaveLength(0);
        if(calls===1)throw Error('provider unavailable');
        return {modelId:'deepseek-flash',finishedAt:new Date().toISOString(),
          content:{r:[[1,'设计','无','冰箱模块图号错误','图号错误导致现场改切','原图及实际生产版本记录','明确','品质原因','无','无']]}};
      }};
      const testApp=new ClassifiedApplication(app,logistics,new ExtraLogisticsSalesQuery(),notices,undefined,manual as never);
      const preview=new ClassifiedPreviewController(testApp,view,manual as never);
      const req={user:{...operator,sub:operator.userId},requestId:operator.requestId} as never;
      const draftOf=(d:ExpenseRow)=>({loss:d.loss,estimatedLoss:d.estimatedLoss,reason:d.reason,intake:d.intake,quantity:d.quantity,
        item_codes:d.item_codes,customer_code:d.customer_code,order_number:d.order_number,discoveredOn:d.discoveredOn});
      await expect(testApp.submit(design,firstKey,operator)).rejects.toMatchObject({status:409});
      expect(calls).toBe(0);
      await expect(preview.suggest(draftOf(design),req)).rejects.toThrow();
      expect(await count()).toHaveLength(0);
      const suggestion=await preview.suggest(draftOf(design),req);
      Object.assign(design,{manualReview:suggestion.manualReview});
      await expect(testApp.submit({...design,reason:reason+'变更'},firstKey,operator)).rejects.toMatchObject({status:409});
      expect(await count()).toHaveLength(0);
      const saved=await testApp.submit(design,firstKey,operator);
      expect((await testApp.submit(design,firstKey,operator)).id).toBe(saved.id);
      expect(calls).toBe(2);
      const result=await view.detail(saved.id,operator);
      expect(result.application.aiPreview).toMatchObject({categorySource:'AUTO',research:true,stage:'BEFORE_DISPATCH'});
      expect(result.tasks).toHaveLength(1);
      expect(result.tasks[0]).toMatchObject({unit_id:rd,assignee_id:testIds[0],payload:{category:'品质原因',research:true}});
      expect(await db.query("SELECT id FROM notification_outbox WHERE payload->>'expenseId'=$1",[saved.id])).toHaveLength(0);
      const batchKey=randomUUID(),batchFact='批量出货后发现源头设计不符合客户要求，造成整批产品尺寸不符并批量退货';
      process.env.KDOS_ABNORMAL_ACCEPTANCE_RECEIPT=batchKey;
      const batchManual={reviews:new ManualReviewBook(),
        complete:async()=>({modelId:'deepseek-flash',finishedAt:new Date().toISOString(),
          content:{r:[[1,'设计','无','源头设计不符合客户要求','设计不符合要求造成批量退货','出货记录及客户验收标准','明确','品质原因','QUALITY_DESIGN_03',batchFact]]}})
      };
      const multiple=new ClassifiedApplication(app,logistics,new ExtraLogisticsSalesQuery(),notices,undefined,batchManual as never);
      const batchController=new ClassifiedPreviewController(multiple,view,batchManual as never);
      const multiBody={...design,reason:batchFact,loss:'213.37',estimatedLoss:'213.37'};
      const multiToken=await batchController.suggest(draftOf(multiBody),req);
      const multi=await multiple.submit({...multiBody,manualReview:multiToken.manualReview},batchKey,operator);
      const review=await view.detail(multi.id,operator);
      expect(review.tasks).toHaveLength(1);
      expect(review.tasks[0]).toMatchObject({unit_id:rd,kind:'DEPARTMENT',status:'PENDING'});
      expect(review.application.aiPreview.rule).toMatchObject({code:'QUALITY_DESIGN_03',shares:[
        {role:'DESIGN',amount:'106.69'},{role:'QUALITY',amount:'106.68'}]});
      expect(review.shares).toHaveLength(0);
      const requestAdvice={taskId:review.tasks[0].id,version:review.tasks[0].version,revision:review.revision,facts:{qobs:'已核对批量出货记录'}};
      const spy=jest.spyOn(batchManual,'complete');
      await expect(batchController.department(multi.id,{...requestAdvice,version:-1},req)).rejects.toMatchObject({status:403});
      expect(spy).not.toHaveBeenCalled();
      const advice=await batchController.department(multi.id,requestAdvice,req);
      expect(advice).toMatchObject({stage:'DEPARTMENT',rule:{code:'QUALITY_DESIGN_03'}});
      expect(spy).toHaveBeenCalledTimes(1);
      const unchanged=await view.detail(multi.id,operator);
      expect(unchanged.tasks[0]).toMatchObject({status:'PENDING',version:requestAdvice.version});
      expect(unchanged.shares).toHaveLength(0);
      const reviewer={...operator,userId:testIds[0],isSystemAdmin:false,abnormalExpenseTestMode:false};
      await expect(view.sampleReview(reviewer)).rejects.toMatchObject({status:403});
      const reviewId=randomUUID();
      const sample={no:'SAMPLE-ACL',input:{x:1150},application:{fact:batchFact},sampleReview:{
        batch:review.test_batch_id,id:reviewId,readers:[reviewer.userId]}};
      await db.query("INSERT INTO expense_history_run(id,tenant_id,owner_id,batch,source_no,seq,source) VALUES ($1,$2,$3,'HIST-20261218-R50',$4,1150,$5)",
        [reviewId,tenant,operator.userId,sample.no,JSON.stringify(sample)]);
      const visible=await view.sampleReview(reviewer);
      expect(visible).toHaveLength(1);
      expect(visible[0]).toMatchObject({original:sample.no,tasks:[],application:{fact:batchFact}});
      expect(visible[0]).not.toHaveProperty('sampleReview');
      await expect(view.sampleReview({...reviewer,userId:randomUUID()})).rejects.toMatchObject({status:403});
      await db.query('DELETE FROM expense_history_run WHERE id=$1 AND tenant_id=$2',[reviewId,tenant]);
      expect(await db.query("SELECT id FROM notification_outbox WHERE payload->>'expenseId'=$1",[multi.id])).toHaveLength(0);
      expect((await detail()).status).toBe('ARCHIVED');
    }
    }finally{delete process.env.KDOS_ABNORMAL_ACCEPTANCE_RECEIPT;delete process.env.KDOS_ABNORMAL_MATERIALS_ENABLED;delete process.env.KDOS_ABNORMAL_TEST_MODE_ENABLED;delete process.env.KDOS_ABNORMAL_TEST_RECIPIENT_IDS;}
  },30000);
});

// Only for isolated DB regression fixtures. Real provider acceptance uses the production client separately.
function offlinePreview(){
  return {reviews:{get:(_actor:unknown,_body:unknown,input:{fact:string})=>({
    at:new Date().toISOString(),row:[1,'待核','无',input.fact.slice(0,12),'合成单据需补齐交接记录','原始交接明细及发生环节','待核','无','无','无']
  })}} as never;
}

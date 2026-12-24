import { allocationBomWaiting } from './rd-allocation-bom-state';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import { DataSource } from 'typeorm';
import { rdOrderBomDetailColumns, rdOrderBomDivisionColumns, rdOrderBomOrderColumns, rdOrderBomReportFields, rdOrderBomReportResource } from '@kdos/contracts';
import { buildDataScopeClause } from '../../common/filtering/data-scope';
import { TableFilterRegistry, type TableFilterActor, type TableFilterSource, type TablePrintRowQuery, type TableFilterCandidateQuery } from '../../common/filtering/table-filter.registry';
import { parseFilterGroup, type ParsedFilterGroup } from '../../common/filtering/filter.contract';
import { SqlFilterCompiler } from '../../common/filtering/sql-filter.compiler';
import { assertSpreadsheetNotEncrypted } from '../../spreadsheet-upload';
import { bomTemplateReferenceMatches, isBomCalendarDate, parseBomTemplateDate } from './rd-bom-date-workbook';
import { RdOrderBomReader } from '../../integrations/e10/rd-order-bom.reader';
import { UnifiedBomQueryService } from './unified-bom.query.service';
import { createBomMatcher, orderBomStatus, waitingDays, type E10BomBundle, type LocalBomHead } from './rd-order-bom-report.calculator';

import { e10CloseSql, summarizeClose } from '../master-plan-system/e10-close-status';
type Allocation = { e10CloseStatus?:string; id: string; tenantId: string; divisionId: string | null; divisionName: string | null; orderNumber: string; itemCode: string; itemName: string | null; orderDate: string | null; expectedShippingDate: string | null; rdExpectedDate?:string|null; rdExpectedDateVersion?:number; pmcRequiredDate?:string|null; pmcRequiredDateVersion?:number; canEditExpectedDate?:boolean; canEditPmcRequiredDate?:boolean; allocationDate?:string|null; initialBomStatus?:string|null; trackedBomStatus?:'Y'|'N'|null; lockedWaitingDays?:number|null };
type ReportRow = Record<string, unknown> & { id: string; tenantId?: string; divisionId: string | null; orderNumber?: string; itemCode?: string; bomStatus?: string | null; bomVerified?: boolean; bomWaitingDays?: number | null; currentWaitingDays?: number | null };
const viewColumns = { detail: rdOrderBomDetailColumns, orders: rdOrderBomOrderColumns, divisions: rdOrderBomDivisionColumns } as const;
const allocationColumns = { id: 'id', createdBy: 'created_by', divisionId: 'division_id', orderNumber: 'order_number', itemCode: 'item_code', itemName: 'item_name', orderDate: 'order_date', pmcRequiredDate: 'pmc_required_date', rdExpectedDate: 'rd_expected_date', customerDueDate: 'expected_shipping_date' };
const dateKeys = new Set(['allocationDate','orderDate','pmcRequiredDate','rdExpectedDate','customerDueDate','bomApprovalDate']);
const shanghaiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const shanghaiDateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
const formatShanghaiDate = (date: Date) => {
  const parts = shanghaiDateFormatter.formatToParts(date);
  const part = (type: string) => parts.find(entry => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
};
function reportDateDisplay(field: { key: string }, value: unknown): string | undefined {
  if (field.key === 'initialBomStatus' && (value == null || value === '')) return '';
  if (!dateKeys.has(field.key)) return undefined;
  if (value == null || value === '') return '';
  const raw = String(value).trim();
  // These report values are SQL DATE or E10 local wall-clock timestamps without
  // an offset. Preserve their business calendar day; convert only true instants.
  const localCalendarValue = raw.match(/^(\d{4}-\d{2}-\d{2})(?:$|[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$)/);
  if (localCalendarValue) return localCalendarValue[1];
  const instant = new Date(raw);
  return Number.isNaN(instant.getTime()) ? raw : formatShanghaiDate(instant);
}
const stableId = (key: string) => {
  const hex = createHash('sha256').update(key).digest('hex').slice(0, 32).split('');
  hex[12] = '5'; hex[16] = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
  const text = hex.join(''); return `${text.slice(0,8)}-${text.slice(8,12)}-${text.slice(12,16)}-${text.slice(16,20)}-${text.slice(20)}`;
};
const textDateTime = (value: string | null) => value ? `${value.slice(0,10)} 00:00:00` : null;

function valuesOf(rule: any): unknown[] { return Array.isArray(rule.values) ? rule.values : rule.value == null ? [] : [rule.value]; }
function testRule(row: ReportRow, rule: any): boolean {
  const key = String(rule.field ?? ''), value = row[key], operator = String(rule.operator ?? '').toLowerCase();
  const empty = value == null || value === '';
  const numeric = ['bomWaitingDays','currentWaitingDays','itemCount','unmatchedBomItemCount','existingBomItemCount','missingBomItemCount','completionRate','initialBomCompletionRate','orderCount','averageBomWaitingDays'].includes(key);
  const compare = (left: unknown, right: unknown) => numeric ? Number(left) - Number(right) : (dateKeys.has(key) ? String(left ?? '').slice(0,10) : String(left ?? '')).localeCompare(dateKeys.has(key) ? String(right ?? '').slice(0,10) : String(right ?? ''));
  if (operator === 'is_empty') return empty;
  if (operator === 'is_not_empty') return !empty;
  if (operator === 'in' || operator === 'not_in') { const hit = valuesOf(rule).map(String).includes(String(value ?? '')); return operator === 'in' ? hit : !hit; }
  if (operator === 'between') return !empty && compare(value,rule.min) >= 0 && compare(value,rule.max) <= 0;
  if (empty && ['gt','gte','lt','lte'].includes(operator)) return false;
  if (operator === 'dynamic') throw new BadRequestException('BOM报表日期筛选不支持动态范围，请指定明确日期');
  const expected = String(rule.value ?? ''), actual = String(value ?? '');
  switch (operator) {
    case 'eq': return actual === expected || (dateKeys.has(key) && actual.slice(0,10) === expected.slice(0,10));
    case 'neq': return actual !== expected && (!dateKeys.has(key) || actual.slice(0,10) !== expected.slice(0,10));
    case 'contains': return actual.toLowerCase().includes(expected.toLowerCase());
    case 'not_contains': return !actual.toLowerCase().includes(expected.toLowerCase());
    case 'starts_with': return actual.toLowerCase().startsWith(expected.toLowerCase());
    case 'gt': return compare(value,rule.value) > 0;
    case 'gte': return compare(value,rule.value) >= 0;
    case 'lt': return compare(value,rule.value) < 0;
    case 'lte': return compare(value,rule.value) <= 0;
    default: throw new BadRequestException(`BOM报表不支持筛选操作：${operator}`);
  }
}
function testGroup(row: ReportRow, group: ParsedFilterGroup): boolean {
  const tests = [...group.rules.map(rule => testRule(row, rule)), ...(group.groups ?? []).map(child => testGroup(row, child))];
  return !tests.length || (group.logic === 'OR' ? tests.some(Boolean) : tests.every(Boolean));
}
function viewFields(view: keyof typeof viewColumns) {
  return viewColumns[view].map(([key, label]) => {
    const field = rdOrderBomReportFields.find(candidate => candidate.key === key);
    if (!field) throw new Error(`订单BOM报表视图字段未登记：${key}`);
    return { ...field, label };
  });
}
function readable(actor: TableFilterActor, key: string) {
  if (actor.hasFieldPermission) return actor.hasFieldPermission(rdOrderBomReportResource, key, 'read');
  return actor.isSystemAdmin === true || actor.permissions.includes('*') || actor.moduleAdminCodes?.includes('rd') === true || actor.permissions.includes(`${rdOrderBomReportResource}:${key}:read`);
}

@Injectable()
export class RdOrderBomReportQueryService {
  private readonly logger = new Logger(RdOrderBomReportQueryService.name);
  constructor(private readonly dataSource: DataSource, private readonly registry: TableFilterRegistry, private readonly e10: RdOrderBomReader, @Optional() private readonly unified?: UnifiedBomQueryService) {}

  async getExpectedDate(allocationId: string, actor: TableFilterActor) {
    const trusted = actor.isSystemAdmin || actor.permissions.includes('*') || actor.moduleAdminCodes?.includes('rd');
    if (!trusted && (!actor.permissions.includes(`${rdOrderBomReportResource}:*:read`) || !actor.permissions.includes(`${rdOrderBomReportResource}:rdExpectedDate:read`))) {
      throw new ForbiddenException('当前用户没有研发预计日期查看权限');
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(allocationId)) throw new BadRequestException('订单分配记录无效');
    const params: unknown[] = [actor.tenantId,allocationId], scope = this.scope(actor,params,'read');
    const [row] = await this.dataSource.transaction(async manager => {
      await manager.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);
      return manager.query(`SELECT tracking.rd_expected_date::text "rdExpectedDate",tracking.rd_expected_date_version "version" FROM rd_allocation_bom_state tracking
        JOIN mps_order_allocations record ON record.tenant_id=tracking.tenant_id AND record.id=tracking.allocation_id
        WHERE tracking.tenant_id=$1 AND tracking.allocation_id=$2::uuid AND record.archived_at IS NULL
          AND record.order_status='已审核' AND (${scope})`,params);
    });
    if (!row) throw new NotFoundException('订单分配记录不存在或不在当前数据范围');
    return {allocationId,rdExpectedDate:row.rdExpectedDate??null,version:Number(row.version)};
  }

  private trusted(actor:TableFilterActor){return actor.isSystemAdmin||actor.permissions.includes('*')||actor.moduleAdminCodes?.includes('rd');}
  private hasAction(actor:TableFilterActor,action:'read'|'update'|'batch_update'|'import'){return this.trusted(actor)||actor.permissions.includes(`${rdOrderBomReportResource}:*:${action}`);}
  private assertDateWrite(actor:TableFilterActor,actions:Array<'read'|'update'|'batch_update'|'import'>){
    if(!actions.every(action=>this.hasAction(actor,action))||!(this.trusted(actor)||actor.permissions.includes(`${rdOrderBomReportResource}:rdExpectedDate:update`)))throw new ForbiddenException('当前用户没有研发预计日期维护权限');
    if(!(this.trusted(actor)||actor.permissions.includes(`${rdOrderBomReportResource}:rdExpectedDate:read`)))throw new ForbiddenException('当前用户没有研发预计日期查看权限');
  }
  private assertPmcDateWrite(actor:TableFilterActor,actions:Array<'read'|'update'|'batch_update'|'import'>){const trusted=this.trusted(actor),key=`${rdOrderBomReportResource}:pmcRequiredDate`;if(!actions.every(a=>this.hasAction(actor,a))||!(trusted||actor.permissions.includes(`${key}:read`))||!(trusted||actor.permissions.includes(`${key}:update`)))throw new ForbiddenException('当前用户没有生管要求日期维护权限');}
  private async savePmcRequiredDate(manager:{query:(sql:string,params?:unknown[])=>Promise<any[]>},allocationId:string,expectedVersion:number,nextDate:string|null,actor:TableFilterActor,actions:Array<'read'|'update'|'batch_update'|'import'>){
    this.assertPmcDateWrite(actor,actions);
    if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(allocationId))throw new BadRequestException('记录ID或版本无效');
    if(nextDate!==null&&!isBomCalendarDate(nextDate))throw new BadRequestException('日期必须为有效的 YYYY-MM-DD 日历日期');
    const params:unknown[]=[actor.tenantId,allocationId],scopes=[...new Set(['read',...actions])].map(a=>`(${this.scope(actor,params,a)})`);
    const [current]=await manager.query(`SELECT tracking.pmc_required_date::text value,tracking.pmc_required_date_version version FROM rd_allocation_bom_state tracking JOIN mps_order_allocations record ON record.tenant_id=tracking.tenant_id AND record.id=tracking.allocation_id WHERE tracking.tenant_id=$1 AND tracking.allocation_id=$2::uuid AND record.archived_at IS NULL AND record.order_status='已审核' AND ${scopes.join(' AND ')} FOR UPDATE OF tracking`,params);
    if(!current)throw new NotFoundException('订单BOM明细记录不存在或不在当前数据范围');
    if(Number(current.version)!==expectedVersion)throw new ConflictException('生管要求日期版本已变化，请刷新后重试');
    if((current.value??null)===nextDate)return{allocationId,pmcRequiredDate:current.value??null,version:Number(current.version),changed:false,before:current.value??null};
    const updateResult=await manager.query(`UPDATE rd_allocation_bom_state SET pmc_required_date=$3::date,pmc_required_date_version=pmc_required_date_version+1,updated_at=now() WHERE tenant_id=$1 AND allocation_id=$2::uuid AND pmc_required_date_version=$4 RETURNING pmc_required_date::text value,pmc_required_date_version version`,[actor.tenantId,allocationId,nextDate,expectedVersion]);
    const updated=Array.isArray(updateResult?.[0])?updateResult[0][0]:updateResult?.[0];if(!updated)throw new ConflictException('生管要求日期版本已变化，请刷新后重试');
    await manager.query(`INSERT INTO audit_logs(tenant_id,actor_id,actor_name,resource,record_id,action,before_json,after_json,request_id,source,created_by,updated_by) VALUES($1,$2::uuid,$3,$4,$5,'rd.order-bom.pmc-required-date.updated',$6::jsonb,$7::jsonb,$8,$9,$2::uuid,$2::uuid)`,[actor.tenantId,actor.userId,actor.username,rdOrderBomReportResource,allocationId,JSON.stringify({pmcRequiredDate:current.value??null}),JSON.stringify({pmcRequiredDate:updated.value??null}),actor.requestId,(actor as TableFilterActor&{source?:string}).source==='api'?'api':'web']);
    return{allocationId,pmcRequiredDate:updated.value??null,version:Number(updated.version),changed:true,before:current.value??null};
  }
  /** Shared business write for single edit, web batch and Excel confirmation. */
  private async saveExpectedDate(manager:{query:(sql:string,params?:unknown[])=>Promise<any[]>},allocationId:string,expectedVersion:number,nextDate:string|null,actor:TableFilterActor,actions:Array<'read'|'update'|'batch_update'|'import'>){
    this.assertDateWrite(actor,actions);
    if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(allocationId))throw new BadRequestException('记录ID或版本无效');
    if(nextDate!==null&&!isBomCalendarDate(nextDate))throw new BadRequestException('日期必须为有效的 YYYY-MM-DD 日历日期');
    const params:unknown[]=[actor.tenantId,allocationId],scopeActions=[...new Set(['read',...actions])];
    const clauses=scopeActions.map(action=>`(${this.scope(actor,params,action)})`);
    const [current]=await manager.query(`SELECT tracking.rd_expected_date::text "rdExpectedDate",tracking.rd_expected_date_version "version"
      FROM rd_allocation_bom_state tracking JOIN mps_order_allocations record ON record.tenant_id=tracking.tenant_id AND record.id=tracking.allocation_id
      WHERE tracking.tenant_id=$1 AND tracking.allocation_id=$2::uuid AND record.archived_at IS NULL AND record.order_status='已审核'
        AND ${clauses.join(' AND ')} FOR UPDATE OF tracking`,params);
    if(!current)throw new NotFoundException('订单BOM明细记录不存在或不在当前数据范围');
    if(Number(current.version)!==expectedVersion)throw new ConflictException('研发预计日期版本已变化，请刷新或重新下载模板');
    if((current.rdExpectedDate??null)===nextDate)return{allocationId,rdExpectedDate:current.rdExpectedDate??null,version:Number(current.version),changed:false,before:current.rdExpectedDate??null};
    const updateResult=await manager.query(`UPDATE rd_allocation_bom_state SET rd_expected_date=$4::date,rd_expected_date_version=rd_expected_date_version+1,updated_at=now()
      WHERE tenant_id=$1 AND allocation_id=$2::uuid AND rd_expected_date_version=$3
      RETURNING rd_expected_date::text "rdExpectedDate",rd_expected_date_version "version"`,[actor.tenantId,allocationId,expectedVersion,nextDate]);
    const updated=Array.isArray(updateResult?.[0])?updateResult[0][0]:updateResult?.[0];
    if(!updated)throw new ConflictException('研发预计日期版本已变化，请刷新后重试');
    await manager.query(`INSERT INTO audit_logs(tenant_id,actor_id,actor_name,resource,record_id,action,before_json,after_json,request_id,source,created_by,updated_by)
      VALUES($1,$2::uuid,$3,$4,$5,'rd.order-bom.expected-date.updated',$6::jsonb,$7::jsonb,$8,$9,$2::uuid,$2::uuid)`,
    [actor.tenantId,actor.userId,actor.username,rdOrderBomReportResource,allocationId,JSON.stringify({rdExpectedDate:current.rdExpectedDate??null}),JSON.stringify({rdExpectedDate:updated.rdExpectedDate??null}),actor.requestId,(actor as TableFilterActor&{source?:string}).source==='api'?'api':'web']);
    return{allocationId,rdExpectedDate:updated.rdExpectedDate??null,version:Number(updated.version),changed:true,before:current.rdExpectedDate??null};
  }
  async updateExpectedDate(allocationId:string,body:{expectedVersion?:unknown;rdExpectedDate?:unknown},actor:TableFilterActor){
    this.assertDateWrite(actor,['read','update']);
    if(!body||!Object.hasOwn(body,'expectedVersion')||!Object.hasOwn(body,'rdExpectedDate'))throw new BadRequestException('必须提供真实记录版本和新研发预计日期');
    if(!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(allocationId)||!Number.isSafeInteger(body.expectedVersion)||Number(body.expectedVersion)<1)throw new BadRequestException('记录ID或版本无效');
    if(body.rdExpectedDate!==null&&!isBomCalendarDate(body.rdExpectedDate))throw new BadRequestException('日期必须为有效的 YYYY-MM-DD 日历日期');
    const result=await this.dataSource.transaction(async manager=>{await manager.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);return this.saveExpectedDate(manager,allocationId,Number(body.expectedVersion),body.rdExpectedDate as string|null,actor,['read','update']);});
    return{allocationId,rdExpectedDate:result.rdExpectedDate,version:result.version};
  }

  async updatePmcRequiredDate(allocationId:string,body:{expectedVersion?:unknown;pmcRequiredDate?:unknown},actor:TableFilterActor){
    this.assertPmcDateWrite(actor,['read','update']);
    if(!body||!Object.hasOwn(body,'expectedVersion')||!Object.hasOwn(body,'pmcRequiredDate')||!Number.isSafeInteger(body.expectedVersion)||Number(body.expectedVersion)<1)throw new BadRequestException('必须提供真实记录版本和生管要求日期');
    if(body.pmcRequiredDate!==null&&!isBomCalendarDate(body.pmcRequiredDate))throw new BadRequestException('日期必须为有效的 YYYY-MM-DD 日历日期');
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(allocationId))throw new BadRequestException('记录ID无效');
    return this.dataSource.transaction(async manager=>{
      await manager.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);
      const result=await this.savePmcRequiredDate(manager,allocationId,Number(body.expectedVersion),body.pmcRequiredDate as string|null,actor,['read','update']);
      return{allocationId,pmcRequiredDate:result.pmcRequiredDate,version:result.version};
    });
  }
  async batchUpdatePmcRequiredDates(body:{records?:unknown;pmcRequiredDate?:unknown;idempotencyKey?:unknown},actor:TableFilterActor){
    this.assertPmcDateWrite(actor,['read','update','batch_update']);
    if(!Array.isArray(body?.records)||!body.records.length||body.records.length>50000||typeof body.idempotencyKey!=='string'||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(body.idempotencyKey))throw new BadRequestException(Array.isArray(body?.records)&&body.records.length>50000?`当前请求包含${body.records.length}条记录，超过单次日期批量修改上限50000条。请缩小选择范围后重试。`:'批量记录或幂等键无效；单次最多修改50000条');
    if(body.pmcRequiredDate!==null&&!isBomCalendarDate(body.pmcRequiredDate))throw new BadRequestException('日期必须为有效的 YYYY-MM-DD 日历日期');
    const records=body.records as Array<{id?:unknown;expectedVersion?:unknown}>;const seen=new Set<string>();
    for(const row of records){if(typeof row?.id!=='string'||!Number.isSafeInteger(row.expectedVersion)||Number(row.expectedVersion)<1||seen.has(row.id))throw new BadRequestException('记录ID/版本无效或记录重复');seen.add(row.id);}
    const requestHash=createHash('sha256').update(JSON.stringify({records,pmcRequiredDate:body.pmcRequiredDate})).digest('hex');
    return this.dataSource.transaction(async manager=>{
      await manager.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);
      const key=JSON.stringify(['rd-bom-pmc-date-batch',actor.tenantId,actor.userId,body.idempotencyKey]);
      const [prior]=await manager.query('SELECT request_hash,response_json FROM idempotency_keys WHERE key=$1 FOR UPDATE',[key]);
      if(prior){if(prior.request_hash!==requestHash)throw new ConflictException('相同幂等键不能用于不同批量修改请求');return{...prior.response_json,repeated:true};}
      const items:any[]=[];
      for(const row of records){try{items.push({id:row.id,success:true,...await this.savePmcRequiredDate(manager,row.id as string,Number(row.expectedVersion),body.pmcRequiredDate as string|null,actor,['read','update','batch_update'])});}catch(error){items.push({id:row.id,success:false,reason:error instanceof Error?error.message:'更新失败'});}}
      const response={batchId:body.idempotencyKey,succeeded:items.filter(x=>x.success&&x.changed).length,unchanged:items.filter(x=>x.success&&!x.changed).length,failed:items.filter(x=>!x.success).length,items};
      await manager.query(`INSERT INTO audit_logs(tenant_id,actor_id,actor_name,resource,record_id,action,before_json,after_json,request_id,source,created_by,updated_by) VALUES($1,$2::uuid,$3,$4,NULL,'rd.order-bom.pmc-required-date.batch-updated','{}'::jsonb,$5::jsonb,$6,'web',$2::uuid,$2::uuid)`,[actor.tenantId,actor.userId,actor.username,rdOrderBomReportResource,JSON.stringify(response),actor.requestId]);
      await manager.query('INSERT INTO idempotency_keys(key,request_hash,response_json) VALUES($1,$2,$3::jsonb)',[key,requestHash,JSON.stringify(response)]);return response;
    });
  }

  async batchUpdateExpectedDates(body:{records?:unknown;rdExpectedDate?:unknown;idempotencyKey?:unknown},actor:TableFilterActor){
    this.assertDateWrite(actor,['read','update','batch_update']);
    if(!Array.isArray(body?.records)||!body.records.length||body.records.length>50000||typeof body.idempotencyKey!=='string'||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(body.idempotencyKey))throw new BadRequestException(Array.isArray(body?.records)&&body.records.length>50000?`当前请求包含${body.records.length}条记录，超过单次日期批量修改上限50000条。请缩小选择范围后重试。`:'批量记录或幂等键无效；单次最多修改50000条');
    if(body.rdExpectedDate!==null&&!isBomCalendarDate(body.rdExpectedDate))throw new BadRequestException('日期必须为有效的 YYYY-MM-DD 日历日期');
    const records=body.records as Array<{id?:unknown;expectedVersion?:unknown}>,seen=new Set<string>();
    for(const row of records){if(typeof row?.id!=='string'||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(row.id)||!Number.isSafeInteger(row.expectedVersion)||Number(row.expectedVersion)<1||seen.has(row.id))throw new BadRequestException('记录ID/版本无效或记录重复');seen.add(row.id);}
    const requestHash=createHash('sha256').update(JSON.stringify({records,rdExpectedDate:body.rdExpectedDate})).digest('hex');
    return this.dataSource.transaction(async manager=>{
      await manager.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);
      const key=JSON.stringify(['rd-bom-date-batch',actor.tenantId,actor.userId,body.idempotencyKey]);
      const [prior]=await manager.query('SELECT request_hash,response_json FROM idempotency_keys WHERE key=$1 FOR UPDATE',[key]);
      if(prior){if(prior.request_hash!==requestHash)throw new ConflictException('相同幂等键不能用于不同批量修改请求');return{...prior.response_json,repeated:true};}
      const items:any[]=[];
      for(const row of records){try{items.push({id:row.id,success:true,...await this.saveExpectedDate(manager,row.id as string,Number(row.expectedVersion),body.rdExpectedDate as string|null,actor,['read','update','batch_update'])});}
        catch(error){items.push({id:row.id,success:false,reason:error instanceof Error?error.message:'记录修改失败'});}}
      const response={batchId:body.idempotencyKey,succeeded:items.filter(item=>item.success&&item.changed).length,unchanged:items.filter(item=>item.success&&!item.changed).length,failed:items.filter(item=>!item.success).length,items};
      await manager.query(`INSERT INTO audit_logs(tenant_id,actor_id,actor_name,resource,record_id,action,before_json,after_json,request_id,source,created_by,updated_by)
        VALUES($1,$2::uuid,$3,$4,NULL,'rd.order-bom.expected-date.batch-updated','{}'::jsonb,$5::jsonb,$6,'web',$2::uuid,$2::uuid)`,[actor.tenantId,actor.userId,actor.username,rdOrderBomReportResource,JSON.stringify(response),actor.requestId]);
      await manager.query('INSERT INTO idempotency_keys(key,request_hash,response_json) VALUES($1,$2,$3::jsonb)',[key,requestHash,JSON.stringify(response)]);return response;
    });
  }

  private async allowedMaintenanceIds(ids:string[],actor:TableFilterActor,actions:Array<'read'|'update'|'batch_update'|'import'>){
    if(!ids.length)return new Set<string>();
    return this.dataSource.transaction(async manager=>{
      await manager.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);
      const params:unknown[]=[actor.tenantId,ids];
      const scopes=[...new Set(actions)].map(action=>`(${this.scope(actor,params,action)})`);
      const rows=await manager.query(`SELECT record.id::text id FROM mps_order_allocations record
        JOIN rd_allocation_bom_state tracking ON tracking.tenant_id=record.tenant_id AND tracking.allocation_id=record.id
        WHERE record.tenant_id=$1 AND record.id=ANY($2::uuid[]) AND record.archived_at IS NULL AND record.order_status='已审核'
          AND ${scopes.join(' AND ')}`,params);
      return new Set<string>(rows.map((row:any)=>String(row.id)));
    });
  }

  async updateTemplate(query:{context?:Record<string,unknown>;search?:unknown;filterGroup?:unknown;selectedIds?:unknown;fieldKey?:unknown},actor:TableFilterActor){
    if(query.fieldKey!=null&&!['pmcRequiredDate','rdExpectedDate'].includes(String(query.fieldKey)))throw new BadRequestException('日期模板类型无效，请下载生管日期模板或研发日期模板');
    const dateField=query.fieldKey==='pmcRequiredDate'?'pmcRequiredDate':'rdExpectedDate';
    if(dateField==='pmcRequiredDate')this.assertPmcDateWrite(actor,['read','update','batch_update','import']);else this.assertDateWrite(actor,['read','update','batch_update','import']);
    if(!readable(actor,dateField))throw new ForbiddenException(`当前用户没有${dateField==='pmcRequiredDate'?'生管要求日期':'研发预计日期'}查看权限`);
    const context=query.context&&typeof query.context==='object'?query.context:{view:'detail'};
    if(this.view(context.view)!=='detail')throw new BadRequestException('更新模板仅适用于订单BOM明细');
    this.detailView(context,'detail');
    const selectedIds=query.selectedIds==null?undefined:Array.isArray(query.selectedIds)?query.selectedIds.map(String):null;
    if(selectedIds===null||selectedIds?.length===0||selectedIds&&selectedIds.length>5000||selectedIds?.some(id=>!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(id)))throw new BadRequestException(selectedIds&&selectedIds.length>5000?`当前勾选${selectedIds.length}条记录，超过单次模板下载上限5000条。请缩小下载范围。`:'所选记录无效');
    const templateFields=viewFields('detail').filter(field=>field.key!== (dateField==='pmcRequiredDate'?'rdExpectedDate':'pmcRequiredDate') && readable(actor,field.key));
    const rows:any[]=[];let total=0;
    for(let page=1;page<=6;page++){
      const result=await this.listRows({actor,page,pageSize:1000,search:String(query.search??''),filterGroup:query.filterGroup,context,fieldKeys:templateFields.map(field=>field.key),action:'read',...(selectedIds?{ids:selectedIds}:{})} as any);
      total=result.total;if(total>5000)throw new BadRequestException(`当前符合条件的数据共${total}条，超过单次模板下载上限5000条。请通过筛选条件或勾选记录，将下载范围缩小至5000条以内。`);
      rows.push(...result.rows);if(rows.length>=total)break;
    }
    const ids=rows.map(row=>String(row.id));
    const allowed=await this.allowedMaintenanceIds(ids,actor,['read','update','batch_update','import']);
    const editableCapability=dateField==='pmcRequiredDate'?'canEditPmcRequiredDate':'canEditExpectedDate';
    const versionField=dateField==='pmcRequiredDate'?'pmcRequiredDateVersion':'version';
    const eligible=rows.filter(row=>allowed.has(String(row.id))&&row[editableCapability]===true&&Number.isSafeInteger(Number(row[versionField])));
    if(selectedIds&&(eligible.length!==selectedIds.length||new Set(eligible.map(row=>row.id)).size!==selectedIds.length))throw new ForbiddenException('所选记录已不在当前视图、筛选或可维护数据范围内，请重新选择');
    if(eligible.length>5000)throw new BadRequestException(`当前符合条件的数据共${eligible.length}条，超过单次模板下载上限5000条。请通过筛选条件或勾选记录，将下载范围缩小至5000条以内。`);
    const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('订单BOM明细更新');
    const dateLabel=dateField==='pmcRequiredDate'?'生管要求日期':'研发预计日期';
    const schema=templateFields.map(field=>({key:field.key,label:field.label}));
    const columns=[...schema.map(field=>({header:field.key===dateField?dateLabel:field.label,key:field.key,width:field.key===dateField?20:Math.min(32,Math.max(14,field.label.length*2+4))})),{header:'记录ID',key:'id',width:38},{header:'版本',key:'version',width:12}];
    sheet.columns=columns;
    const dateColumn=columns.findIndex(column=>column.key===dateField)+1,versionColumn=columns.findIndex(column=>column.key==='version')+1;
    for (const key of ['id', 'orderNumber', 'itemCode']) {
      const index = columns.findIndex(column => column.key === key);
      if (index >= 0) sheet.getColumn(index + 1).numFmt = '@';
    }
    sheet.getColumn(versionColumn).numFmt = '0';
    sheet.getColumn(dateColumn).numFmt = 'yyyy-mm-dd';
    eligible.forEach(row=>{const values=Object.fromEntries(schema.map(field=>[field.key,row[field.key]??null]));sheet.addRow({...values,[dateField]:row[dateField]?new Date(`${String(row[dateField]).slice(0,10)}T00:00:00Z`):null,id:row.id,version:Number(row[versionField])});});
    const help=book.addWorksheet('填写说明');help.addRows([['仅更新已有订单BOM明细；本资源不支持新增。'],['除目标日期列外，所有业务字段均为按当前读取权限生成的只读参照列；记录ID和版本为受保护身份列。'],[`${dateLabel}格式：YYYY-MM-DD。空白单元格不修改；填写有效日期进行更新；填写【清空】显式清空。`],['上传后先预览，确认后才写入。过期版本、重复记录、无效日期和越权记录会拒绝。']]);
    const [manifest]=await this.dataSource.transaction(async manager=>{
      await manager.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);
      await manager.query("DELETE FROM rd_bom_expected_date_import_previews WHERE tenant_id=$1 AND expires_at<now()",[actor.tenantId]);
      return manager.query(`INSERT INTO rd_bom_expected_date_import_previews(tenant_id,user_id,record_kind,payload_json,expires_at)
        VALUES($1,$2::uuid,'TEMPLATE',$3::jsonb,now()+interval '7 days') RETURNING id`,[actor.tenantId,actor.userId,JSON.stringify({dateField,schema,rows:eligible.map(row=>({id:row.id,version:Number(row[versionField]),references:Object.fromEntries(schema.map(field=>[field.key,row[field.key]??null]))}))})]);
    });
    const identity=book.addWorksheet('KDOS_TEMPLATE_MANIFEST');identity.state='veryHidden';identity.addRow(['KDOS订单BOM更新模板',manifest.id]);identity.addRow(['dateField',dateField]);identity.addRow(['schema',JSON.stringify(schema)]);
    eligible.forEach(row=>identity.addRow([row.id,Number(row[versionField]),JSON.stringify(Object.fromEntries(schema.map(field=>[field.key,row[field.key]??null])))]));
    return Buffer.from(await book.xlsx.writeBuffer());
  }

  private assertLiteralBomCell(cell: ExcelJS.Cell, label: string) {
    if (cell.type === ExcelJS.ValueType.Formula || cell.type === ExcelJS.ValueType.Error) {
      throw new Error(`「${label}」不接受公式或Excel错误值`);
    }
  }

  async previewUpdateImport(file: Buffer, query: { context?: unknown; search?: unknown; filterGroup?: unknown }, actor: TableFilterActor) {
    let stage = 'UPLOAD';
    try {
      if (!file.length) throw new BadRequestException('未收到Excel文件，请重新选择已保存的 .xlsx 文件上传');
      const preview = await this.buildUpdateImportPreview(file, query, actor, current => { stage = current; });
      if (preview.errors.length) {
        const stages = Object.fromEntries([...new Set(preview.errors.map(error => error.stage))]
          .map(key => [key, preview.errors.filter(error => error.stage === key).length]));
        this.logger.warn(JSON.stringify({ event: 'rd_bom_date_preview_rejected', requestId: actor.requestId, status: 201, stages, counts: preview.counts }));
      }
      return preview;
    } catch (error) {
      this.logger.warn(JSON.stringify({
        event: 'rd_bom_date_preview_rejected', requestId: actor.requestId, stage,
        status: error instanceof HttpException ? error.getStatus() : 500,
      }));
      throw error;
    }
  }

  private async buildUpdateImportPreview(file: Buffer, query: { context?: unknown; search?: unknown; filterGroup?: unknown }, actor: TableFilterActor, setStage: (stage: string) => void) {
    setStage('ENCRYPTION');
    assertSpreadsheetNotEncrypted(file);
    setStage('WORKBOOK');
    const book = new ExcelJS.Workbook();
    try {
      await book.xlsx.load(file as never);
    } catch {
      throw new BadRequestException('无法读取Excel工作簿，请用 Excel 或 WPS 另存为 .xlsx 后重新上传');
    }

    setStage('TEMPLATE_IDENTITY');
    const manifestSheet = book.getWorksheet('KDOS_TEMPLATE_MANIFEST');
    const manifestId = manifestSheet?.getCell('B1').text.trim();
    if (!manifestId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(manifestId)) {
      throw new BadRequestException('文件缺少KDOS模板身份，请从BOM明细重新下载模板，在原工作簿内填写日期并另存为 .xlsx');
    }
    const [manifest] = await this.dataSource.transaction(async manager => {
      await manager.query("SELECT set_config('app.tenant_id',$1,true)", [actor.tenantId]);
      return manager.query(`SELECT payload_json FROM rd_bom_expected_date_import_previews
        WHERE tenant_id=$1 AND user_id=$2::uuid AND id=$3::uuid AND record_kind='TEMPLATE' AND expires_at>now()`, [actor.tenantId, actor.userId, manifestId]);
    });
    if (!manifest) throw new ConflictException('更新模板已过期或不属于当前登录用户，请使用当前账号重新下载模板');

    setStage('FIELD_CONTRACT');
    const dateField = manifest.payload_json?.dateField;
    if (dateField !== 'pmcRequiredDate' && dateField !== 'rdExpectedDate') {
      throw new BadRequestException('模板身份字段合同无效，请重新下载正式模板');
    }
    const dateLabel = dateField === 'pmcRequiredDate' ? '生管要求日期' : '研发预计日期';
    const legacy = !Array.isArray(manifest.payload_json?.schema);
    const schema: Array<{ key: string; label: string }> = legacy
      ? [{ key: 'itemCode', label: '品号' }, { key: 'itemName', label: '品名' }, { key: 'bomStatus', label: 'BOM状态' }, { key: dateField, label: dateLabel }]
      : manifest.payload_json.schema;
    setStage('PERMISSION');
    if (dateField === 'pmcRequiredDate') this.assertPmcDateWrite(actor, ['read', 'update', 'batch_update', 'import']);
    else this.assertDateWrite(actor, ['read', 'update', 'batch_update', 'import']);
    if (schema.some(field => !readable(actor, field.key))) {
      throw new ConflictException('模板字段读取权限已变化，请重新下载当前用户可用的模板');
    }

    setStage('HEADERS');
    const expectedHeaders = legacy ? ['记录ID', '版本', '品号', '品名', 'BOM状态', dateLabel]
      : [...schema.map(field => field.label), '记录ID', '版本'];
    const sheet = book.getWorksheet('订单BOM明细更新') ?? book.worksheets.find(candidate => candidate !== manifestSheet && candidate.name !== '填写说明');
    if (!sheet) throw new BadRequestException('找不到订单BOM数据工作表，请在原模板中填写日期');
    const headerRow = sheet.getRow(1);
    const invalidHeader = expectedHeaders.findIndex((header, index) => headerRow.getCell(index + 1).text.trim() !== header);
    const hasExtraHeader = headerRow.values instanceof Array && headerRow.values.slice(expectedHeaders.length + 1)
      .some(value => value != null && value !== '');
    if (invalidHeader >= 0 || hasExtraHeader) {
      const reason = invalidHeader >= 0 ? `第${invalidHeader + 1}列应为「${expectedHeaders[invalidHeader]}」` : '包含模板以外的列';
      throw new BadRequestException(`模板表头不符：${reason}。请恢复表头或重新下载正式模板`);
    }

    const dateColumn = expectedHeaders.indexOf(dateLabel) + 1;
    const idColumn = expectedHeaders.indexOf('记录ID') + 1;
    const versionColumn = expectedHeaders.indexOf('版本') + 1;
    const referenceColumns = schema.filter(field => field.key !== dateField)
      .map(field => ({ ...field, column: expectedHeaders.indexOf(field.label) + 1 }));
    const date1904 = Boolean(book.properties.date1904);
    const manifestRows: Array<{ id: string; version: number; references?: Record<string, unknown>; itemCode?: string; itemName?: string; bomStatus?: string }> = manifest.payload_json.rows ?? [];
    const manifestEntries = new Map(manifestRows.map(row => [row.id, row]));
    const inputRows: Array<{ row: number; id: string; expectedVersion: number; value?: string | null }> = [];
    const errors: Array<{ row: number; reason: string; stage: string }> = [];
    const previewRows: Array<{ row: number; id?: string; fieldKey: typeof dateField; classification: 'ERROR' | 'UPDATE' | 'UNCHANGED'; error?: string; expectedVersion?: number; value?: string | null; before?: string | null; after?: string | null }> = [];
    const rejectRow = (row: number, stage: string, reason: string) => {
      errors.push({ row, stage, reason });
      previewRows.push({ row, fieldKey: dateField, classification: 'ERROR', error: reason });
    };

    setStage('ROWS');
    const dataRows: ExcelJS.Row[] = [];
    const occurrences = new Map<string, number>();
    sheet.eachRow((row, index) => {
      if (index === 1 || !row.hasValues) return;
      dataRows.push(row);
      const id = row.getCell(idColumn).text.trim();
      occurrences.set(id, (occurrences.get(id) ?? 0) + 1);
    });
    const submittedRows = dataRows.length;
    if (!submittedRows) throw new BadRequestException('没有可导入数据');
    if (submittedRows > 5000) throw new BadRequestException(`当前文件包含${submittedRows}条数据，超过单次Excel导入上限5000条。请删除不需要更新的整行后重新上传。`);

    for (const row of dataRows) {
      let stage = 'RECORD_IDENTITY';
      try {
        const id = row.getCell(idColumn).text.trim();
        const versionText = row.getCell(versionColumn).text.trim();
        const version = Number(versionText);
        if (!id || !versionText) throw new Error('记录ID和版本均为必填，更新模板不支持新增');
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ||
          !/^\d+$/.test(versionText) || !Number.isSafeInteger(version) || version < 1) throw new Error('记录ID或版本无效');
        for (const column of [idColumn, versionColumn]) this.assertLiteralBomCell(row.getCell(column), expectedHeaders[column - 1]);
        if ((occurrences.get(id) ?? 0) > 1) throw new Error('文件中存在重复记录ID');
        const original = manifestEntries.get(id);
        if (!original) throw new Error('记录ID不属于本模板，请保留原记录ID或重新下载');
        if (Number(original.version) !== version) throw new Error('「版本」已被修改，请恢复原值或重新下载模板');

        stage = 'REFERENCE';
        const originalRefs = original.references ?? { itemCode: original.itemCode, itemName: original.itemName, bomStatus: original.bomStatus };
        for (const { key, label, column } of referenceColumns) {
          const cell = row.getCell(column);
          this.assertLiteralBomCell(cell, label);
          if (!bomTemplateReferenceMatches(key, originalRefs[key], cell.value, date1904)) {
            throw new Error(`只读参照列「${label}」与下载时的业务值不同，请恢复原值或重新下载模板`);
          }
        }

        stage = 'DATE';
        const dateCell = row.getCell(dateColumn);
        this.assertLiteralBomCell(dateCell, dateLabel);
        const value = parseBomTemplateDate(dateCell.value, date1904, dateLabel);
        inputRows.push({ row: row.number, id, expectedVersion: version, ...(value === undefined ? {} : { value }) });
      } catch (error) {
        rejectRow(row.number, stage, error instanceof Error ? error.message : '行数据无效');
      }
    }
    setStage('VIEW_SCOPE');
    const context=typeof query.context==='string'?(()=>{try{return JSON.parse(query.context as string);}catch{throw new BadRequestException('表格上下文格式无效');}})():query.context&&typeof query.context==='object'?query.context:{view:'detail'};
    const filterGroup=typeof query.filterGroup==='string'?(()=>{try{return JSON.parse(query.filterGroup as string);}catch{throw new BadRequestException('筛选条件格式无效');}})():query.filterGroup;
    if(this.view((context as any).view)!=='detail')throw new BadRequestException('更新导入仅适用于订单BOM明细');this.detailView(context as Record<string,unknown>,'detail');
    const visible=new Set<string>();
    for(let page=1;inputRows.length&&page<=6;page++){
      const result=await this.listRows({actor,page,pageSize:1000,search:String(query.search??''),filterGroup,context:context as Record<string,unknown>,fieldKeys:[dateField],action:'read',ids:inputRows.map(row=>row.id)} as any);
      result.rows.forEach(row=>visible.add(String(row.id)));if(visible.size>=result.total||visible.size>=inputRows.length)break;
    }
    const expectedActions=['read','update','batch_update','import'] as const,allowed=await this.allowedMaintenanceIds(inputRows.map(row=>row.id),actor,[...expectedActions]);
    let changed=0,unchanged=0,matched=0,versionConflicts=0;
    await this.dataSource.transaction(async manager=>{
      await manager.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);
      for(const input of inputRows){
        if (!allowed.has(input.id)) {
          rejectRow(input.row, 'RECORD_SCOPE', '记录已失效、未审核或不在当前可维护权限范围内，请刷新并联系管理员核对记录和权限');
          continue;
        }
        if (!visible.has(input.id)) {
          rejectRow(input.row, 'VIEW_SCOPE', '记录仍可维护，但不符合当前明细视图、搜索或筛选条件。请切换到「全部」并清空筛选和搜索后重试');
          continue;
        }
        const params:unknown[]=[actor.tenantId,input.id];const scopes=expectedActions.map(action=>`(${this.scope(actor,params,action)})`);
        const dateColumn=dateField==='pmcRequiredDate'?'pmc_required_date':'rd_expected_date',versionColumn=dateField==='pmcRequiredDate'?'pmc_required_date_version':'rd_expected_date_version';
        const [current]=await manager.query(`SELECT tracking.${dateColumn}::text value,tracking.${versionColumn} version
          FROM rd_allocation_bom_state tracking JOIN mps_order_allocations record ON record.tenant_id=tracking.tenant_id AND record.id=tracking.allocation_id
          WHERE tracking.tenant_id=$1 AND tracking.allocation_id=$2::uuid AND record.archived_at IS NULL AND record.order_status='已审核' AND ${scopes.join(' AND ')}`,params);
        if (!current) {
          rejectRow(input.row, 'RECORD_SCOPE', '记录已失效或不在当前可维护权限范围内，请刷新后重试');
          continue;
        }
        if (Number(current.version) !== input.expectedVersion) {
          versionConflicts++;
          rejectRow(input.row, 'VERSION', `${dateLabel}版本冲突，请下载最新模板`);
          continue;
        }
        matched++;
        const after=input.value===undefined?current.value??null:input.value;
        previewRows.push({...input,before:current.value??null,after,fieldKey:dateField,classification:after===(current.value??null)?'UNCHANGED':'UPDATE'});
        if(after===(current.value??null))unchanged++;else changed++;
      }
    });
    previewRows.sort((a, b) => a.row - b.row);
    errors.sort((a, b) => a.row - b.row);
    setStage('PREVIEW_STORAGE');
    const response={mode:'UPDATE',dateField,total:submittedRows,matchedCount:matched,counts:{updated:changed,unchanged,errors:errors.length,conflicts:versionConflicts},rows:previewRows,errors,previewId:null as string|null};
    if(!errors.length){const requestHash=createHash('sha256').update(file).digest('hex');const [created]=await this.dataSource.transaction(async manager=>{await manager.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);return manager.query(`INSERT INTO rd_bom_expected_date_import_previews(tenant_id,user_id,record_kind,payload_json,request_hash)
      VALUES($1,$2::uuid,'IMPORT',$3::jsonb,$4) RETURNING id`,[actor.tenantId,actor.userId,JSON.stringify({rows:previewRows,context,search:String(query.search??''),filterGroup:filterGroup??null,templateId:manifestId}),requestHash]);});response.previewId=created.id;}
    return response;
  }

  async confirmUpdateImport(previewId:string,actor:TableFilterActor){
    if(!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(previewId))throw new BadRequestException('导入预览无效');
    return this.dataSource.transaction(async manager=>{
      await manager.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);
      const [preview]=await manager.query("SELECT * FROM rd_bom_expected_date_import_previews WHERE tenant_id=$1 AND user_id=$2::uuid AND id=$3::uuid AND record_kind='IMPORT' FOR UPDATE",[actor.tenantId,actor.userId,previewId]);
      if(!preview)throw new NotFoundException('导入预览不存在');if(preview.confirmation_result)return{...preview.confirmation_result,repeated:true};if(new Date(preview.expires_at).getTime()<Date.now())throw new ConflictException('导入预览已过期，请重新上传');
      const previewRows=preview.payload_json.rows as Array<{row:number;id:string;expectedVersion:number;fieldKey?:string;value?:string|null;before:string|null;after:string|null;classification:string}>;
      if(!Array.isArray(previewRows)||!previewRows.length||previewRows.some(row=>row.classification==='ERROR'))throw new BadRequestException('导入预览含失败记录，不能确认写入');
      for(const row of previewRows){
        if(!['pmcRequiredDate','rdExpectedDate'].includes(String(row.fieldKey)))throw new BadRequestException('导入预览日期字段无效，请重新上传正式模板');
        if(typeof row.id!=='string'||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(row.id)||!Number.isSafeInteger(row.expectedVersion)||row.expectedVersion<1)throw new BadRequestException('导入预览记录身份无效，请重新上传正式模板');
        if(row.value!==undefined&&row.value!==null&&!isBomCalendarDate(row.value))throw new BadRequestException('导入预览包含无效日期，请重新上传正式模板');
      }
      let updated=0,unchanged=0;
      for(const row of previewRows){const field=row.fieldKey!;const result=field==='pmcRequiredDate'
        ?await this.savePmcRequiredDate(manager,row.id,row.expectedVersion,row.value===undefined?row.before:row.value,actor,['read','update','batch_update','import'])
        :await this.saveExpectedDate(manager,row.id,row.expectedVersion,row.value===undefined?row.before:row.value,actor,['read','update','batch_update','import']);if(result.changed)updated++;else unchanged++;}
      const result={created:0,updated,unchanged,total:previewRows.length,repeated:false};
      await manager.query(`INSERT INTO audit_logs(tenant_id,actor_id,actor_name,resource,record_id,action,before_json,after_json,request_id,source,created_by,updated_by)
        VALUES($1,$2::uuid,$3,$4,NULL,'rd.order-bom.expected-date.import-confirmed','{}'::jsonb,$5::jsonb,$6,'web',$2::uuid,$2::uuid)`,[actor.tenantId,actor.userId,actor.username,rdOrderBomReportResource,JSON.stringify({...result,previewId}),actor.requestId]);
      await manager.query('UPDATE rd_bom_expected_date_import_previews SET confirmation_result=$2::jsonb,confirmed_at=now() WHERE tenant_id=$1 AND id=$3::uuid',[actor.tenantId,JSON.stringify(result),previewId]);return result;
    });
  }

  /** Current order-progress rule: exact E10 ITEM code plus any approved E10 BOM head. */
  async resolveBomStatuses(itemCodes: string[], tenantId: string): Promise<{ statuses: Map<string, "HAS_BOM" | "NO_BOM">; warning: string | null }> {
    const codes = [...new Set(itemCodes.map(value => String(value ?? "").trim()).filter(Boolean))];
    if (!codes.length) return { statuses: new Map(), warning: null };
    let snapshot: E10BomBundle;
    try {
      snapshot = await this.e10.read(codes, true);
    } catch (error) {
      this.logger.error(JSON.stringify({ event: "division_order_progress_bom_query_failed", tenantId, itemCount: codes.length, error: error instanceof Error ? error.message : String(error) }));
      return { statuses: new Map(codes.map(code => [code, "NO_BOM"] as const)), warning: "E10图纸状态查询失败，页面按N显示；已记录查询错误。" };
    }
    const itemIdsByCode = new Map<string, Set<string>>();
    for (const item of snapshot.items) {
      if (!codes.includes(item.item_code)) continue;
      const ids = itemIdsByCode.get(item.item_code) ?? new Set<string>();
      ids.add(item.item_id.trim().toLowerCase()); itemIdsByCode.set(item.item_code, ids);
    }
    const approvedIds = new Set(snapshot.boms.filter(bom => bom.approve_status?.trim().toUpperCase() === "Y").map(bom => bom.item_id.trim().toLowerCase()));
    const statuses = new Map(codes.map(code => [code, [...(itemIdsByCode.get(code) ?? [])].some(id => approvedIds.has(id)) ? "HAS_BOM" : "NO_BOM"] as const));
    const unmatched = codes.filter(code => !itemIdsByCode.has(code));
    const noBom = codes.filter(code => itemIdsByCode.has(code) && statuses.get(code) === "NO_BOM");
    if (noBom.length) this.logger.log(JSON.stringify({ event: "division_order_progress_bom_confirmed_no_bom", tenantId, count: noBom.length, itemCodes: noBom.slice(0, 20), sourceSnapshotAt: snapshot.sourceSnapshotAt }));
    if (unmatched.length) this.logger.warn(JSON.stringify({ event: "division_order_progress_bom_item_code_unmatched", tenantId, count: unmatched.length, itemCodes: unmatched.slice(0, 20), sourceSnapshotAt: snapshot.sourceSnapshotAt }));
    try {
      const [state] = await this.dataSource.transaction("REPEATABLE READ", async manager => {
        await manager.query("SET TRANSACTION READ ONLY");
        await manager.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
        return manager.query(`SELECT last_status "lastStatus",last_error_code "lastErrorCode",last_success_at "lastSuccessAt"
          FROM rd_bom_sync_state WHERE tenant_id=$1`, [tenantId]);
      });
      if (state?.lastStatus !== "SUCCESS" || state?.lastErrorCode) this.logger.warn(JSON.stringify({ event: "division_order_progress_bom_index_not_synced", tenantId, lastStatus: state?.lastStatus ?? null, lastErrorCode: state?.lastErrorCode ?? null, lastSuccessAt: state?.lastSuccessAt ?? null }));
    } catch (error) {
      this.logger.warn(JSON.stringify({ event: "division_order_progress_bom_sync_state_check_failed", tenantId, error: error instanceof Error ? error.message : String(error) }));
    }
    return { statuses, warning: null };
  }

  onModuleInit() {
    const source: TableFilterSource = {
      code: rdOrderBomReportResource, table: 'mps_order_allocations', columns: Object.fromEntries(rdOrderBomReportFields.map(f=>[f.key,allocationColumns[f.key as keyof typeof allocationColumns]??f.key])), fields: rdOrderBomReportFields,
      runQuery: (sql, params) => this.dataSource.transaction(async manager => {
        await manager.query("SELECT set_config('app.tenant_id',$1,true)", [String(params[0])]);
        return manager.query(sql, params);
      }),
      searchColumns: ['orderNumber', 'itemCode', 'itemName'],
      authorize: actor => {
        const allowed = actor.isSystemAdmin || actor.permissions.includes('*') || actor.moduleAdminCodes?.includes('rd')
          || actor.permissions.includes(`${rdOrderBomReportResource}:*:read`) || actor.permissions.includes(`${rdOrderBomReportResource}:*:export`);
        if (!allowed) throw new ForbiddenException('当前权限组没有订单BOM报表查看权限');
      },
      buildScope: (actor, params, action = 'read') => this.scope(actor, params, action),
      exportVariant: context => {
        const view = this.view(context.view);
        const fields = viewFields(view);
        const columns = Object.fromEntries(fields.map(field => [field.key, allocationColumns[field.key as keyof typeof allocationColumns] ?? field.key]));
        return { fields, columns };
      },
      printVariant: context => {
        const fields=viewFields(this.view(context.view));
        return {fields,columns:Object.fromEntries(fields.map(field=>[field.key,allocationColumns[field.key as keyof typeof allocationColumns]??field.key]))};
      },
      exportDisplayValue: reportDateDisplay,
      printDisplayValue: reportDateDisplay,
      // listRows already resolves the department display alias. Do not send
      // these names back through the generic UUID-based department resolver.
      printResolvers: { divisionId: async rows => new Map(rows.filter(row=>row.divisionId!=null).map(row=>[String(row.id),row.divisionId])) },
      rowCapabilityKeys: ['canEditExpectedDate','canEditPmcRequiredDate'],
      listRows: query => this.listRows(query),
      candidateValues: query => this.candidateValues(query),
      printRows: query => this.listRows(query)
    };
    this.registry.register(source);
  }

  private scope(actor: TableFilterActor, params: unknown[], action: string) {
    if (actor.isSystemAdmin || actor.permissions.includes('*') || actor.moduleAdminCodes?.includes('rd')) return '1=1';
    return buildDataScopeClause({ resource: rdOrderBomReportResource, action, columns: allocationColumns, actor, params,
      expression: column => column === 'rd_expected_date' || column === 'pmc_required_date' ? `tracking.${column}` : `record.${column}` });
  }
  private view(value: unknown): keyof typeof viewColumns {
    const view = String(value ?? 'detail');
    if (view !== 'detail' && view !== 'orders' && view !== 'divisions') throw new BadRequestException('BOM报表视图无效');
    return view;
  }
  private detailView(context: Record<string, unknown>, view: keyof typeof viewColumns) {
    const value = context.detailView ?? 'all';
    if (typeof value !== 'string' || !['all','completed','in-hand'].includes(value) || view !== 'detail' && value !== 'all') throw new BadRequestException('BOM明细二级视图无效');
    return String(value);
  }
  private async candidateValues(query: TableFilterCandidateQuery) {
    const fields=viewFields(this.view(query.context.view));
    if (!fields.some(f=>f.key===query.fieldKey)) throw new BadRequestException('字段不属于当前BOM报表视图');
    if (!readable(query.actor,query.fieldKey)) throw new ForbiddenException('当前权限组不能按该字段筛选');
    const result=await this.listRows({actor:query.actor,context:query.context,search:query.tableSearch,filterGroup:query.filterGroup,
      fieldKeys:[query.fieldKey],page:1,pageSize:1000,action:'read'},query.fieldKey);
    const values=new Map<string,string>();
    for (const row of result.rows) {
      const raw=row.value,label=row.label;
      if (raw==null || raw==='' || !String(label??raw).toLowerCase().includes(query.search.toLowerCase())) continue;
      values.set(String(raw),String(label??raw));
    }
    const options=[...values.entries()].sort((a,b)=>a[1].localeCompare(b[1],'zh-CN')).map(([value,label])=>({value,label}));
    return {options:options.slice(0,query.limit),hasMore:options.length>query.limit};
  }
  private async listRows(query: TablePrintRowQuery, candidateField?: string) {
    const view = this.view(query.context.view), fields = viewFields(view);
    const detailView = this.detailView(query.context, view);
    const invalidFilter = (group: ParsedFilterGroup) => {
      for (const rule of group.rules) {
        const key = String(rule.field ?? '');
        if (!fields.some(field => field.key === key)) throw new BadRequestException(`字段 ${key} 不属于当前BOM报表视图`);
        if (!readable(query.actor, key)) throw new ForbiddenException(`当前权限组不能按该字段筛选：${key}`);
      }
      for (const child of group.groups ?? []) invalidFilter(child);
    };
    const filter = parseFilterGroup(query.filterGroup); invalidFilter(filter);
    const params: unknown[] = [query.actor.tenantId];
    const scope = this.scope(query.actor, params, 'read');
    const canUpdateExpectedDate = view === 'detail'
      && (query.actor.isSystemAdmin || query.actor.permissions.includes('*') || query.actor.moduleAdminCodes?.includes('rd')
        || (query.actor.permissions.includes(`${rdOrderBomReportResource}:*:read`)
          && query.actor.permissions.includes(`${rdOrderBomReportResource}:*:update`)
          && query.actor.permissions.includes(`${rdOrderBomReportResource}:rdExpectedDate:read`)
          && query.actor.permissions.includes(`${rdOrderBomReportResource}:rdExpectedDate:update`)));
    const updateScope = canUpdateExpectedDate ? this.scope(query.actor, params, 'update') : 'FALSE';
    const canUpdatePmcRequiredDate = view === 'detail' && (this.trusted(query.actor)
      || (this.hasAction(query.actor,'read') && this.hasAction(query.actor,'update')
        && query.actor.permissions.includes(`${rdOrderBomReportResource}:pmcRequiredDate:read`)
        && query.actor.permissions.includes(`${rdOrderBomReportResource}:pmcRequiredDate:update`)));
    const updateScopePmc = canUpdatePmcRequiredDate ? this.scope(query.actor, params, 'update') : 'FALSE';
    const exportScope = query.action === 'export' ? this.scope(query.actor, params, 'export') : null;
    const where = [`record.tenant_id=$1`, `record.archived_at IS NULL`, `record.order_status='已审核'`, `(${scope})`, ...(exportScope ? [`(${exportScope})`] : [])];
    if (query.ids && view === 'detail') { params.push(query.ids); where.push(`record.id=ANY($${params.length}::uuid[])`); }
    if (query.search) {
      const searchable = (view === 'detail' ? ['orderNumber', 'itemCode', 'itemName'] : view === 'orders' ? ['orderNumber'] : ['divisionId'])
        .filter(key => readable(query.actor, key));
      if (!searchable.length) where.push('1=0');
      else {
        params.push(`%${query.search}%`);
        where.push(`(${searchable.map(key => key === 'divisionId' && view === 'divisions'
          ? `COALESCE(unit.name,'') ILIKE $${params.length}`
          : `COALESCE(record.${allocationColumns[key as keyof typeof allocationColumns]}::text,'') ILIKE $${params.length}`).join(' OR ')})`);
      }
    }
    // Validate the public filter contract with the shared compiler. This report
    // applies the resulting typed filters after joining the read-only E10 snapshot,
    // so OR groups containing BOM status retain their correct semantics.
    if (filter.rules.length || filter.groups?.length) {
      const bindings = Object.fromEntries(fields.map(field => [field.key, `report_rows.${field.key}`]));
      new SqlFilterCompiler(fields, bindings, key => readable(query.actor, key), column => column).compile(filter, []);
    }
    const allocations = await this.dataSource.transaction(async manager => {
      await manager.query("SELECT set_config('app.tenant_id',$1,true)", [query.actor.tenantId]);
      return manager.query(`SELECT record.id::text id,record.tenant_id "tenantId",record.division_id::text "divisionId",unit.name "divisionName",
        ${e10CloseSql('record','allocation')} "e10CloseStatus",
        record.order_number "orderNumber",record.item_code "itemCode",record.item_name "itemName",
        record.order_date::text "orderDate",record.expected_shipping_date::text "expectedShippingDate",
        tracking.pmc_required_date::text "pmcRequiredDate",tracking.pmc_required_date_version "pmcRequiredDateVersion",
        tracking.rd_expected_date::text "rdExpectedDate",tracking.rd_expected_date_version "rdExpectedDateVersion",
        (tracking.allocation_id IS NOT NULL AND (${updateScope})) AS "canEditExpectedDate",
        (tracking.allocation_id IS NOT NULL AND (${updateScopePmc})) AS "canEditPmcRequiredDate",
        tracking.allocation_date::text "allocationDate",tracking.initial_bom_status "initialBomStatus",
        tracking.current_bom_status "trackedBomStatus",tracking.locked_waiting_days "lockedWaitingDays"
        FROM mps_order_allocations record LEFT JOIN organization_units unit ON unit.id=record.division_id
        LEFT JOIN rd_allocation_bom_state tracking ON tracking.tenant_id=record.tenant_id AND tracking.allocation_id=record.id
        WHERE ${where.join(' AND ')} ORDER BY record.order_date DESC NULLS LAST,record.order_number,record.item_code,record.id LIMIT 20001`, params);
    }) as Allocation[];
    if (allocations.length > 20000) throw new BadRequestException('当前BOM报表记录较多，请先按日期、事业部或订单筛选后查询');
    if (!allocations.length) return { rows: [], total: 0, page: Math.max(1, Number(query.page) || 1), pageSize: Math.min(1000, Math.max(1, Number(query.pageSize) || 100)) };
    // Resolve inbound completion from tenant scoped active allocations and source
    // identity links. Ambiguous/missing source links, missing inbound facts, and
    // insufficient net receipts all fail closed to the in-hand view.
    const inboundCompletion=new Map<string,boolean>();
    const completionFacts=await this.dataSource.transaction(async manager=>{
      await manager.query("SELECT set_config('app.tenant_id',$1,true)",[query.actor.tenantId]);
      // jsonb_to_recordset is estimated at 100 rows even for the 10k+ distinct
      // order/items supplied here. Prevent catastrophic nested-loop joins between
      // that under-estimated target set and the equally sized origin/demand sets.
      await manager.query('SET LOCAL enable_nestloop = off');
      return manager.query(`WITH e10_coverage AS MATERIALIZED (
          SELECT s.source_system,s.source_database FROM erp_sync_sources s
          JOIN erp_projection_consumers consumer ON consumer.tenant_id=s.tenant_id AND consumer.consumer_key='finished-goods-inbound-v1'
            AND consumer.enabled AND consumer.status='IDLE' AND consumer.lease_token IS NULL
          JOIN LATERAL(SELECT b.created_at FROM erp_sync_batches b
            WHERE b.tenant_id=s.tenant_id AND b.source_id=s.id AND b.stream='e10_inbound_bootstrap'
              AND b.status='COMMITTED' AND b.cursor_after->>'complete'='true'
            ORDER BY b.created_at DESC,b.id DESC LIMIT 1) bootstrap ON true
          WHERE s.tenant_id=$1 AND s.source_key='e10-main' AND s.status='ACTIVE'
            AND NOT EXISTS(SELECT 1 FROM erp_change_events event WHERE event.tenant_id=s.tenant_id
              AND event.source_system=s.source_system AND event.source_database=s.source_database AND event.record_type='INBOUND_LINE'
              AND (event.created_at>COALESCE(consumer.last_event_created_at,'epoch'::timestamptz)
                OR (event.created_at=COALESCE(consumer.last_event_created_at,'epoch'::timestamptz)
                  AND event.id>COALESCE(consumer.last_event_id,'00000000-0000-0000-0000-000000000000'::uuid))))
            AND NOT EXISTS(SELECT 1 FROM erp_sync_runs active WHERE active.tenant_id=s.tenant_id AND active.source_id=s.id AND active.status='RUNNING')
            AND EXISTS(SELECT 1 FROM erp_sync_runs verified WHERE verified.tenant_id=s.tenant_id AND verified.source_id=s.id
              AND verified.status='COMPLETED' AND verified.completed_at>=bootstrap.created_at
              AND verified.metrics->'streams'->'inbound_detail'->>'status'='COMPLETED')
        ), targets AS (
          SELECT DISTINCT input.order_number,input.item_code FROM jsonb_to_recordset($2::jsonb) input(order_number text,item_code text)
        ), demand AS (
          SELECT a.order_number,a.item_code,SUM(a.allocated_quantity)::numeric demand
          FROM mps_order_allocations a JOIN targets t USING(order_number,item_code)
          WHERE a.tenant_id=$1 AND a.archived_at IS NULL AND a.order_status='已审核'
          GROUP BY a.order_number,a.item_code
        ), origins AS (
          SELECT t.order_number,t.item_code,r.source_system,r.source_database,r.source_order_id
          FROM targets t JOIN LATERAL (
            SELECT r.source_system,r.source_database,r.source_order_id
            FROM erp_staging_raw_records r
            WHERE r.tenant_id=$1 AND r.record_type='ORDER_LINE' AND r.source_active
              AND r.order_number=t.order_number AND r.item_code=t.item_code
              AND COALESCE(r.is_cancelled,false)=false
              AND ((r.source_system='E10' AND r.status_code='Y') OR (r.source_system='T+' AND r.status_code='189'))
              AND NULLIF(r.source_order_id,'') IS NOT NULL
          ) r ON true
          GROUP BY t.order_number,t.item_code,r.source_system,r.source_database,r.source_order_id
        ), origin_counts AS (
          SELECT order_number,item_code,COUNT(*) origin_count,MIN(source_system) source_system,MIN(source_database) source_database,MIN(source_order_id) source_order_id
          FROM origins GROUP BY order_number,item_code
        ), receipts AS (
          SELECT o.order_number,o.item_code,SUM(COALESCE(i.quantity,0))::numeric received
          FROM origin_counts o JOIN LATERAL (
            SELECT f.received_quantity quantity
            FROM erp_staging_raw_records i
            JOIN finished_goods_inbound f ON f.source_system=i.source_system AND f.source_database=i.source_database AND f.source_key=i.source_id
              AND f.inventory_code=i.item_code AND f.received_quantity=i.quantity
            WHERE i.tenant_id=$1 AND i.source_system=o.source_system AND i.source_database=o.source_database
              AND i.record_type='INBOUND_LINE' AND i.source_active AND i.order_link_stable
              AND i.source_order_id=o.source_order_id AND i.item_code=o.item_code
              AND COALESCE(i.is_cancelled,false)=false
              AND ((i.source_system='T+' AND i.status_code='189') OR
                (i.source_system='E10' AND f.tenant_id=i.tenant_id AND f.staging_record_id=i.id
                  AND i.status_code='Y' AND i.source_table='MO_RECEIPT_D'
                  AND EXISTS(SELECT 1 FROM e10_coverage coverage WHERE coverage.source_system=i.source_system AND coverage.source_database=i.source_database)
                  AND i.raw_payload->>'coverage_start'='2026-01-01'
                  AND i.raw_payload->>'source_order_date'>='2026-01-01'))
          ) i ON true
          GROUP BY o.order_number,o.item_code
        )
        SELECT d.order_number,d.item_code,(o.origin_count=1 AND d.demand>0 AND COALESCE(r.received,0)>=d.demand) AS completed
        FROM demand d LEFT JOIN origin_counts o USING(order_number,item_code) LEFT JOIN receipts r USING(order_number,item_code)`,
        [query.actor.tenantId,JSON.stringify(allocations.map(row=>({order_number:row.orderNumber,item_code:row.itemCode})))]);
    });
    for(const fact of completionFacts)inboundCompletion.set(JSON.stringify([fact.order_number,fact.item_code]),fact.completed===true);
    const unified = this.unified ? await this.unified.read(query.actor.tenantId,[...new Set(allocations.map(row=>row.itemCode))]) : {enabled:false as const};
    const index = unified.enabled ? {heads:[] as LocalBomHead[],warning:unified.warning} : await (async()=> {
    // ITEM existence is checked against E10 for current allocation item codes;
    // absence from the local BOM index can therefore safely mean NO_BOM only
    // when E10 confirmed that the ITEM exists.
    const snapshot: E10BomBundle = await this.e10.read(allocations.map(row => row.itemCode));
    const allocationCodes = new Set(allocations.map(row => row.itemCode));
    const itemIds = [...new Set(snapshot.items.filter(item => allocationCodes.has(item.item_code)).map(item => item.item_id))];
    const legacyIndex = await this.dataSource.transaction('REPEATABLE READ', async manager => {
      await manager.query("SELECT set_config('app.tenant_id',$1,true)", [query.actor.tenantId]);
      const [state] = await manager.query(`SELECT active_generation::text "activeGeneration",last_success_at "lastSuccessAt",last_status "lastStatus",last_error_code "lastErrorCode" FROM rd_bom_sync_state WHERE tenant_id=$1`, [query.actor.tenantId]);
      if (!state?.activeGeneration || !state.lastSuccessAt) throw new ServiceUnavailableException('E10 BOM主档首次同步尚未完成，当前报表暂不可计算；请检查同步任务状态');
      const heads: LocalBomHead[] = itemIds.length ? await manager.query(`SELECT source_bom_id::text bom_id,item_id::text,item_code,version_times,approve_status,approve_date::text approved_at,create_date::text created_at,modified_date::text modified_at,last_modified_date::text "last_modified_at" FROM rd_bom_master_heads WHERE tenant_id=$1 AND generation_id=$2::uuid AND item_id=ANY($3::uuid[]) AND approve_status='Y'`, [query.actor.tenantId,state.activeGeneration,itemIds]) : [];
      const staleMs = Date.now() - new Date(state.lastSuccessAt).getTime();
      const stale = !Number.isFinite(staleMs) || staleMs > 36 * 60 * 60 * 1000;
      const warning = state.lastStatus !== 'SUCCESS' || stale
        ? `E10 BOM索引最近一次成功时间为${new Date(state.lastSuccessAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}；当前使用最近一次成功快照${state.lastErrorCode ? `（最近同步错误码：${state.lastErrorCode}）` : ''}。`
        : null;
      return { heads, warning };
    });
    return {...legacyIndex,snapshot};
    })();
    const today = shanghaiToday();
    const matchBom = unified.enabled ? unified.match : createBomMatcher((index as {snapshot:E10BomBundle}).snapshot,index.heads);
    const details: ReportRow[] = allocations.map(row => {
      const matched = matchBom(row.itemCode);
      const waits = waitingDays(row.orderDate, matched.approvalDate, today, matched.status);
      if ('bomVerified' in matched && !matched.bomVerified && matched.status==='NO_BOM') waits.current=null;
      const orderDay = row.orderDate?.slice(0,10) ?? null;
      const inboundCompleted=inboundCompletion.get(JSON.stringify([row.orderNumber,row.itemCode]))===true;
      return { id: row.id, divisionId: row.divisionId, divisionName: row.divisionName ?? '待匹配', orderNumber: row.orderNumber, canEditExpectedDate:row.canEditExpectedDate, canEditPmcRequiredDate:row.canEditPmcRequiredDate,
        e10CloseStatus: row.e10CloseStatus, itemCode: row.itemCode, itemName: row.itemName, allocationDate:row.allocationDate??null,initialBomStatus:row.initialBomStatus??null,orderDate: textDateTime(orderDay), pmcRequiredDate:row.pmcRequiredDate??null, pmcRequiredDateVersion:Number(row.pmcRequiredDateVersion??1), rdExpectedDate: row.rdExpectedDate ?? null, rdExpectedDateVersion:Number(row.rdExpectedDateVersion??1), customerDueDate: textDateTime(row.expectedShippingDate?.slice(0,10) ?? null),
        inboundCompleted,
        ...(unified.enabled ? { ...matched, sourceSyncStatus:unified.syncText } : {}),
        bomStatus: row.trackedBomStatus ?? (unified.enabled ? (matched.status==='HAS_BOM'?'Y':'N') : matched.status), bomApprovalDate: matched.approvalDate, bomWaitingDays: allocationBomWaiting({current_bom_status:row.trackedBomStatus??null,allocation_date:row.allocationDate??null,locked_waiting_days:row.lockedWaitingDays??null},today),
        currentWaitingDays: waits.current };
    });
    const rows = view === 'detail' ? details : view === 'orders' ? this.aggregateOrders(details) : this.aggregateDivisions(details);
    const requestedIds = query.ids ? new Set(query.ids) : null;
    const authorizedRows = rows.filter(row => {
      // Preset scope is separate from the user FilterGroup; OR/clear cannot remove it.
      if (view==='detail'&&detailView === 'completed' && row.inboundCompleted!==true) return false;
      if (view==='detail'&&detailView === 'in-hand' && row.inboundCompleted===true) return false;
      if (requestedIds && !requestedIds.has(row.id)) return false;
      const searchKeys = view === 'detail' ? ['orderNumber','itemCode','itemName'] : view === 'orders' ? ['orderNumber'] : ['divisionName'];
      if (query.search && !searchKeys.some(key => readable(query.actor, key === 'divisionName' ? 'divisionId' : key) && String(row[key] ?? '').toLowerCase().includes(query.search.toLowerCase()))) return false;
      return testGroup(row, filter);
    });
    const sortKey = String(query.sortField ?? '');
    if (sortKey) {
      if (!fields.some(field => field.key === sortKey)) throw new BadRequestException('排序字段无效');
      if (!readable(query.actor, sortKey)) throw new ForbiddenException('当前权限组不能按该字段排序');
    }
    const [sortField, sortOrder] = sortKey ? [sortKey, String(query.sortOrder).toLowerCase() === 'desc' ? -1 : 1] : ['orderNumber', 1];
    authorizedRows.sort((a,b) => {
      const av = a[sortField], bv = b[sortField]; if (av == null) return bv == null ? 0 : 1; if (bv == null) return -1;
      const cmp = String(av).localeCompare(String(bv), 'zh-CN', { numeric: true }); return cmp * sortOrder;
    });
    const total = authorizedRows.length, page = Math.max(1, Number(query.page) || 1), pageSize = Math.min(1000, Math.max(1, Number(query.pageSize) || 100));
    if (candidateField) return {rows:authorizedRows.map(row=>({id:row.id,value:row[candidateField],label:candidateField==='divisionId'?row.divisionName:row[candidateField]})),total,page,pageSize};
    const selected = new Set(query.fieldKeys.filter(key => fields.some(field => field.key === key) && readable(query.actor,key)));
    const pageRows = authorizedRows.slice((page-1)*pageSize, page*pageSize).map(row => Object.fromEntries([
      ['id',row.id], ...(view === 'detail' ? [...(readable(query.actor,'rdExpectedDate')?[['version',Number(row.rdExpectedDateVersion??1)],['rdExpectedDateVersion',Number(row.rdExpectedDateVersion??1)]]:[]),...(readable(query.actor,'pmcRequiredDate')?[['pmcRequiredDateVersion',Number(row.pmcRequiredDateVersion??1)]]:[]),['canEditExpectedDate',Boolean(row.canEditExpectedDate)],['canEditPmcRequiredDate',Boolean(row.canEditPmcRequiredDate)]] : []),
      ...Object.entries(row).filter(([key]) => selected.has(key)).map(([key,value]) => [key,key === 'divisionId' ? row.divisionName : value])
    ]));
    return { rows: pageRows, total, page, pageSize, syncWarning: readable(query.actor,'sourceSyncStatus') ? index.warning : null };
  }
  private aggregateOrders(details: ReportRow[]): ReportRow[] {
    const groups = new Map<string, ReportRow[]>();
    for (const row of details) { const key = JSON.stringify([row.divisionId, row.orderNumber]); const items = groups.get(key) ?? []; items.push(row); groups.set(key, items); }
    return [...groups.entries()].map(([key, entries]) => {
      const unique = new Map<string, ReportRow>();
      for (const row of entries) unique.set(String(row.itemCode), row);
      const items = [...unique.values()], existing = items.filter(row => (row.bomStatus === 'Y' || row.bomStatus === 'HAS_BOM')).length;
      const noBom = items.filter(row => (row.bomStatus === 'N' || row.bomStatus === 'NO_BOM')).length;
      const initiallyExisting = items.filter(row => row.initialBomStatus === 'Y').length;
      const initiallyNoBom = items.filter(row => row.initialBomStatus === 'N').length;
      const unmatched = items.filter(row => (row.bomStatus == null || (row.bomStatus==='N' && row.bomVerified===false))).length;
      const states = items.map(row => ({ bomStatus: row.bomStatus ?? null }));
      const orderDates = [...new Set(entries.map(row => row.orderDate).filter((value): value is string => typeof value === 'string'))];
      return { id: stableId(`${entries[0].tenantId}\u001f${key}`), divisionId: entries[0].divisionId, divisionName: entries[0].divisionName, orderNumber: entries[0].orderNumber,
        e10CloseStatus:summarizeClose(entries.map(row=>row.e10CloseStatus)),
        sourceSyncStatus:entries[0].sourceSyncStatus, orderDate: orderDates.length === 1 ? orderDates[0] : null, itemCount: items.length, existingBomItemCount: existing, missingBomItemCount: noBom, unmatchedBomItemCount: unmatched,
        completionRate: existing + noBom ? Number((existing / (existing + noBom) * 100).toFixed(2)) : null,
        initialBomCompletionRate: initiallyExisting + initiallyNoBom ? Number((initiallyExisting / (initiallyExisting + initiallyNoBom) * 100).toFixed(2)) : null,
        orderBomStatus: orderBomStatus(states) };
    });
  }
  private aggregateDivisions(details: ReportRow[]): ReportRow[] {
    const grouped = new Map<string, ReportRow[]>();
    for (const row of details) { const key = row.divisionId ?? '__UNMATCHED__'; const list = grouped.get(key) ?? []; list.push(row); grouped.set(key,list); }
    return [...grouped.entries()].map(([key, entries]) => {
      const unique = new Map<string, ReportRow>();
      for (const row of entries) unique.set(JSON.stringify([row.orderNumber,row.itemCode]),row);
      const rows = [...unique.values()], existing = rows.filter(row => (row.bomStatus === 'Y' || row.bomStatus === 'HAS_BOM')).length;
      const waits = rows.filter(row => (row.bomStatus === 'Y' || row.bomStatus === 'HAS_BOM') && row.bomWaitingDays != null).map(row => Number(row.bomWaitingDays));
      const orderKeys = new Set(rows.map(row => row.orderNumber));
      return { id: stableId(`${entries[0].tenantId}\u001f${key}`), divisionId: key === '__UNMATCHED__' ? null : entries[0].divisionId, divisionName: entries[0].divisionName,
        sourceSyncStatus:entries[0].sourceSyncStatus, orderCount: orderKeys.size, itemCount: rows.length, existingBomItemCount: existing,
        missingBomItemCount: rows.filter(row => (row.bomStatus === 'N' || row.bomStatus === 'NO_BOM')).length,
        unmatchedBomItemCount: rows.filter(row => (row.bomStatus == null || (row.bomStatus==='N' && row.bomVerified===false))).length,
        completionRate: existing + rows.filter(row => (row.bomStatus === 'N' || row.bomStatus === 'NO_BOM')).length ? Number((existing / (existing + rows.filter(row => (row.bomStatus === 'N' || row.bomStatus === 'NO_BOM')).length) * 100).toFixed(2)) : null,
        averageBomWaitingDays: waits.length ? Number((waits.reduce((sum,value) => sum+value,0)/waits.length).toFixed(2)) : null };
    });
  }
}

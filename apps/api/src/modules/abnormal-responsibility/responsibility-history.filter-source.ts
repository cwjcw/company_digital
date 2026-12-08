import { BadRequestException, ForbiddenException, Injectable, type OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { tablePermissionFieldsFor } from '@kdos/contracts';
import { TableFilterRegistry, registeredOrderBy, type TablePrintRowQuery } from '../../common/filtering/table-filter.registry';
import { SqlFilterCompiler } from '../../common/filtering/sql-filter.compiler';
import { HISTORY, HISTORY_DETAILS, historyAssert, historyColumns, historyField, historyScope } from './responsibility-history.policy';
import { historyInput, responsibilityMatchSql } from './responsibility-history.query';

export function historyDetailContext(context:Record<string,unknown>,params:unknown[]){
  if(Object.keys(context).some(key=>!['subjectType','subjectId','categoryCode','excludedDocumentId'].includes(key)))throw new BadRequestException('历史责任明细上下文无效');
  // A total-history drill has no category restriction; a supplied category must be a stable code.
  const input=historyInput({categoryCode:context.categoryCode??'EXTRA_LOGISTICS',excludedDocumentId:context.excludedDocumentId,subjects:[{type:context.subjectType,id:context.subjectId}]});
  params.push(input.subjects[0].type,input.subjects[0].id,input.excludedDocumentId);const type=params.length-2,id=params.length-1,excluded=params.length;
  let clause=`record.id IS DISTINCT FROM $${excluded}::uuid AND NOT EXISTS (SELECT 1 FROM abnormal_responsibility_sources alias WHERE alias.tenant_id=record.tenant_id AND alias.document_id=record.id AND alias.source_document_id=$${excluded}::text)
    AND EXISTS(SELECT 1 FROM abnormal_responsibility_facts f CROSS JOIN (SELECT $${type}::text type,$${id}::uuid id) s WHERE f.tenant_id=record.tenant_id AND f.document_id=record.id AND f.responsibility_revision=record.current_revision AND (${responsibilityMatchSql()}))`;
  if(context.categoryCode!=null){params.push(input.categoryCode);clause+=` AND record.category_code=$${params.length}`;}
  return clause;
}
@Injectable()
export class ResponsibilityHistoryFilterSource implements OnModuleInit {
  constructor(private readonly registry:TableFilterRegistry,private readonly db:DataSource){}
  onModuleInit(){
    this.registry.register({code:HISTORY_DETAILS,table:'abnormal_responsibility_documents',columns:{...historyColumns,version:'version',createdBy:'created_by',createdAt:'created_at',updatedBy:'updated_by',updatedAt:'updated_at'},fields:tablePermissionFieldsFor(HISTORY_DETAILS),
      authorize:actor=>{historyAssert(actor,HISTORY);historyAssert(actor,HISTORY_DETAILS);},
      canReadResource:actor=>{try{historyAssert(actor,HISTORY);historyAssert(actor,HISTORY_DETAILS);return true;}catch{return false;}},
      fieldReadPermission:(actor,key)=>historyField(actor,HISTORY_DETAILS,key),
      buildScope:(actor,params,action)=>`(${historyScope(actor,HISTORY,params)}) AND (${historyScope(actor,HISTORY_DETAILS,params)}) AND (${historyScope(actor,HISTORY_DETAILS,params,action)})`,
      buildContext:historyDetailContext,
      defaultSort:{field:'confirmed_at',order:'desc',stableColumns:['id']},exportFilename:()=> 'responsibility_history.xlsx',exportExactNumbers:true,
      exportDisplayValue:(field,value)=>field.key==='subcategory_names'?Array.isArray(value)?value.join('、'):'':undefined,
      listRows:query=>this.page(query),printRows:query=>this.page(query),
      runQuery:(sql,params)=>this.db.transaction('REPEATABLE READ',async m=>{await m.query("SELECT set_config('app.tenant_id',$1,true)",[params[0]]);await m.query("SET LOCAL statement_timeout='8s'");return m.query(sql,params);})
    });
  }
  /** Count and rows share one MVCC snapshot; filter/search/export use the platform compiler. */
  private async page(query:TablePrintRowQuery){
    const {actor}=query,action=query.action??'read';
    if(!['read','export'].includes(action))throw new BadRequestException('历史明细操作无效');
    historyAssert(actor,HISTORY);historyAssert(actor,HISTORY_DETAILS);historyAssert(actor,HISTORY_DETAILS,action);
    const source=this.registry.get(HISTORY_DETAILS),params:unknown[]=[actor.tenantId];
    const clauses=[`record.tenant_id=$1`,await source.buildScope(actor,params,action),historyDetailContext(query.context,params)];
    const expressions=Object.fromEntries(Object.entries(source.columns).map(([key,column])=>[key,`record.${column}`]));
    const readable=(key:string)=>historyField(actor,HISTORY_DETAILS,key);
    const compiler=new SqlFilterCompiler(source.fields,expressions,readable,column=>column);
    clauses.push(compiler.compile(query.filterGroup,params));
    if(query.search){
      if(query.search.length>500)throw new BadRequestException('搜索条件过长');
      const searches=source.fields.filter(f=>['text','number'].includes(f.type)&&!f.multiple&&readable(f.key)).map(f=>expressions[f.key]).filter(Boolean);
      params.push(`%${query.search.replace(/[\\%_]/g,'\\$&')}%`);clauses.push(searches.length?`(${searches.map(exp=>`${exp}::text ILIKE $${params.length}`).join(' OR ')})`:'false');
    }
    if(query.ids){
      if(!query.ids.length||query.ids.length>80000||query.ids.some(id=>!/^[0-9a-f-]{36}$/i.test(id)))throw new BadRequestException('所选历史记录无效');
      params.push(query.ids);clauses.push(`record.id=ANY($${params.length}::uuid[])`);
    }
    const selected=query.fieldKeys.filter(key=>source.fields.some(f=>f.key===key)&&readable(key));
    if(!selected.length)throw new ForbiddenException('无历史明细字段读取权限');
    const sort=query.sortField?String(query.sortField):undefined;
    if(sort&&(!source.fields.some(f=>f.key===sort)||!readable(sort)))throw new ForbiddenException('无排序字段读取权限');
    const order=registeredOrderBy(source,sort?expressions[sort]:undefined,query.sortOrder,readable)??'record.id ASC';
    if(!Number.isInteger(query.page)||query.page<1||!Number.isInteger(query.pageSize)||query.pageSize<1||query.pageSize>80000)throw new BadRequestException('分页参数无效');
    return this.db.transaction('REPEATABLE READ',async m=>{
      await m.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);await m.query("SET LOCAL statement_timeout='8s'");
      const where=clauses.join(' AND '),[{total}]=await m.query(`SELECT COUNT(*)::integer total FROM ${source.table} record WHERE ${where}`,params);
      const pageParams=[...params,query.pageSize,(query.page-1)*query.pageSize];
      const rows=await m.query(`SELECT record.id,record.version,${selected.map(key=>`${expressions[key]} AS "${key}"`).join(',')} FROM ${source.table} record WHERE ${where} ORDER BY ${order} LIMIT $${pageParams.length-1} OFFSET $${pageParams.length}`,pageParams);
      return {rows,total:Number(total)};
    });
  }
}

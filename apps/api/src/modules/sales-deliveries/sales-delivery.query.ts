import { BadRequestException, Injectable, type OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { auditPermissionFields, salesDeliveryFields, salesDeliveryResource, salesDeliverySourceOptions } from '@kdos/contracts';
import { TableFilterRegistry, type TableFilterActor } from '../../common/filtering/table-filter.registry';
import { salesDeliveryAssert, salesDeliveryCan, salesDeliveryColumns, salesDeliveryField, salesDeliveryScope } from './sales-delivery.policy';

@Injectable()
export class SalesDeliveryQuery implements OnModuleInit {
  constructor(private readonly db:DataSource,private readonly registry:TableFilterRegistry) {}
  onModuleInit(){
    this.registry.register({code:salesDeliveryResource,table:'sales_delivery_read_model',columns:salesDeliveryColumns,
      fields:[...salesDeliveryFields,...auditPermissionFields],defaultSort:{field:'documentOn',order:'desc',stableColumns:['document_no','source_key','source_line_id','id']},
      exportFilename:()=> 'sales_delivery_lines.xlsx',exportExactNumbers:true,exportNullAsBlank:true,
      authorize:actor=>salesDeliveryAssert(actor),canReadResource:actor=>salesDeliveryCan(actor),fieldReadPermission:salesDeliveryField,
      buildScope:(actor,params,action)=>salesDeliveryScope(actor,params,action),
      buildContext:context=>{if(Object.keys(context).length)throw new BadRequestException('销货查询上下文无效');return 'true';},
      runQuery:(sql,params)=>this.db.transaction(async manager=>{await manager.query("SELECT set_config('app.tenant_id',$1,true)",[params[0]]);await manager.query("SET LOCAL statement_timeout='8s'");const rows=await manager.query(sql,params);for(const row of rows)for(const key of ['documentOn','shippingOn'])if(row[key] instanceof Date){const value=row[key] as Date;row[key]=`${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`;}return rows;})});
  }
  /** Only operational source availability, never row counts or source data.
   * A successful zero-row scoped query is not proof that ERP data are complete. */
  async availability(actor:TableFilterActor){
    salesDeliveryAssert(actor);
    const rows=await this.db.transaction(async manager=>{await manager.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);
      return manager.query('SELECT source_key,state,last_verified_at,since FROM sales_delivery_source_health WHERE tenant_id=$1',[actor.tenantId]);});
    return {sources:salesDeliverySourceOptions.filter(()=>salesDeliveryField(actor,'sourceAccount')).map(option=>{
      const row=rows.find((entry:{source_key:string})=>entry.source_key===option.value);
      return {source:option.value,label:option.label,state:row?.state??'UNVERIFIED',lastVerifiedAt:salesDeliveryField(actor,'lastVerifiedAt')?row?.last_verified_at??null:undefined,since:row?.since??null};
    }),scopeNote:'表格仅展示获权记录；来源核验状态不代表拥有全部数据权限。'};
  }
}

import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { salesDeliverySourceOptions } from '@kdos/contracts';
import { salesDeliveryCan, salesDeliveryField, salesDeliveryScope } from '../sales-deliveries/sales-delivery.policy';
import { logisticsCan, logisticsField } from './extra-logistics.policy';
import type { ExpenseActor,ExpenseRow } from './abnormal-expense.policy';

import {expenseDay} from '@kdos/contracts';
export const actualDay=(value:unknown)=>expenseDay(value,new Date(Date.now()+8*3600000).toISOString().slice(0,10));
type Context={customer_code:string;order_number:string;item_codes:string[]};
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const labelSql=`record.document_no||'｜'||CASE record.source_key WHEN 'e10-main' THEN '鼎捷E10' WHEN 'tplus-kainan' THEN 'T+凯南智能' WHEN 'tplus-kejia' THEN 'T+科加智能' END||'｜'||COALESCE(record.item_code,'未标注图号')||'｜行'||COALESCE(record.line_number,'未标注')||'｜'||record.document_on::text`;

/** Narrow main-form reference queries, never a general grant to Data Center.
 * Existing explicit sales permissions also restrict the reference scope. */
@Injectable()
export class ExtraLogisticsSalesQuery {
  private allowed(actor:ExpenseActor){
    if(!actor.userId||!actor.tenantId||!['read','create','update'].some(action=>logisticsCan(actor,action)))throw new ForbiddenException('无销货关联访问权限');
  }
  private maySelect(actor:ExpenseActor){
    this.allowed(actor);
    if(!(logisticsField(actor,'sales_delivery_id')||logisticsCan(actor,'create')&&!logisticsCan(actor)||logisticsField(actor,'sales_delivery_id','update')))throw new ForbiddenException('无销货关联字段权限');
    if(salesDeliveryCan(actor)&&!['documentNo','sourceAccount','itemCode','orderNumber','lineNumber'].every(key=>salesDeliveryField(actor,key)))throw new ForbiddenException('无销货关联显示字段权限');
  }
  private shippingAllowed(actor:ExpenseActor){return !salesDeliveryCan(actor)||salesDeliveryField(actor,'shippingOn');}
  private context(raw:ExpenseRow):Context {
    let items=raw.item_codes??raw.itemCodes;try{if(typeof items==='string')items=JSON.parse(items);}catch{throw new BadRequestException('请先选择实际产品图号');}
    const customer=raw.customer_code??raw.customerCode,order=raw.order_number??raw.orderNumber;
    if(typeof customer!=='string'||!customer||customer.length>128||typeof order!=='string'||!order||order.length>128||!Array.isArray(items)||!items.length||items.length>200||items.some(item=>typeof item!=='string'||!item||item.length>128))throw new BadRequestException('请先选择客户、真实订单及产品图号');
    return {customer_code:customer,order_number:order,item_codes:items};
  }
  private clauses(context:Context,actor:ExpenseActor,params:unknown[]){
    params.push(context.customer_code,context.order_number,context.item_codes);
    const clauses=[`record.tenant_id=$1`,`record.customer_code=$2`,`record.order_customer_code=$2`,`record.order_number=$3`,`record.item_code=ANY($4::text[])`,
      `record.source_present AND record.source_status='VALID' AND record.business_kind='SALE' AND record.quantity>0 AND record.order_link_verified`,
      `record.sync_state='READY' AND record.document_on::text>=health.since`];
    if(salesDeliveryCan(actor))clauses.push(salesDeliveryScope(actor,params));
    return clauses;
  }
  private from(){return 'sales_delivery_read_model record JOIN sales_delivery_source_health health ON health.tenant_id=record.tenant_id AND health.source_key=record.source_key';}
  private async gateIn(m:EntityManager,actor:ExpenseActor,source:string){
    const [result]=await m.query('SELECT pg_try_advisory_xact_lock_shared(hashtextextended($1,0)) acquired',[`sales-delivery-sync:${actor.tenantId}:${source}`]);return result.acquired===true;
  }
  async optionsIn(m:EntityManager,query:ExpenseRow,actor:ExpenseActor){
    this.maySelect(actor);const context=this.context(query),search=query.search??'',page=Number(query.page??1);
    if(typeof search!=='string'||search.length>500||!Number.isInteger(page)||page<1||page>10000)throw new BadRequestException('销货候选查询无效');
    const params:unknown[]=[actor.tenantId],clauses=this.clauses(context,actor,params),available:string[]=[];
    for(const source of salesDeliverySourceOptions)if(await this.gateIn(m,actor,source.value))available.push(source.value);
    params.push(available);clauses.push(`record.source_key=ANY($${params.length}::text[])`);
    if(search){params.push('%'+search.replace(/[\\%_]/g,'\\$&')+'%');clauses.push(`(${labelSql}) ILIKE $${params.length}`);}
    params.push((page-1)*50);
    const rows:ExpenseRow[]=await m.query(`SELECT record.id,${labelSql} label,record.shipping_on::text shipping_on FROM ${this.from()} WHERE ${clauses.join(' AND ')} ORDER BY record.document_on DESC,record.document_no,record.source_key,record.source_line_id LIMIT 51 OFFSET $${params.length}`,params);
    const health:ExpenseRow[]=await m.query('SELECT source_key,state FROM sales_delivery_source_health WHERE tenant_id=$1',[actor.tenantId]);
    return {options:rows.slice(0,50).map(row=>({value:row.id,label:row.label,...(this.shippingAllowed(actor)?{shippingOn:actualDay(row.shipping_on)}:{})})),hasMore:rows.length>50,page,
      incompleteSources:salesDeliverySourceOptions.filter(source=>!available.includes(source.value)||health.find(row=>row.source_key===source.value)?.state!=='READY').map(source=>source.label)};
  }
  async currentIn(m:EntityManager,id:string,rawContext:ExpenseRow,actor:ExpenseActor,selecting=true,lockRecord=true){
    this.allowed(actor);if(selecting)this.maySelect(actor);if(!uuid.test(id))throw new BadRequestException('销货关联无效');
    const context=this.context(rawContext),[identity]=await m.query('SELECT source_key FROM sales_delivery_lines WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,id]);
    if(!identity||!await this.gateIn(m,actor,identity.source_key))throw new ConflictException('销货关联不存在、正在更新或不可用，请稍后重选');
    // Saving a reference locks its current physical row. An AI MVCC capture
    // runs in a database READ ONLY transaction and freezes a version/hash;
    // the source publication gate remains held without taking a row lock.
    if(lockRecord)await m.query('SELECT id FROM sales_delivery_lines WHERE tenant_id=$1 AND id=$2::uuid FOR SHARE',[actor.tenantId,id]);
    const params:unknown[]=[actor.tenantId],clauses=this.clauses(context,actor,params);params.push(id);clauses.push(`record.id=$${params.length}::uuid`);
    const [row]=await m.query(`SELECT record.*,record.shipping_on::text shipping_on,record.document_on::text document_on,${labelSql} label FROM ${this.from()} WHERE ${clauses.join(' AND ')}`,params);
    if(!row)throw new ConflictException('销货关联的客户、订单、图号、正式状态或核验范围已失效，请清空或重新选择');
    const shippingOn=this.shippingAllowed(actor)?actualDay(row.shipping_on):null;
    return {id:row.id,label:row.label,sourceKey:row.source_key,documentNo:row.document_no,lineNumber:row.line_number,itemCode:row.item_code,orderNumber:row.order_number,
      documentOn:new Date(row.document_on).toISOString().slice(0,10),shippingOn,shippingPermission:this.shippingAllowed(actor)?'ALLOWED':'DENIED',version:row.version,contentHash:row.content_hash,queriedAt:new Date().toISOString(),
      ...(salesDeliveryCan(actor)?Object.fromEntries([['quantity','quantity'],['nativeQuantity','native_quantity'],['customerName','customer_name']].filter(([field])=>salesDeliveryField(actor,field!)).map(([field,column])=>[field,row[column!]])):{})};
  }
  async resolveLabelIn(m:EntityManager,label:string,context:ExpenseRow,actor:ExpenseActor){
    this.maySelect(actor);const parsed=this.context(context),params:unknown[]=[actor.tenantId],clauses=this.clauses(parsed,actor,params);params.push(label);clauses.push(`(${labelSql})=$${params.length}`);
    const rows=await m.query(`SELECT record.id FROM ${this.from()} WHERE ${clauses.join(' AND ')} LIMIT 2`,params);
    if(rows.length!==1)throw new BadRequestException('销货业务标签不存在、不在授权范围或不唯一，请在页面重新选择');return (await this.currentIn(m,rows[0].id,context,actor)).id;
  }
}

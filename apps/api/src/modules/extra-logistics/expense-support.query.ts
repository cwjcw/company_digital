import {expenseDay,virtualExpense} from '@kdos/contracts';
import type {EntityManager} from 'typeorm';
import {hasMasterPlanFieldPermission,hasMasterPlanPermission,type MasterPlanActor} from '../master-plan-system/master-plan.types';
import {expenseProductionEvidence} from '../master-plan-system/expense-production.query';
import type {ExpenseActor as Actor,ExpenseRow as Row} from './abnormal-expense.policy';
import {logisticsCan,logisticsField} from './extra-logistics.policy';

type Line={item:number;source:string;key:string;value:string};
export function planningActor(actor:Actor):MasterPlanActor{
  return {tenantId:actor.tenantId,userId:actor.userId,permissions:actor.permissions,username:actor.username??'',source:'system',
    requestId:actor.requestId??'',tableDataScopes:actor.tableDataScopes??[]};
}
// Keep the authorized projection independent from the form payload. Model input contains
// item ordinals, never raw order identifiers. No fuzzy joins or guessed end-of-day times.
export async function supportIn(m:EntityManager,actor:Actor,app:Row){
  const lines:Line[]=[],notes:string[]=[];
  const items:string[]=app.item_codes??[],asOf=expenseDay(app.historyDay??app.initiatedOn);
  if(!logisticsCan(actor)||!['order_number','customer_code','item_codes'].every(k=>logisticsField(actor,k))||
    !asOf||!items.length||items.includes(virtualExpense.items)||!app.order_number||app.order_number===virtualExpense.orders||!app.customer_code)
    return {lines,notes:['无可核实的业务关联']};
  const plan=planningActor(actor),args=[actor.tenantId,app.customer_code,app.order_number,items,asOf];
  const all=(code:string)=>plan.tableDataScopes.some(s=>s.resource===code&&s.scope==='ALL'&&(!s.actions||s.actions.includes('read')));
  const allowed=(code:string,fields:string[])=>all(code)&&(actor.isSystemAdmin||actor.permissions.includes('*')||
    ['*',...fields].every(k=>actor.permissions.includes(code+':'+k+':read')));
  const orders='sales-orders',alloc='mps-order-allocations';
  const dates=(source:string,rows:Row[],keys:Record<string,string>)=>{
    if(rows.length>100){notes.push(source+'匹配过多，需核对原始行');return;}
    for(const [i,code] of items.entries()){
      const group=rows.filter(r=>r.item===code);
      if(!group.length)continue;
      if(new Set(group.map(r=>r.ledger)).size>1){notes.push(source+'第'+(i+1)+'项跨账套，未采用');continue;}
      for(const [key,label] of Object.entries(keys)){
        const values=new Set(group.map(r=>expenseDay(r[key])));
        const [value]=values;
        if(values.size>1)notes.push(source+'第'+(i+1)+'项'+label+'不唯一，需核实');
        else if(value)lines.push({source,item:i+1,key:label,value});
      }
    }
  };
  if(allowed(orders,['orderDate','customerCode','itemNumber','orderNumber','sourceSystem','sourceDatabase','plannedDeliveryDate','reviewDueDate'])){
    const ordersFound=await m.query(`SELECT s.item_number item,json_build_array(s.source_system,s.source_database)::text ledger,
      s.order_date::text ordered,s.planned_delivery_date::text planned,s.review_due_date::text reviewed
      FROM sales_orders s WHERE s.customer_code=$2 AND s.order_number=$3 AND s.item_number=ANY($4::text[])
      AND s.order_date>'1900-01-01' AND s.order_date<=$5::date AND EXISTS
      (SELECT FROM sales_delivery_lines l WHERE l.tenant_id=$1 AND l.source_system=s.source_system AND l.source_database=s.source_database)
      LIMIT 101`,args);
    dates('订单',ordersFound,{ordered:'下单日',planned:'计划交期',reviewed:'评审交期'});
  }
  const itemNames:Record<number,string>={};
  let itemUnit:string|undefined;
  if(all(alloc)&&hasMasterPlanPermission(plan,alloc,'read')&&['orderDate','orderNumber','customerCode','itemCode','expectedShippingDate','unit']
    .every(k=>hasMasterPlanFieldPermission(plan,alloc,k,'read'))){
    const readName=hasMasterPlanFieldPermission(plan,alloc,'itemName','read');
    const rd=allowed('rd-order-bom-report',['orderNumber','itemCode','orderDate','rdExpectedDate']);
    const rows:Row[]=await m.query(`SELECT a.item_code item,a.unit,${readName?'a.item_name item_name,':''}a.expected_shipping_date::text planned
      ${rd?',b.rd_expected_date::text drawing':''} FROM mps_order_allocations a
      ${rd?'LEFT JOIN rd_allocation_bom_state b ON b.tenant_id=a.tenant_id AND b.allocation_id=a.id':''}
      WHERE a.tenant_id=$1 AND a.customer_code=$2 AND a.order_number=$3 AND a.item_code=ANY($4::text[])
      AND a.archived_at IS NULL AND a.order_date>'1900-01-01' AND a.order_date<=$5::date LIMIT 101`,args);
    if(readName&&rows.length<=100)items.forEach((code,index)=>{
      const matches=rows.filter(r=>r.item===code);
      const names=new Set(matches.map(r=>r.item_name?.trim()));
      if(names.size===1&&matches[0]?.item_name?.trim())itemNames[index+1]=matches[0].item_name.trim();
    });
    dates('订单分配',rows,{planned:'预计发货日',drawing:'研发预计日'});
    if(items.length===1&&rows.length&&rows.length<=100&&rows[0]!.unit&&new Set(rows.map(r=>r.unit)).size===1)
      itemUnit=items[0]+' / '+rows[0]!.unit;
  }
  const production=await expenseProductionEvidence(m,plan,{customer_code:app.customer_code,order_number:app.order_number,item_codes:items},asOf);
  if(!lines.length)notes.push('无唯一且可读的订单或分配日期');
  return {lines,notes,itemUnit,production,itemNames};
}

import {expenseDay,virtualExpense} from '@kdos/contracts';
import type {EntityManager} from 'typeorm';
import {hasMasterPlanFieldPermission,hasMasterPlanPermission,type MasterPlanActor} from './master-plan.types';

export const productionEvidenceFields:Record<string,string[]>={
  'sales-orders':['orderDate','customerCode','itemNumber','orderNumber','sourceSystem','sourceDatabase','plannedDeliveryDate','reviewDueDate'],
  'rd-order-bom-report':['orderNumber','itemCode','orderDate','rdExpectedDate'],
  'mps-order-allocations':['orderDate','orderNumber','customerCode','itemCode','itemName','expectedShippingDate','unit'],
  'mps-weekly-plans':['customerCode','orderNumber','itemCode','latestCustomerDueDate','latestReviewDueDate','plannedQuantity'],
  'mps-process-reports':['weeklyPlanId','orderNumber','itemCode','processCode','productionDate','productionQuantity']
};
/** Exact business keys only. Never infer process completion or delivery from a report. */
export async function expenseProductionEvidence(m:EntityManager,actor:MasterPlanActor,
  application:{customer_code:string;order_number:string;item_codes:string[]},asOf?:string){
  const items=application.item_codes.filter(code=>code!==virtualExpense.items);
  if(!items.length||application.order_number===virtualExpense.orders)return {state:'虚拟品号或订单，无生产关联'};
  const allowed=(code:string)=>hasMasterPlanPermission(actor,code,'read')&&
    productionEvidenceFields[code]!.every(key=>hasMasterPlanFieldPermission(actor,code,key,'read'))&&
    actor.tableDataScopes.some(s=>s.resource===code&&s.scope==='ALL'&&(!s.actions||s.actions.includes('read')));
  if(!allowed('mps-weekly-plans'))return {state:'无完整周计划读取范围，无法核实'};
  const plans=await m.query(`SELECT id,item_code,latest_customer_due_date::text AS customer_due,
    latest_review_due_date::text AS review_due,planned_quantity::text AS quantity FROM mps_weekly_plans
    WHERE tenant_id=$1 AND customer_code=$2 AND order_number=$3 AND item_code=ANY($4::text[]) ${asOf?"AND created_at < (($5::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')":''} ORDER BY id LIMIT 51`,
    [actor.tenantId,application.customer_code,application.order_number,items,...(asOf?[asOf]:[])]) as Array<{id:string;item_code:string;customer_due:string|null;review_due:string|null;quantity:string}>;
  if(!plans.length||plans.length>50)return {state:'周计划不存在或超出限定范围，无法核实'};
  const result=plans.map((p,index)=>({plan:index+1,item:items.indexOf(p.item_code)+1,customerDue:expenseDay(p.customer_due),reviewDue:expenseDay(p.review_due),quantity:p.quantity}));
  if(!allowed('mps-process-reports'))return {plans:result,state:'无完整报工读取范围，无法核实'};
  const reports=await m.query(`SELECT weekly_plan_id,process_code,production_date::text AS day,production_quantity::text AS quantity
    FROM mps_process_reports r WHERE EXISTS(SELECT 1 FROM mps_weekly_plans w WHERE w.id=r.weekly_plan_id AND w.tenant_id=r.tenant_id AND w.item_code=r.item_code) AND tenant_id=$1 AND weekly_plan_id=ANY($2::uuid[]) AND order_number=$3
      AND item_code=ANY($4::text[]) AND production_date>'1900-01-01' AND production_date<=COALESCE($5::date,(now() AT TIME ZONE 'Asia/Shanghai')::date) ORDER BY production_date,id LIMIT 201`,
    [actor.tenantId,plans.map(p=>p.id),application.order_number,items,asOf??null]) as Array<{weekly_plan_id:string;process_code:string;day:string;quantity:string}>;
  if(!reports.length||reports.length>200)return {plans:result,state:'报工不存在或超出限定范围，无法核实'};
  return {plans:result,state:'仅引用实际报工，不表示完工或交货',reports:reports.map(r=>({
    plan:plans.findIndex(p=>p.id===r.weekly_plan_id)+1,process:r.process_code,day:r.day,quantity:r.quantity
  }))};
}

import { isTableResourceModuleAdmin, tablePermissionFieldsFor, tableResourceRegistry } from '@kdos/contracts';
import { createHash } from 'node:crypto';
import type { ExpenseActor } from './abnormal-expense.policy';
const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,canonical(item)])):value;
/** Only authorization facts participate; display names and request IDs do not. */
export function aiAuthorizationFingerprint(actor:ExpenseActor){
  return createHash('sha256').update(JSON.stringify({tenantId:actor.tenantId,userId:actor.userId,permissions:[...actor.permissions].sort(),isSystemAdmin:actor.isSystemAdmin===true,moduleAdminCodes:[...(actor.moduleAdminCodes??[])].sort(),tableDataScopes:(actor.tableDataScopes??[]).map(scope=>canonical({...scope,actions:scope.actions?[...scope.actions].sort():undefined,rules:scope.rules?.map(rule=>canonical(rule)).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))})).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))})).digest('hex');
}

const readResources=new Set(['extra-logistics-expenses','incident-severity-levels','abnormal-expense-categories','abnormal-cost-bearing-rules','abnormal-department-responsibility-rules','abnormal-personnel-responsibility-rules','abnormal-judgment-factors','abnormal-occurrence-stages','abnormal-responsibility-history','abnormal-responsibility-history-details','abnormal-responsibility-history-facts','sales-delivery-lines']);
/** A configured human/admin supplies current authority, but the model query
 * actor has only the required read capabilities. No admin flag, write/export,
 * unrelated resource or approval-task access crosses the model boundary. */
export function aiReadActor(actor:ExpenseActor):ExpenseActor{
  const resources=tableResourceRegistry.filter(resource=>readResources.has(resource.code));
  const all=actor.isSystemAdmin===true||actor.permissions.includes('*');
  const administrable=new Set<string>(resources.filter(resource=>all||isTableResourceModuleAdmin(resource.code,actor.moduleAdminCodes??[])).map(resource=>resource.code));
  const permissions=actor.permissions.filter(permission=>{const [resource,,action]=permission.split(':');return readResources.has(resource)&&action==='read';});
  for(const resource of resources)if(administrable.has(resource.code)){
    permissions.push(`${resource.code}:*:read`,...tablePermissionFieldsFor(resource.code).map(field=>`${resource.code}:${field.key}:read`));
  }
  const tableDataScopes=(actor.tableDataScopes??[]).filter(scope=>readResources.has(scope.resource)&&!administrable.has(scope.resource)&&(!scope.actions||scope.actions.includes('read'))).map(scope=>({...scope,actions:['read']}));
  for(const resource of administrable)tableDataScopes.push({resource,scope:'ALL',actions:['read']});
  return {...actor,isSystemAdmin:false,moduleAdminCodes:[],permissions:[...new Set(permissions)],tableDataScopes};
}

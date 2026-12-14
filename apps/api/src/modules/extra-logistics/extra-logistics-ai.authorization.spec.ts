import { aiAuthorizationFingerprint, aiReadActor } from './extra-logistics-ai.authorization';
const actor={tenantId:'SYNTHETIC',userId:'synthetic-user',permissions:['resource:b:read','resource:a:read'],tableDataScopes:[{resource:'first',scope:'ALL',actions:['read','export']},{resource:'second',scope:'CUSTOM',rules:[{fieldKey:'owner',operator:'EQ',value:'synthetic-user'},{fieldKey:'stage',operator:'IN',value:['open','returned']}]}]};
it('does not invent an authorization change when equivalent scope and permission rows are returned in a different order',()=>{
  const reordered={...actor,permissions:[...actor.permissions].reverse(),tableDataScopes:[...actor.tableDataScopes].reverse().map(scope=>({...scope,actions:scope.actions?[...scope.actions].reverse():undefined,rules:scope.rules?[...scope.rules].reverse():undefined}))};
  expect(aiAuthorizationFingerprint(reordered)).toBe(aiAuthorizationFingerprint(actor));
});
it('changes the fingerprint when identity, a permission or an actual data condition changes',()=>{
  const original=aiAuthorizationFingerprint(actor);expect(aiAuthorizationFingerprint({...actor,userId:'another-user'})).not.toBe(original);expect(aiAuthorizationFingerprint({...actor,permissions:actor.permissions.slice(1)})).not.toBe(original);expect(aiAuthorizationFingerprint({...actor,tableDataScopes:[{resource:'first',scope:'OWN'}]})).not.toBe(original);
});

it('projects an explicitly configured admin into only allowed field-scoped read capabilities',()=>{
  const reader=aiReadActor({...actor,isSystemAdmin:true,permissions:['*']});
  expect(reader.userId).toBe(actor.userId);expect(reader.isSystemAdmin).toBe(false);expect(reader.moduleAdminCodes).toEqual([]);
  expect(reader.permissions).toEqual(expect.arrayContaining(['extra-logistics-expenses:*:read','extra-logistics-expenses:description:read','abnormal-responsibility-history:total_responsibility_count:read','abnormal-responsibility-history:category_responsibility_count:read','sales-delivery-lines:shippingOn:read']));
  expect(reader.permissions.every(permission=>permission.endsWith(':read'))).toBe(true);expect(reader.permissions.some(permission=>permission.startsWith('extra-logistics-approval-tasks:'))).toBe(false);expect(reader.tableDataScopes?.every(scope=>scope.scope==='ALL'&&scope.actions?.join(',')==='read')).toBe(true);
});
it('preserves a configured ordinary reader actual field and custom data limits while removing write/export and unrelated grants',()=>{
  const limited={...actor,permissions:['extra-logistics-expenses:*:read','extra-logistics-expenses:description:read','extra-logistics-expenses:description:update','sales-delivery-lines:*:export','users:*:read'],tableDataScopes:[{resource:'extra-logistics-expenses',scope:'CUSTOM',actions:['read','update'],rules:[{fieldKey:'initiator_id',operator:'EQ',value:actor.userId}]},{resource:'users',scope:'ALL',actions:['read']}]};
  const reader=aiReadActor(limited);expect(reader.permissions).toEqual(['extra-logistics-expenses:*:read','extra-logistics-expenses:description:read']);expect(reader.tableDataScopes).toEqual([{...limited.tableDataScopes[0],actions:['read']}]);expect(aiAuthorizationFingerprint(aiReadActor({...limited,permissions:limited.permissions.filter(permission=>permission!=='extra-logistics-expenses:description:read')}))).not.toBe(aiAuthorizationFingerprint(reader));
});

it('grants the new flow only the production fields needed to verify this order',()=>{
  const principal={...actor,isSystemAdmin:true,permissions:['*']};
  expect(aiReadActor(principal).permissions.some(k=>k.startsWith('mps-'))).toBe(false);
  const reader=aiReadActor(principal,true);
  expect(reader.permissions).toContain('mps-weekly-plans:customerCode:read');
  expect(reader.permissions).toContain('mps-process-reports:productionQuantity:read');
  expect(reader.permissions).not.toContain('mps-weekly-plans:remark:read');
  expect(reader.permissions.every(key=>key.endsWith(':read'))).toBe(true);
});

import { describe,expect,it } from 'vitest';
import { abnormalExpenseBasicResources,retiredAbnormalCostResources,presetTableActionAllowed,tableExcelResourceCapabilities,isTableResourceModuleAdmin,migratedAbnormalBasicResourceCodes,tablePermissionFieldsFor,tableResourceRegistry } from './index';
describe('abnormal expense module ownership and retained authority',()=>{
  it('owns exactly the same eight basic resource identities with one canonical field catalog',()=>{
    expect(abnormalExpenseBasicResources).toHaveLength(8);
    for(const basic of abnormalExpenseBasicResources){const entries=tableResourceRegistry.filter(resource=>resource.code===basic.code);expect(entries).toHaveLength(1);expect(entries[0]!.moduleCode).toBe('abnormal-expense');}
    expect(tablePermissionFieldsFor('incident-severity-levels').map(field=>field.key)).toEqual(expect.arrayContaining(['severity_name','include_min','include_max']));
    expect(tablePermissionFieldsFor('abnormal-expense-categories').map(field=>field.key)).toContain('major_category_code');
    expect(tablePermissionFieldsFor('abnormal-cost-bearing-rules').map(field=>field.key)).toContain('responsible_unit_ratio');
  });
  it('preserves workflow module administration only on its four former basic tables',()=>{
    expect(migratedAbnormalBasicResourceCodes).toHaveLength(4);
    for(const basic of abnormalExpenseBasicResources){expect(isTableResourceModuleAdmin(basic.code,['abnormal-expense'])).toBe(true);expect(isTableResourceModuleAdmin(basic.code,['workflow'])).toBe(migratedAbnormalBasicResourceCodes.includes(basic.code));}
    for(const resource of ['extra-logistics-expenses','extra-logistics-approval-tasks','abnormal-responsibility-history','sales-delivery-lines'])expect(isTableResourceModuleAdmin(resource,['workflow'])).toBe(false);
    expect(isTableResourceModuleAdmin('abnormal-responsibility-requests',['abnormal-expense'])).toBe(false);expect(isTableResourceModuleAdmin('unknown',['workflow'])).toBe(false);
  });
  it('keeps legacy read ownership while retiring field writes, preset CRUD and Excel round-trip capabilities',()=>{
    for(const code of retiredAbnormalCostResources){
      expect(tableResourceRegistry.find(resource=>resource.code===code)?.moduleCode).toBe('workflow');
      expect(tablePermissionFieldsFor(code).every(field=>!field.editable)).toBe(true);
      for(const action of ['create','copy','update','delete','batch_update','import'] as const)expect(presetTableActionAllowed(code,'MANAGE_ALL',action)).toBe(false);
      expect(presetTableActionAllowed(code,'MANAGE_ALL','read')).toBe(true);expect(presetTableActionAllowed(code,'MANAGE_ALL','export')).toBe(true);
      expect(tableExcelResourceCapabilities[code]).toMatchObject({status:'NOT_APPLICABLE',normalExport:'SHARED',excelCreate:'NOT_APPLICABLE',excelUpdate:'NOT_APPLICABLE'});
    }
  });

});

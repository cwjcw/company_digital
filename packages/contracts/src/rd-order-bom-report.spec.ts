import { describe, expect, it } from 'vitest';
import { presetTableActionAllowed, rdOrderBomDetailColumns, rdOrderBomDivisionColumns, rdOrderBomOrderColumns, rdOrderBomReportResource, tableFilterResourceCapabilities, tablePermissionFieldsFor, tablePrintResourceCapabilityOf, tableResourceRegistry } from './index';

describe('R&D order BOM report contract', () => {
  it('registers the R&D BOM report with shared filtering, scoped date edit, and export/print support', () => {
    expect(tableResourceRegistry.find(row => row.code === rdOrderBomReportResource)?.moduleCode).toBe('rd');
    expect(tableFilterResourceCapabilities[rdOrderBomReportResource]?.status).toBe('REGISTERED_AND_FILTERABLE');
    expect(tablePrintResourceCapabilityOf(rdOrderBomReportResource).status).toBe('PRINTABLE');
    expect(tablePermissionFieldsFor(rdOrderBomReportResource).filter(field => field.editable).map(field=>field.key)).toEqual(['pmcRequiredDate','rdExpectedDate']);
  });
  it('grants shared export defaults to readable preset groups only for this report', () => {
    expect(presetTableActionAllowed(rdOrderBomReportResource, 'VIEW_ALL', 'export')).toBe(true);
    expect(presetTableActionAllowed(rdOrderBomReportResource, 'ADD_VIEW_ALL', 'export')).toBe(true);
    expect(presetTableActionAllowed(rdOrderBomReportResource, 'ADD_ONLY', 'export')).toBe(false);
    expect(presetTableActionAllowed('mps-process-reports', 'VIEW_ALL', 'export')).toBe(false);
  });
  it('keeps the independent business dates after order date and separate summary contracts', () => {
    expect(rdOrderBomDetailColumns.map(column => column[0])).toEqual(['divisionId','orderNumber','itemCode','itemName','e10CloseStatus','orderDate','pmcRequiredDate','rdExpectedDate','allocationDate','customerDueDate','initialBomStatus','bomStatus','bomSources','bomApprovalDate','bomWaitingDays']);
    const detailKeys=rdOrderBomDetailColumns.map(([key])=>key);
    expect(tablePermissionFieldsFor(rdOrderBomReportResource).filter(field=>detailKeys.includes(field.key as typeof detailKeys[number])).map(field=>field.key)).toEqual(detailKeys);
    expect(rdOrderBomOrderColumns.map(column => column[0])).toHaveLength(12);
    expect(rdOrderBomDivisionColumns.map(column => column[0])).toHaveLength(9);
    expect(tablePermissionFieldsFor('mps-order-allocations').map(field => field.key)).not.toContain('customerDueDate');
    expect(tablePermissionFieldsFor(rdOrderBomReportResource).map(field => field.key)).toContain('customerDueDate');
    expect(tablePermissionFieldsFor(rdOrderBomReportResource).find(field=>field.key==='bomStatus')?.options?.map(option=>option.value)).toEqual(['Y','N']);
    expect(tablePermissionFieldsFor(rdOrderBomReportResource).find(field=>field.key==='completionRate')).toMatchObject({format:'percentage',percentageScale:'percent',excelFormat:'percentage'});
  });
});

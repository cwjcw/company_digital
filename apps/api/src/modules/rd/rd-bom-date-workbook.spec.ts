import { bomTemplateReferenceMatches, parseBomTemplateDate } from './rd-bom-date-workbook';

describe('RD BOM date workbook values', () => {
  it('parses Excel 1900 and 1904 date systems without timezone conversion', () => {
    expect(parseBomTemplateDate(1 as never, false, '研发预计日期')).toBe('1900-01-01');
    expect(parseBomTemplateDate(61 as never, false, '研发预计日期')).toBe('1900-03-01');
    expect(parseBomTemplateDate(0 as never, true, '研发预计日期')).toBe('1904-01-01');
  });

  it('distinguishes blank cells from an explicit clear marker', () => {
    expect(parseBomTemplateDate(null as never, false, '研发预计日期')).toBeUndefined();
    expect(parseBomTemplateDate('   ' as never, false, '研发预计日期')).toBeUndefined();
    expect(parseBomTemplateDate('【清空】' as never, false, '研发预计日期')).toBeNull();
  });

  it('rejects invalid dates and the fictitious Excel 1900 leap day', () => {
    expect(() => parseBomTemplateDate('2026-02-30' as never, false, '研发预计日期')).toThrow('不是有效日期');
    expect(() => parseBomTemplateDate(60 as never, false, '研发预计日期')).toThrow('不是有效日期');
  });

  it('matches date references by calendar day and preserves identifier spelling', () => {
    expect(bomTemplateReferenceMatches('orderDate', '2026-12-15', '2026/12/15' as never, false)).toBe(true);
    expect(bomTemplateReferenceMatches('itemCode', '00123', 123 as never, false)).toBe(false);
    expect(bomTemplateReferenceMatches('itemCode', '00123', '00123' as never, false)).toBe(true);
  });
});

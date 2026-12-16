import Decimal from 'decimal.js';
import type ExcelJS from 'exceljs';
import { rdOrderBomReportFields } from '@kdos/contracts';

const dayMs = 86_400_000;
const excelEpoch = Date.UTC(1899, 11, 31);
const excel1904Epoch = Date.UTC(1904, 0, 1);

export function isBomCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// Excel stores civil time without a timezone. Keep that calendar day when reading a date cell.
function excelCivilTime(value: unknown, date1904: boolean): string | null {
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return null;
    // ExcelJS decodes the 1900 system using its post-leap-bug epoch for all serials.
    const serialDay = Math.floor((value.getTime() - excelEpoch) / dayMs) + 1;
    if (!date1904 && serialDay <= 60) return excelCivilTime(serialDay + (value.getTime() % dayMs + dayMs) % dayMs / dayMs, false);
    const iso = value.toISOString();
    return isBomCalendarDate(iso.slice(0, 10)) ? iso : null;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const serialDay = Math.floor(value);
  if (serialDay < (date1904 ? 0 : 1) || serialDay > (date1904 ? 2957003 : 2958465) || (!date1904 && serialDay === 60)) return null;
  const days = serialDay - (!date1904 && serialDay > 60 ? 1 : 0);
  const time = Math.min(dayMs - 1, Math.round((value - serialDay) * dayMs));
  return new Date((date1904 ? excel1904Epoch : excelEpoch) + days * dayMs + time).toISOString();
}

function calendarText(value: string): string | null {
  const match = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/.exec(value);
  if (!match) return null;
  const date = [match[1], match[3].padStart(2, '0'), match[4].padStart(2, '0')].join('-');
  return isBomCalendarDate(date) ? date : null;
}

function spreadsheetText(value: unknown): string | null {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'object' && 'richText' in value && Array.isArray(value.richText)) {
    return value.richText.map((part: { text: string }) => part.text).join('').trim();
  }
  return null;
}

export function parseBomTemplateDate(value: ExcelJS.CellValue, date1904: boolean, label: string): string | null | undefined {
  const text = spreadsheetText(value);
  if (text === '') return undefined;
  if (text === '【清空】') return null;
  const parsed = text === null ? excelCivilTime(value, date1904)?.slice(0, 10) : calendarText(text);
  if (!parsed) throw new Error(`${label}不是有效日期，请填写 Excel 日期、YYYY-MM-DD、YYYY/M/D 或【清空】`);
  return parsed;
}

function referenceDateTime(value: unknown, date1904: boolean): string | null {
  const text = spreadsheetText(value);
  if (text === null) return excelCivilTime(value, date1904);
  const parts = /^(\d{4}[-/]\d{1,2}[-/]\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d\d:\d\d)?)?$/.exec(text);
  const day = parts && calendarText(parts[1]);
  if (!parts || !day) return null;
  const [, , hour = '0', minute = '00', second = '00', milliseconds = '', offset] = parts;
  if (+hour > 23 || +minute > 59 || +second > 59) return null;
  const civil = `${day}T${hour.padStart(2, '0')}:${minute}:${second}.${milliseconds.padEnd(3, '0')}`;
  if (!offset) return civil + 'Z';
  const instant = Date.parse(civil + offset);
  // A timestamp with an explicit offset is an instant. Compare its Shanghai wall time.
  if (!Number.isFinite(instant)) return null;
  const shanghai = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3,
  }).format(new Date(instant));
  return shanghai.replace(' ', 'T').replace(',', '.') + 'Z';
}

const referenceTypes = new Map(rdOrderBomReportFields.map(field => [field.key, field.type]));

function normalizeReference(key: string, value: unknown, date1904: boolean): string | null {
  const text = spreadsheetText(value);
  if (text === '') return '';
  switch (referenceTypes.get(key)) {
    case 'date':
      return referenceDateTime(value, date1904)?.slice(0, 10) ?? null;
    case 'datetime':
      return referenceDateTime(value, date1904);
    case 'number': {
      const raw = text ?? (typeof value === 'number' ? String(value) : '');
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) return null;
      const decimal = new Decimal(raw);
      return decimal.isFinite() ? decimal.toString() : null;
    }
    default:
      // Equality for identifiers remains textual. A numeric cell can only match its
      // exact safe decimal spelling, so leading zeroes and a rounded code cannot match.
      if (typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) < 1e15) return String(value);
      return text;
  }
}

export function bomTemplateReferenceMatches(key: string, original: unknown, uploaded: ExcelJS.CellValue, date1904: boolean): boolean {
  const expected = normalizeReference(key, original, false);
  const actual = normalizeReference(key, uploaded, date1904);
  return expected !== null && actual === expected;
}

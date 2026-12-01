import Decimal from 'decimal.js';

// PostgreSQL monetary values have up to 18 digits. Keep intermediate products
// and remainder comparisons exact, independently of the process-wide context.
const Exact = Decimal.clone({ precision: 50, rounding: Decimal.ROUND_HALF_UP });

export type SplitPart = { id: string; ratio: string };

/** Allocate a non-negative, two-decimal total by percentages totalling 100. */
export function allocateCents(total: string, parts: SplitPart[]): Record<string, string> {
  const amount = new Exact(total);
  if (!amount.isFinite() || amount.isNegative() || amount.decimalPlaces() > 2) throw new Error('金额无效');
  if (!parts.length || new Set(parts.map(part => part.id)).size !== parts.length || parts.some(part => !part.id)) throw new Error('分摊行标识无效');
  const rows = parts.map(part => {
    const ratio = new Exact(part.ratio);
    if (!ratio.isFinite() || ratio.isNegative() || ratio.gt(100) || ratio.decimalPlaces() > 1) throw new Error('分摊比例无效');
    const exactCents = amount.mul(100).mul(ratio).div(100);
    const cents = exactCents.floor();
    return { id: part.id, ratio, cents, remainder: exactCents.minus(cents) };
  });
  if (!rows.reduce((sum, row) => sum.plus(row.ratio), new Exact(0)).eq(100)) throw new Error('分摊比例合计应为100%');
  const leftover = amount.mul(100).minus(rows.reduce((sum, row) => sum.plus(row.cents), new Exact(0))).toNumber();
  rows.sort((a, b) => b.remainder.comparedTo(a.remainder) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (let i = 0; i < leftover; i++) rows[i]!.cents = rows[i]!.cents.plus(1);
  return Object.fromEntries(rows.map(row => [row.id, row.cents.div(100).toFixed(2)]));
}

/** NULL means unknown; a real zero remains a computable zero. */
export function judgmentAmounts(confirmedAmount: string | null, lossRatio: string | null, companyRatio: string | null) {
  if (confirmedAmount == null || lossRatio == null) return { loss: null, company: null, personnel: null };
  const amount = new Exact(confirmedAmount), loss = new Exact(lossRatio);
  if (!amount.isFinite() || amount.isNegative() || amount.decimalPlaces() > 2 || !loss.isFinite() || loss.isNegative() || loss.gt(100) || !loss.isInteger()) throw new Error('损失金额或比例无效');
  const lossAmount = amount.mul(loss).div(100).toDecimalPlaces(2).toFixed(2);
  if (companyRatio == null) return { loss: lossAmount, company: null, personnel: null };
  const company = new Exact(companyRatio);
  if (!company.isFinite() || company.isNegative() || company.gt(100) || company.decimalPlaces() > 1) throw new Error('公司承担比例无效');
  const split = allocateCents(lossAmount, [{ id: 'company', ratio: company.toFixed(1) }, { id: 'personnel', ratio: new Exact(100).minus(company).toFixed(1) }]);
  return { loss: lossAmount, company: split.company!, personnel: split.personnel! };
}

/** Drafts may be incomplete. Balanced groups use the same cent allocation as completion. */
export function allocationAmounts(total: string | null, parts: Array<{id:string;ratio:string|null}>): Record<string,string|null> {
  if(total==null)return Object.fromEntries(parts.map(part=>[part.id,null]));
  if(parts.length&&parts.every(part=>part.ratio!=null)&&parts.reduce((sum,part)=>sum.plus(part.ratio!),new Exact(0)).eq(100))return allocateCents(total,parts as SplitPart[]);
  return Object.fromEntries(parts.map(part=>[part.id,part.ratio==null?null:new Exact(total).mul(part.ratio).div(100).toFixed(2)]));
}

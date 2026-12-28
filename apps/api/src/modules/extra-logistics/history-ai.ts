import {createHash} from 'node:crypto';
import {BadRequestException} from '@nestjs/common';
import type {ExpenseRow as Row} from './abnormal-expense.policy';

const digest=(text:string)=>createHash('sha256').update(text).digest('hex');
// Commit only the digest of this reviewed run. Never accept arbitrary client verdicts.
const manifest='32ab1e3ff2db73f044fe7b664343f430fecc2751ee9f683aad5ee9f12e0cfc26';
export const extraDigest='200ca6179581bfb9bd8a6f9231db2da1efe168a529f54645e741458b2eace52d';
export function receiptFor(body:Row,doc:Row){
  const {hashes,receipt}=body;
  if(!Array.isArray(hashes)||hashes.length!==54||hashes.some(s=>typeof s!=='string'||!/^[a-f0-9]{64}$/.test(s))||
    digest(hashes.join(''))!==manifest||typeof receipt!=='string'||!hashes.includes(digest(receipt)))
    throw new BadRequestException('仅可导入已校验的历史测试记录');
  return validateFlow(JSON.parse(receipt),doc);
}
export function validateFlow(v:Row,doc:Row):Row{
  const {fact,x}=doc.input;
  const {department,review,personal,verify,decision}=v;
  const rounds:Row[]=[department,review,...(personal||verify?[personal,verify]:[]),...(decision?[decision]:[])];
  if(v.x!==x||v.no!==doc.no||v.fact!==fact||rounds.some(r=>!r||r.model!=='deepseek-flash'||r.x!==x||!r.basis||!r.need||
    !Number.isFinite(Date.parse(r.at))||!r.quote||!fact.includes(r.quote)||r.expense&&!fact.includes(r.expense))||
    new Set(rounds.map(r=>r.at)).size!==rounds.length)throw new BadRequestException('模型记录与原单不一致');
  const clear=!!personal&&[personal,verify].every(r=>r.finding==='无个人责任'&&r.expense&&r.quote!==r.expense);
  const closed=clear&&decision?.finding==='无个人责任测试结案';
  const conclusion=closed?'无个人责任 · AI 复核通过 · 测试结案':decision?'终审要求补证':personal&&personal.finding!==verify.finding?'个人责任判断有分歧，待补证':'证据不足，待补证';
  return {...v,closed,conclusion,clear,missing:closed?'':decision?.need??review.need};
}

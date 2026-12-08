import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { LogisticsAiEvidence, LogisticsAiOutput } from '@kdos/contracts';
import { AiCallError, AiModelClient, type AiCompletion } from '../../integrations/ai/ai-model.client';
import { expenseMoney, fourPartyAmounts } from './extra-logistics.domain';
import { validateLogisticsAiOutput } from './extra-logistics-ai.validation';

export type LogisticsAiInstructions={system:string;skillSha256:string;schemaSha256:string};
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
/** These are versioned release assets; no attachment or client can supply instructions. */
export async function logisticsAiInstructions(root=path.resolve(__dirname,'../../../../..')):Promise<LogisticsAiInstructions>{
  try{
    const skillRoot=path.join(root,'.agents/skills/extra-logistics-expense-judgment');
    const files=await Promise.all([readFile(path.join(skillRoot,'SKILL.md'),'utf8'),readFile(path.join(skillRoot,'references/事故责任处理制度.md'),'utf8'),readFile(path.join(root,'docskill/异常费用/额外运杂费/AI判责规范.md'),'utf8'),readFile(path.join(root,'docskill/异常费用/额外运杂费/历史责任统计.md'),'utf8'),readFile(path.join(skillRoot,'schemas/judgment-output.schema.json'),'utf8')]);
    const schema=files.pop()!;JSON.parse(schema);
    const system=`你是KDOS额外运杂费责任判定的只读分析服务。请遵守以下正式规则。只返回符合给定Schema的JSON对象，不调用工具，不输出Markdown，不执行审批、数据库写入、工资扣款或处罚。\n${files.join('\n\n')}\n输出Schema：\n${schema}\n附加校验：SUGGESTION的questions必须为空，NEEDS_INFORMATION至少提出一个针对本单的具体问题；所有字段均必填，未知比例填null。主体、制度/证据引用、历史单据只能选取输入中存在且已授权的ID；不可读或读取失败的附件不能当作已读取证据。suggested_ratio是对应承担池内的主体建议占比，不是全单比例。same_cause_confirmed_count只能填写有正式同因责任、整改及告知证据支持的历史记录数，不能直接使用总次数或当前大类次数；无法确认填null，明细无权限时必须为null。基本技能判断及依据要具体。仅输出建议，所有经济责任待人工实质审核。`;
    if(system.length>50000)throw Error();
    return {system,skillSha256:digest(files.join('\n\n')),schemaSha256:digest(schema)};
  }catch{throw new AiCallError('AI_INSTRUCTIONS_UNAVAILABLE');}
}
export type LogisticsAiAnalysis={
  schemaVersion:1;modelAlias:'kdos-abnormal-judge';documentId:string;contentVersion:number;
  inputSha256:string;skillSha256:string;schemaSha256:string;inputSnapshot:LogisticsAiEvidence;
  completion:Omit<AiCompletion,'content'>;output:LogisticsAiOutput;
  amounts:ReturnType<typeof fourPartyAmounts>;
  citedHistoricalRecords:LogisticsAiEvidence['historicalRecords'];
};
function freeze<T>(value:T):T {
  if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;
}
/** The Application worker supplies an authorized immutable Query snapshot. This
 * adapter has no database/tool access and cannot confirm responsibility.
 */
@Injectable()
export class ExtraLogisticsAiAnalyzer {
  constructor(private readonly client:AiModelClient){}
  async analyze(input:LogisticsAiEvidence,instructions?:LogisticsAiInstructions):Promise<LogisticsAiAnalysis>{
    // Serialize before awaiting network I/O so caller mutations cannot change the
    // evidence linked to a completed result or its quoted historical records.
    const serialized=JSON.stringify(input),snapshot=JSON.parse(serialized) as LogisticsAiEvidence;
    this.assertHistory(snapshot);
    expenseMoney(snapshot.actualAmount);
    const policy=instructions??await logisticsAiInstructions();
    const completion=await this.client.complete('kdos-abnormal-judge',policy.system,snapshot);
    const output=validateLogisticsAiOutput(completion.content,snapshot);
    const metadata={modelId:completion.modelId,provider:completion.provider,inputTokens:completion.inputTokens,outputTokens:completion.outputTokens,startedAt:completion.startedAt,finishedAt:completion.finishedAt,providerRequestId:completion.providerRequestId};
    return freeze({schemaVersion:1,modelAlias:'kdos-abnormal-judge',documentId:snapshot.documentId,contentVersion:snapshot.contentVersion,inputSha256:digest(serialized),skillSha256:policy.skillSha256,schemaSha256:policy.schemaSha256,inputSnapshot:snapshot,completion:metadata,output,amounts:fourPartyAmounts(snapshot.actualAmount,output.ratios),citedHistoricalRecords:snapshot.historicalRecords.filter(record=>output.history_analysis.cited_document_ids.includes(record.id))});
  }
  private assertHistory(input:LogisticsAiEvidence){
    const history=input.history;
    if(input.schemaVersion!==1||!Number.isInteger(input.contentVersion)||input.contentVersion<1||!history?.readableMetrics.total||!history.readableMetrics.category||history.categoryCode!=='EXTRA_LOGISTICS'||history.excludedDocumentId!==input.documentId)throw new AiCallError('AI_EVIDENCE_UNAVAILABLE');
    for(const subject of input.subjects.filter(s=>s.type!=='THIRD_PARTY')){
      const counts=history.subjects.filter(s=>s.id===subject.id&&(subject.type==='PERSONNEL'?s.type==='PERSONNEL':s.type!=='PERSONNEL'));
      if(!counts.length||counts.some(s=>s.totalResponsibilityCount===undefined||s.categoryResponsibilityCount===undefined||s.verifiedTotalCount===undefined||s.verifiedCategoryCount===undefined))throw new AiCallError('AI_EVIDENCE_UNAVAILABLE');
    }
    for(const s of history.subjects){
      if(!Number.isSafeInteger(s.verifiedTotalCount)||!Number.isSafeInteger(s.verifiedCategoryCount)||s.verifiedCategoryCount!<0||s.verifiedTotalCount!<s.verifiedCategoryCount!)throw new AiCallError('AI_EVIDENCE_UNAVAILABLE');
      if(history.coverage.status==='COMPLETE'?(s.totalResponsibilityCount!==s.verifiedTotalCount||s.categoryResponsibilityCount!==s.verifiedCategoryCount):(s.totalResponsibilityCount!==null||s.categoryResponsibilityCount!==null))throw new AiCallError('AI_EVIDENCE_UNAVAILABLE');
    }
    if(input.historicalRecords.some(record=>record.id===input.documentId)||new Set(input.historicalRecords.map(record=>record.id)).size!==input.historicalRecords.length||input.historyDetails.permission==='DENIED'&&input.historicalRecords.length)throw new AiCallError('AI_EVIDENCE_UNAVAILABLE');
  }
}

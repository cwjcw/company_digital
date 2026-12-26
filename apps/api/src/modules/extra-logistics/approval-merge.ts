// Use only for the same version and decision, after resolving active accounts within the tenant.
export function sameApprover(owner:unknown, signer:unknown, additional:unknown){
  return typeof owner==='string'&&!!owner.trim()&&owner===signer&&owner===additional;
}

type Data=Record<string,any>;
export function combinedManagerReview(p:Data){
  const record=p.mergedApproval;
  return record?.first==='LIU_LIQIU'&&record.additional==='GENERAL_MANAGER'&&
    sameApprover(record.actor,p.LIU_LIQIU?.actor,record.recipient)&&
    !!record.at&&record.at===p.LIU_LIQIU.at&&!p.GENERAL_MANAGER;
}

export function combinedLegacyReview(row:Data,tasks:Data[]){
  const roles=row.workflow_definition_snapshot?.assignments;
  const first=roles?.LIU_LIQIU,additional=roles?.LIU_YIXIANG;
  const signed=tasks.filter(t=>t.stage_key==='LIU_LIQIU');
  return row.current_stage==='LIU_LIQIU'&&first?.length===1&&additional?.length===1&&
    signed.length===1&&signed[0].status==='APPROVED'&&signed[0].content_version===row.content_version&&
    sameApprover(first[0].userId,signed[0].assignee_id,additional[0].userId);
}

/* eslint-disable react-refresh/only-export-components -- public batch context and its metric cells share a module */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Modal, Spin, Tooltip, Typography } from 'antd';
import { responsibilityHistoryDetailFields, type ResponsibilityHistoryCounts, type ResponsibilityHistoryRequest, type ResponsibilityHistoryResponse, type ResponsibilitySubject } from '@kdos/contracts';
import { api, ApiError } from '../../api';
import { hasFieldPermission, hasResourcePermission, KdosDataTable } from '../../shared/KdosDataTable';
import { blankPlatformQuery, platformRowsKey, platformRowsUrl, type PlatformTablePage } from '../../shared/platform-table';
const SUMMARY='abnormal-responsibility-history',DETAILS='abnormal-responsibility-history-details';
type Drill={subject:ResponsibilitySubject;categoryCode?:string;excludedDocumentId?:string|null};
type BatchContext={response?:ResponsibilityHistoryResponse;pending:boolean;error:unknown;permitted:boolean;retry:()=>void;open:(drill:Drill)=>void;categoryCode:string;excludedDocumentId?:string|null};
const Context=createContext<BatchContext|null>(null);

/** One request for all selected departments and personnel; field cells never fetch separately. */
export function ResponsibilityHistoryProvider({input,identityKey,children}:{input:ResponsibilityHistoryRequest;identityKey:string;children:ReactNode}){
  const [drill,setDrill]=useState<Drill|null>(null);
  const normalized=useMemo(()=>({...input,subjects:Array.from(new Map(input.subjects.filter(s=>s.id).map(s=>[`${s.type}:${s.id}`,s])).values()).sort((a,b)=>`${a.type}:${a.id}`.localeCompare(`${b.type}:${b.id}`))}),[input]);
  const fingerprint=JSON.stringify(normalized);
  const permitted=hasResourcePermission(SUMMARY,'read')&&['subject_type','subject_id'].every(f=>hasFieldPermission(SUMMARY,f,'read'))&&['total_responsibility_count','category_responsibility_count'].some(f=>hasFieldPermission(SUMMARY,f,'read'));
  const query=useQuery({queryKey:[SUMMARY,identityKey,fingerprint,permitted],queryFn:({signal})=>api<ResponsibilityHistoryResponse>('/abnormal-responsibility-history/batch',{method:'POST',body:fingerprint,signal}),enabled:permitted&&normalized.subjects.length>0,staleTime:0,retry:false});
  useEffect(()=>{setDrill(null);},[fingerprint,identityKey,permitted]);
  return <Context.Provider value={{response:permitted?query.data:undefined,pending:query.isFetching,error:query.error,permitted,retry:()=>{void query.refetch();},open:setDrill,categoryCode:input.categoryCode,excludedDocumentId:input.excludedDocumentId}}>
    {children}
    {drill&&<HistoryDetails key={JSON.stringify(drill)} drill={drill} identityKey={identityKey} close={()=>setDrill(null)}/>}
  </Context.Provider>;
}
export function ResponsibilityHistoryNumber({subject,metric}:{subject:ResponsibilitySubject|null;metric:'total'|'category'}){
  const context=useContext(Context);if(!context)throw new Error('历史责任字段必须位于批量统计上下文');
  if(!subject?.id)return <span>—</span>;
  const field=metric==='total'?'total_responsibility_count':'category_responsibility_count';
  if(!context.permitted||!hasFieldPermission(SUMMARY,field,'read')||context.error instanceof ApiError&&context.error.status===403)return <Typography.Text type="secondary">无权限</Typography.Text>;
  if(context.pending)return <Spin size="small" aria-label="正在查询历史责任"/>;
  if(context.error)return <Button type="link" size="small" danger onClick={context.retry}>查询失败，重试</Button>;
  const row=context.response?.subjects.find(r=>r.type===subject.type&&r.id.toLowerCase()===subject.id.toLowerCase());
  if(!row)return <Typography.Text type="secondary">暂不可用</Typography.Text>;
  const value=metric==='total'?row.totalResponsibilityCount:row.categoryResponsibilityCount;
  const verified=metric==='total'?row.verifiedTotalCount:row.verifiedCategoryCount;
  if(value===undefined||verified===undefined)return <Typography.Text type="secondary">无权限</Typography.Text>;
  const available=metric==='total'?row.canDrillTotal:row.canDrillCategory;
  const display=value===null?`已核实 ${verified}`:String(value);
  const label=metric==='total'?'历史责任总次数':'该类责任次数';
  const content=available?<Button size="small" type="link" aria-label={`查看${label}明细`} onClick={()=>context.open({subject,categoryCode:metric==='category'?context.categoryCode:undefined,excludedDocumentId:context.excludedDocumentId})}>{display}</Button>:<span>{display}</span>;
  return <Tooltip title={value===null?context.response?.coverage.note:available?'点击查看对应有效历史责任单据':'历史明细查看范围受限'}>{content}</Tooltip>;
}
function HistoryDetails({drill,identityKey,close}:{drill:Drill;identityKey:string;close:()=>void}){
  const [query,setQuery]=useState(()=>blankPlatformQuery());
  const context={subjectType:drill.subject.type,subjectId:drill.subject.id,...(drill.categoryCode?{categoryCode:drill.categoryCode}:{}),...(drill.excludedDocumentId?{excludedDocumentId:drill.excludedDocumentId}:{})};
  const queryUrl=`${platformRowsUrl(DETAILS,query)}&context=${encodeURIComponent(JSON.stringify(context))}`;
  const rows=useQuery({queryKey:[...platformRowsKey(DETAILS,query),identityKey,JSON.stringify(context)],queryFn:({signal})=>api<PlatformTablePage<Record<string,unknown>&{id:string}>>(queryUrl,{signal}),staleTime:0,retry:false});
  // Department UUIDs are technical identities; only human-readable business columns are displayed.
  const columns=responsibilityHistoryDetailFields.filter(f=>!['primary_department_id','category_code'].includes(f.key)&&hasFieldPermission(DETAILS,f.key,'read')).map(f=>({key:f.key,dataIndex:f.key,title:f.label,align:'center' as const,width:f.key==='reason'?360:160,render:(value:unknown)=>Array.isArray(value)?value.join('、'):value==null?'—':String(value)}));
  return <Modal title={drill.categoryCode?'该类责任历史明细':'全部责任历史明细'} open width={1200} onCancel={close} footer={<Button onClick={close}>关闭</Button>} destroyOnHidden>
    {rows.error&&<Alert type="error" showIcon message={rows.error instanceof Error?rows.error.message:'历史责任明细查询失败'} action={<Button onClick={()=>void rows.refetch()}>重试</Button>}/>}
    <KdosDataTable resource={DETAILS} rowKey="id" systemFields={false} columns={columns} dataSource={rows.data?.rows??[]} loading={rows.isFetching} printContext={context} serverData={{total:rows.data?.total??0,onQueryChange:setQuery}} internalVerticalScroll scroll={{x:'max-content',y:450}}/>
  </Modal>;
}

/** Map one department row plus one personnel row to the six independent query-backed fields. */
export function responsibilityHistoryFields(primary:ResponsibilityHistoryCounts|undefined,secondary:ResponsibilityHistoryCounts|undefined,personnel:ResponsibilityHistoryCounts|undefined){
  return {primary_department_total_responsibility_count:primary?.totalResponsibilityCount,primary_department_category_responsibility_count:primary?.categoryResponsibilityCount,
    secondary_department_total_responsibility_count:secondary?.totalResponsibilityCount,secondary_department_category_responsibility_count:secondary?.categoryResponsibilityCount,
    personnel_total_responsibility_count:personnel?.totalResponsibilityCount,personnel_category_responsibility_count:personnel?.categoryResponsibilityCount};
}

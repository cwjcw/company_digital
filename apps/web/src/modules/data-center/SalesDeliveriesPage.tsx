import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Space, Tag, Typography } from 'antd';
import { salesDeliveryFields, salesDeliveryHealthOptions, salesDeliveryResource } from '@kdos/contracts';
import { api } from '../../api';
import { KdosDataTable, kdosDefaultPageSize } from '../../shared/KdosDataTable';
import { PageHeader } from '../../shared/legacy-ui';
import type { AdvancedFilterGroup } from '../../shared/advanced-filter';
import { useAuditColumns } from '../../shared/audit-fields';
type Query={page:number;pageSize:number;search:string;filters:Record<string,string>;filterGroup?:AdvancedFilterGroup;sortField?:string;sortOrder?:'asc'|'desc'};
type Availability={sources:Array<{source:string;label:string;state:string;lastVerifiedAt?:string|null;since:string|null}>;scopeNote:string};
type Row=Record<string,unknown>&{id:string;version:number};
export function SalesDeliveriesPage(){
  const [query,setQuery]=useState<Query>({page:1,pageSize:kdosDefaultPageSize,search:'',filters:{}});
  const auditColumns=useAuditColumns();
  const params=new URLSearchParams({resource:salesDeliveryResource,page:String(query.page),pageSize:String(query.pageSize),search:query.search});
  if(query.filterGroup)params.set('filterGroup',JSON.stringify(query.filterGroup));if(query.sortField)params.set('sortField',query.sortField);if(query.sortOrder)params.set('sortOrder',query.sortOrder);
  const rows=useQuery({queryKey:['sales-deliveries',query],queryFn:()=>api<{rows:Row[];total:number}>(`/table-filters/rows?${params}`)});
  const health=useQuery({queryKey:['sales-deliveries-availability'],queryFn:()=>api<Availability>('/sales-deliveries/availability'),refetchInterval:60000});
  const columns=salesDeliveryFields.map(field=>({title:field.label,dataIndex:field.key,width:field.type==='datetime'?190:field.key==='itemName'?240:160,
    render:(value:unknown)=>value==null?'—':field.options?field.options.find(option=>option.value===value)?.label??String(value):field.type==='boolean'?value?'是':'否':field.type==='date'?String(value).slice(0,10):field.type==='datetime'?new Date(String(value)).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):String(value)}));
  return <div><PageHeader title="销货表"/>
    <Space direction="vertical" style={{width:'100%'}}>
      <Typography.Paragraph type="secondary">按 ERP 原始销货及退货明细展示，保留分批记录。未知实际发货日期显示横杠；源范围内未再找到的记录保留历史。</Typography.Paragraph>
      {health.isError?<Alert type="error" showIcon message="来源核验状态读取失败，请稍后重试。"/>:health.data&&<Space wrap>{health.data.sources.map(source=><Tag key={source.source} color={source.state==='READY'?'green':'warning'} title={source.lastVerifiedAt?`最近核验：${new Date(source.lastVerifiedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}；自${source.since??'未知'}起`:undefined}>{source.label}：{salesDeliveryHealthOptions.find(option=>option.value===source.state)?.label??'尚未核实'}</Tag>)}</Space>}
      {rows.isError&&<Alert type="error" showIcon message="销货记录查询失败，请检查权限或稍后重试。"/>}
      {health.data&&<Typography.Text type="secondary">{health.data.scopeNote}</Typography.Text>}
      <KdosDataTable<Row> resource={salesDeliveryResource} rowKey="id" columns={[...columns,...auditColumns]} dataSource={rows.data?.rows??[]} loading={rows.isLoading} serverData={{total:rows.data?.total??0,onQueryChange:setQuery}} scroll={{x:'max-content'}}/>
    </Space>
  </div>;
}

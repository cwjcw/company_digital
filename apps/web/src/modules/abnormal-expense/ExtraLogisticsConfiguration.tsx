import { useState } from 'react';
import { Alert, Button, Modal, Space, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { hasResourcePermission } from '../../shared/KdosDataTable';
import { AbnormalExpenseBasicTable } from './AbnormalExpenseBasicsPage';
const resource='abnormal-workflow-roles';
/** Administrative configuration stays inside the expense workspace; it does
 * not add another business navigation or a simulated approver switch. */
export function ExtraLogisticsConfiguration({onClose}:{onClose?:()=>void}){
  const [open,setOpen]=useState(false),allowed=['read','create'].some(action=>hasResourcePermission(resource,action));
  const runtime=useQuery({queryKey:['extra-logistics','runtime-status'],queryFn:()=>api<{principalConfigured:boolean;healthy:boolean;enabled:boolean;tenantEnabled:boolean;lastTick:string|null;lastSuccess:string|null;lastError:string|null;queue:Array<{status:string;count:number}>}>('/abnormal-expense/extra-logistics/runtime-status'),enabled:open&&hasResourcePermission(resource,'update'),staleTime:0});
  const close=()=>{setOpen(false);onClose?.();};
  if(!allowed)return null;
  return <><Button onClick={()=>setOpen(true)}>流程配置</Button><Modal centered className="expense-main-modal" width={1300} title="审批角色及AI读取主体" open={open} onCancel={close} footer={<Button onClick={close}>关闭</Button>}>
    <Space direction="vertical" style={{width:'100%'}}><Alert type="info" showIcon message="人员均使用真实唯一ID，停用或缺失配置会明确阻断流程。" description="AI服务读取主体须单独配置，并通过现有权限管理授予必要的原单、制度和历史责任读取范围。此角色本身不授予数据库、审批签字或经济处罚权限。个人申诉期从实际送达起算5个自然日。组织角色通过权限审批人解析。"/>
      {runtime.error&&<Alert type="error" message={runtime.error instanceof Error?runtime.error.message:'运行状态查询失败'}/>}
      {runtime.data&&<Alert type={runtime.data.lastError||runtime.data.enabled&&!runtime.data.healthy?'warning':runtime.data.enabled?'success':'info'} message={runtime.data.enabled?runtime.data.healthy?'AI后台消费者已启用':'AI后台消费者已启用，当前心跳不可用':'AI后台消费者尚未启用'} description={<><Typography.Paragraph>AI读取主体：{runtime.data.principalConfigured?'已明确配置，实际读取仍按权限校验':'未配置或不可用'}；最近轮询：{runtime.data.lastTick??'尚无本进程记录'}；最近成功：{runtime.data.lastSuccess??'尚无本进程记录'}；当前技术状态：{runtime.data.lastError??'无已记录错误'}</Typography.Paragraph><Typography.Text>任务：{runtime.data.queue.map(group=>`${({AI_PENDING:'等待判责',RUNNING:'分析中',MANUAL:'人工核验',REJUDGE:'待重判',DONE:'已分析',PENDING:'待提交',CONFIG:'待配置',QUEUED:'排队中',PROCESSING:'处理中',RETRY:'等待重试',SUCCESS:'处理成功',FAILED:'技术失败',STALE:'已失效'} as Record<string,string>)[group.status]??'未知'} ${group.count}`).join('；')||'当前无任务'}</Typography.Text></>}/>}
      {open&&<AbnormalExpenseBasicTable resource={resource}/>}
    </Space>
  </Modal></>;
}

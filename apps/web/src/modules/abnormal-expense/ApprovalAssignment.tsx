import {useState} from 'react';
import {Alert,App,Button,Descriptions,Form,Modal,Space,Spin,Tag} from 'antd';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {abnormalWorkflowRoleOptions} from '@kdos/contracts';
import {api} from '../../api';
import {hasResourcePermission} from '../../shared/KdosDataTable';
import {ReadableSelect} from '../../shared/ReadableSelect';
import {ExtraLogisticsConfiguration} from './ExtraLogisticsConfiguration';

type Row=Record<string,any>;
type Editor={version:number;pathLabel?:string;approvalUserId:string|null;options:{value:string;label:string}[]};
type Props={rootId:string;task:Row;busy:boolean;error:string;onCancel:()=>void;onConfirm:(data:Row)=>void;clearError:()=>void};

export function ApprovalAssignment({rootId,task,busy,error,onCancel,onConfirm,clearError}:Props){
  const {message}=App.useApp();
  const cache=useQueryClient();
  const [selected,select]=useState<string>();
  const [saving,setSaving]=useState(false);
  const [saveError,setSaveError]=useState('');
  const options={staleTime:0,gcTime:0,retry:false,refetchOnWindowFocus:false,refetchOnReconnect:false};
  const detail=useQuery({...options,queryKey:['assignment-preview',rootId,task.id],
    queryFn:()=>api<Row>('/abnormal-expense/classified/'+rootId)});
  const root=detail.data;
  const current=root?.tasks.find((t:Row)=>t.id===task.id);
  const valid=current?.action==='ASSIGN'&&current.version===task.version&&!detail.isError;
  const test=valid&&!!root?.test_batch_id;
  const target=valid&&!test?current.assignment:undefined;
  const unit=target?.unitId;
  const canEdit=!!unit&&hasResourcePermission('organization','update');
  const url='/admin/organization-units/'+unit+'/approver';
  const editor=useQuery({...options,queryKey:['assignment-editor',task.id,unit,target?.roleVersion,target?.departmentVersion],
    enabled:canEdit,queryFn:()=>api<Editor>(url)});
  const baseline=editor.data;
  const mismatch=canEdit&&baseline&&target?.recipientId&&
    (baseline.version!==target.departmentVersion||baseline.approvalUserId!==target.recipientId);
  const changed=!!selected&&selected!==baseline?.approvalUserId;
  const loading=detail.isFetching||editor.isFetching;
  const locked=busy||saving;
  const confirmable=valid&&!loading&&!locked&&!changed&&!mismatch&&(test||!!target?.recipientId);
  const refresh=async()=>{
    select(undefined);setSaveError('');clearError();
    await cache.invalidateQueries({queryKey:['assignment-editor',task.id],refetchType:'none'});
    const next=await detail.refetch();
    if(canEdit&&next.data?.tasks.find((t:Row)=>t.id===task.id)?.assignment?.unitId===unit)await editor.refetch();
  };
  const save=async()=>{
    if(!canEdit||!baseline||!selected||!changed||locked||loading||mismatch||editor.isError)return;
    setSaving(true);setSaveError('');
    try{
      await api(url,{method:'PATCH',body:JSON.stringify({approvalUserId:selected,expectedVersion:baseline.version})});
      message.success('部门审批人已保存，请核对本单接收人并确认分派');
      await cache.invalidateQueries({queryKey:['organization']});
      await cache.invalidateQueries({queryKey:['organization-units']});
      await refresh();
    }catch(e){setSaveError((e as Error).message);}
    finally{setSaving(false);}
  };
  const assign=()=>{
    if(!confirmable)return;
    if(test){onConfirm({});return;}
    const {unitId,recipientId,roleVersion,departmentVersion}=target;
    onConfirm({unitId,recipientId,roleVersion,departmentVersion});
  };
  const role=abnormalWorkflowRoleOptions.find(r=>r.value===task.payload.role)?.label;
  const hasRoles=['read','create'].some(action=>hasResourcePermission('abnormal-workflow-roles',action));
  return <Modal title="设置审批人" className="classified-modal" open centered width={680} maskClosable={false}
    closable={!locked} keyboard={!locked} onCancel={onCancel} cancelText="取消" cancelButtonProps={{disabled:locked}}
    okText="确认分派" onOk={assign} confirmLoading={busy} okButtonProps={{disabled:!confirmable}}>
    <Space direction="vertical" size="middle" style={{width:'100%'}}>
      <Descriptions size="small" column={{xs:1,sm:2,md:2,lg:2,xl:2,xxl:2}} items={[
        {key:'task',label:'待办单号',children:task.number},
        {key:'amount',label:'分摊金额',children:task.amount+' 元'},
        {key:'kind',label:'审批事项',children:task.payload.category??role??'个人费用判定'},
        {key:'role',label:task.payload.category?'审批角色':'所属部门',children:task.payload.category?role:task.payload.unit??target?.department??'—'}
      ]}/>
      {detail.isFetching?<Spin/>:detail.error?<Alert type="error" message={detail.error.message}/>:!valid?
        <Alert type="warning" message="待办已变化，请关闭弹窗并刷新单据。"/>:test?
        <Alert type="info" message="测试批次由当前测试操作员接收，不修改正式审批人。"/>:!target?
        <Alert type="warning" message="未取得审批配置，请刷新后重试。"/>:<>
        {target.departmental&&unit&&<div>审批部门 · {baseline?.pathLabel||target.department}</div>}
        {target.departmental&&!unit&&<Alert type="warning" showIcon message={task.kind==='PERSONAL'?'责任部门已停用或不存在，请联系组织管理员。':'请在流程配置中为“'+(role??'当前审批角色')+'”绑定启用的部门。'}/>}
        {canEdit&&baseline&&!editor.isError&&<div>
          <Form.Item label="部门首位审批人" extra="可以按姓名或工号搜索。">
            <ReadableSelect aria-label="部门首位审批人" style={{width:'100%'}} disabled={locked||loading||!!mismatch}
              options={baseline.options} placeholder="请选择审批人" value={selected??target.recipientId??undefined}
              onChange={(value:string)=>{select(value);setSaveError('');clearError();}}/>
          </Form.Item>
          {changed&&<Space direction="vertical" style={{width:'100%'}}>
            <Alert showIcon type="warning" message="此设置影响该部门后续的审批任务，已分派任务不变。保存后，即使取消本单分派，部门设置仍会生效。"/>
            <Space wrap><Button onClick={()=>void save()} type="primary" loading={saving} disabled={locked||loading||!!mismatch}>保存部门设置</Button>
              <Button disabled={locked} onClick={()=>{select(undefined);setSaveError('');}}>放弃修改</Button></Space>
          </Space>}
        </div>}
        {canEdit&&editor.isFetching&&<Spin/>}
        {unit&&(!canEdit||editor.error)&&<Alert type="info" message={editor.error?'暂时无法编辑部门审批人。'+editor.error.message:'如需更换审批人，请联系有该部门组织架构编辑权限的人员。'}/>}
        {mismatch?<Alert type="warning" message="部门设置已变化，请刷新后重新确认。"/>:!changed&&
          (target.recipientId?<div>本单接收人 · <Tag color="blue">{target.recipient}</Tag>确认后将向该人员发送待办通知。</div>:
          (!target.departmental||unit)&&<Alert type="warning" showIcon message={target.departmental?'部门尚无有效的首位审批人。':'请在流程配置中为“'+(role??'当前审批角色')+'”设置有效人员。'}/>)}
      </>}
      {(error||saveError)&&<Alert type="error" message={error||saveError}/>}
      <Space wrap>
        <Button onClick={()=>void refresh()} disabled={locked||loading||changed}>刷新审批人</Button>
        {target&&task.kind!=='PERSONAL'&&hasRoles&&!locked&&!changed&&<ExtraLogisticsConfiguration onClose={()=>void refresh()}/>}
      </Space>
    </Space>
  </Modal>;
}

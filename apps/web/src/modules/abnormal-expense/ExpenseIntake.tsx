import {Checkbox,Form,Input,InputNumber,Tag} from 'antd';
import {actionsAtWork,dutyRoles,dutyStatus,impactOptions,incidentEvents,incidentStages,performanceOptions,responseOptions,vacancyOptions,type JobChoice} from '@kdos/contracts';
import {ReadableSelect} from '../../shared/ReadableSelect';
type Row=Record<string,any>;
const options=(items:string[])=>items.map(value=>({label:value,value}));
const needed=(label:string)=>[{required:true,message:'请填写'+label}];

export function LossFields({locked=false}:{locked?:boolean}){
  const form=Form.useFormInstance();
  const follow=Form.useWatch('followEstimate',form)!==false;
  return <>
    <Form.Item name="followEstimate" hidden valuePropName="checked"><Checkbox/></Form.Item>
    <Form.Item name="estimatedLoss" label="预估损失（元）" rules={needed('预估损失')}>
      <InputNumber disabled={locked} stringMode min="0.01" step="0.01" onChange={value=>{
        if(follow||!form.getFieldValue('loss'))form.setFieldsValue({loss:value,followEstimate:true,amountVerified:false});
      }}/>
    </Form.Item>
    <Form.Item name="loss" label="实际损失（元）" rules={needed('实际损失')} extra={follow?'默认沿用预估金额':'按实际金额分摊'}>
      <InputNumber disabled={locked} stringMode min="0.01" step="0.01" onChange={value=>form.setFieldsValue({followEstimate:value==null,amountVerified:false})}/>
    </Form.Item>
    {!locked&&<Form.Item name="amountVerified" valuePropName="checked" label="金额核实（选填）"><Checkbox>已核实实际损失</Checkbox></Form.Item>}
  </>;
}

export function IncidentFields({values:v,units}:{values:Row;units:Row[]}){
  const unit=units.find(u=>u.id===v.occurrenceId);
  const prompts:Record<string,string>={
    '设计出图':'说明图纸版本、应执行的要求和实物差异。',
    '采购到料':'说明约定到料时间或规格与实际情况的差异。',
    '检验放行':'说明检验标准、实际结果和放行情况。',
    '仓库交接':'说明应交与实交的时间、数量或状态差异。',
    '运输报关':'说明入仓或报关时限、实际交接时间和异常结果。',
    '生产装配':'说明工序要求、实际完成情况及发现的偏差。',
    '需求变更':'说明变更前后的要求和传达时间。'
  };
  const known=[v.discoveredOn,unit?.name,v.customer_code,v.order_number,...(v.item_codes??[]),v.quantity?'数量 '+v.quantity:null,v.loss?'损失 '+v.loss+' 元':null].filter(Boolean);
  return <>
    <div className="span-all"><strong>异常发生原因</strong>{known.length>0&&<div style={{overflowWrap:'anywhere'}}>已带入 · {known.join(' · ')}</div>}</div>
    <Form.Item label="发生环节" name={['intake','stage']} rules={needed('发生环节')}><ReadableSelect options={options(incidentStages)}/></Form.Item>
    <Form.Item label="异常表现" name={['intake','event']} rules={needed('异常表现')}><ReadableSelect options={options(incidentEvents)}/></Form.Item>
    <Form.Item label="造成的影响（选填）" name={['intake','impact']}><Input maxLength={500} placeholder="例如错过入仓时间，需改用专车"/></Form.Item>
    <Form.Item name="reason" label="异常经过" className="span-all"
      extra={prompts[v.intake?.stage]??'描述原计划和实际差异，暂不清楚的环节可选待核。'} rules={[{required:true,whitespace:true,min:4,message:'请简述异常经过，至少 4 个字'}]}>
      <Input.TextArea rows={3} maxLength={4000} placeholder="只写原本应做什么、实际发生了什么。上方已有信息无需重复，不清楚责任人可先不填。"/>
    </Form.Item>
  </>;
}

export function DutyLookup({choices,value}:{choices:JobChoice[];value?:string}){
  if(!choices.length)return null;
  const selected=choices.find(c=>c.id===value);
  return <div className="mat-card">
    <Form.Item label="本部门涉及职能（选填）" name="functionId">
      <ReadableSelect allowClear showSearch optionFilterProp="label" placeholder="选择事发环节对应的职能，查看相关岗位"
        options={choices.map(c=>({value:c.id,label:[c.title,c.owners,c.name].filter(Boolean).join(' · ')}))}/>
    </Form.Item>
    {selected&&<div>建议核查岗位 · {selected.owners||'按事发分工核实'}{selected.kind==='岗位'?'（参考初稿）':''}</div>}
  </div>;
}

export function JobFacts({values:v}:{values:Row}){
  const roles=dutyRoles(v.people??{});
  return <section className="mat-card">
    <h3>本部门职责与事实</h3>
    {!roles.length?<Form.Item name={['duties','vacancy']} preserve={false} label="没有具名人员的原因" rules={needed('没有具名人员的原因')}>
      <ReadableSelect options={options(vacancyOptions)}/>
    </Form.Item>:<>
      {roles.map(([key,label])=>{
        const row=v.duties?.jobs?.[key]??{},group=['duties','jobs',key];
        const status=dutyStatus(row.result,row.impact);
        const field=(k:string,title:string,items:string[])=><Form.Item name={[...group,k]} preserve={false}
          label={title} rules={needed(label+'的'+title)}><ReadableSelect options={options(items)}/></Form.Item>;
        return <div key={key}>
          <strong>{label} </strong><Tag>{row.ability==='是'?status:row.ability==='否'?'核查资源与管理条件':'待核实'}</Tag>
          <div className="classified-grid">
            {field('action','应执行的动作',actionsAtWork)}
            {field('result','实际履职',performanceOptions)}
            {field('ability','执行条件具备',['是','否','待核'])}
            {field('impact','依规能否避免损失',impactOptions)}
          </div>
        </div>;
      })}
      <Form.Item name={['duties','statement']} preserve={false} label="当事人陈述情况" rules={needed('当事人陈述情况')}><ReadableSelect options={options(responseOptions)}/></Form.Item>
      <Form.Item name={['duties','record']} preserve={false} label="实际经过、操作记录或反证" rules={[{required:true,whitespace:true,min:4,message:'请简述本部门实际经过或操作记录'}]}>
        <Input.TextArea maxLength={600} placeholder="仅补充与所选岗位有关的事实，多人不同请分别说明"/>
      </Form.Item>
    </>}
  </section>;
}

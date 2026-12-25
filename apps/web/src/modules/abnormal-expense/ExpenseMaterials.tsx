import {useState} from 'react';
import {Checkbox,Form,Input,Button,Popconfirm,Tag,Collapse} from 'antd';
import {DeleteOutlined,CheckCircleFilled,PlusOutlined} from '@ant-design/icons';
import {virtualExpense,virtualLabels,extraScenes,materialFields,materialGroups,materialInput,materialIssues,materialPlan,validateMaterials,
  type MaterialContext,type MaterialDraft,type MaterialSnapshot} from '@kdos/contracts';
import {ReadableSelect} from '../../shared/ReadableSelect';
import './expense-materials.css';

type Row=Record<string,any>;
type Props={checked?:boolean;ctx:MaterialContext;stored?:number;value?:MaterialDraft;onChange?:(d:MaterialDraft)=>void};
const titles={application:'费用与凭证',department:'分类补充材料',personal:'本部门岗位依据',more:'补证核查'};
export function MaterialItem({ctx,stored}:{ctx:MaterialContext;stored?:number}){
  const [checked,setChecked]=useState(false);
  return <Form.Item name="materials" className="material-item" validateStatus="" help={null} validateTrigger="onBlur"
    rules={[{validator:async(_,draft:MaterialDraft)=>{setChecked(true);validateMaterials(ctx,materialInput(ctx,draft));}}]}>
    <MaterialEditor checked={checked} ctx={ctx} stored={stored}/>
  </Form.Item>;
}
export function MaterialEditor({ctx,checked,value={},onChange,stored=0}:Props){
  const [touched,touch]=useState<Set<string>>(new Set());
  const draft=materialInput(ctx,value);
  const plan=materialPlan(ctx,draft),v=draft.values??{},errs=materialIssues(ctx,draft);
  const required=plan.fields.filter(f=>f.rule!=='optional');
  const missing=required.filter(f=>errs[f.id]);
  const change=(id:string,val:string|string[][])=>{
    const values={...v,[id]:val};
    onChange?.(materialInput(ctx,{...draft,values}));
  };
  const extra=extraScenes.filter(k=>!plan.fixed.includes(k)).map(k=>({label:materialGroups[k],value:k}));
  const sections=[...new Set(plan.fields.map(f=>f.group))];
  return <div className="mat-card">
    <div className="mat-top"><strong>{titles[ctx.stage]}</strong>
      {ctx.stage==='department'&&plan.fixed.map(k=><Tag key={k} color="cyan">{materialGroups[k]}</Tag>)}
      <span className={missing.length?'mat-count':'mat-count done'}>{missing.length?'还需填写 '+missing.length+' 项':'必填已齐'}</span>
    </div>
    {ctx.stage==='department'&&<div className="mat-extra"><span>其他涉及环节</span>
      <ReadableSelect aria-label="其他涉及环节" mode="multiple" allowClear options={extra} value={draft.extra}
        onChange={(keys:string[])=>onChange?.(materialInput(ctx,{extra:keys??[],values:v}))} placeholder="按需添加，例如外协、图纸或运输"/></div>}
    {ctx.stage==='application'&&ctx.hasFile&&v.feeProof==='是'&&<div className="mat-auto"><CheckCircleFilled/> 已沿用申请附件，无需重复上传或填凭证位置</div>}
    {ctx.stage==='application'&&v.multi==='是'&&v.basis==='实际'&&<div className="mat-auto"><CheckCircleFilled/> 以分项凭证编号和行号为依据，无需另填整单凭证</div>}
    {ctx.stage==='personal'&&!ctx.named&&<div className="mat-auto">选择岗位人员后，按需补充岗位依据与当事人陈述。</div>}
    {sections.map(g=><div className="mat-part" key={g}>
      {g!=='gap'&&g!=='base'&&g!=='personal'&&g!=='more'&&<div className="mat-sub">{materialGroups[g]}</div>}
      <div className="mat-grid">{plan.fields.filter(f=>f.group===g).map(f=>{
        const k=f.id,val=v[k],required=f.rule!=='optional',err=(touched.has(k)||checked)&&errs[k];
        const attrs={'aria-label':f.label,'aria-required':required,'aria-invalid':!!err,id:'mat-'+k};
        const rows=Array.isArray(val)?val:[['','','']];
        const data=typeof val==='string'?val:'';
        return <div key={k} onBlur={()=>touch(prev=>new Set([...prev,k]))}
          className={'mat-field '+(err?'has-error ':'')+(f.type==='rows'?'full':f.type==='long'||f.type==='text'?'wide':'')}>
          {k==='conflict'&&!required?<Checkbox checked={val==='是'} onChange={e=>change(k,e.target.checked?'是':'')}>材料有冲突或缺失</Checkbox>:<>
          <label htmlFor={attrs.id}>{required&&<i>*</i>}{f.label}{!required&&<small>选填</small>}</label>
          {f.type==='rows'?<>
            {rows.map((line,i)=><div className="mat-row" key={i}>
              {i<stored?<span>{i+1}</span>:<Popconfirm title="移除本行？" onConfirm={()=>change(k,rows.filter((_,j)=>j!==i))}>
                <Button type="text" danger aria-label={'删除分项'+(i+1)} className="mat-remove"><span>{i+1}</span><DeleteOutlined/></Button></Popconfirm>}
              {['费用项目','凭证编号与行号','净增额（元）'].map((s,j)=><Input key={s} aria-label={s+(i+1)} maxLength={180}
               value={line[j]} placeholder={s} onChange={e=>change(k,rows.map((r,n)=>n===i?r.map((x,m)=>m===j?e.target.value:x):r))}/>)}
            </div>)}
            <Button type="link" disabled={rows.length>=60} icon={<PlusOutlined/>} onClick={()=>change(k,[...rows,['','','']])}>增加分项</Button>
          </>:f.options?<ReadableSelect {...attrs} allowClear={!required} value={data||undefined} placeholder="请选择"
            options={f.options.map(x=>({label:x,value:x}))} onChange={x=>change(k,x??'')}/>:
          f.type==='long'?<Input.TextArea {...attrs} value={data} autoSize={{minRows:2,maxRows:5}} maxLength={1600} placeholder={f.hint} onChange={e=>change(k,e.target.value)}/>:
          <Input {...attrs} type={f.type==='datetime'?'datetime-local':f.type==='date'?'date':'text'} maxLength={240}
            inputMode={['money','count','integer'].includes(f.type)?'decimal':undefined} value={data} title={f.hint} placeholder={f.hint} onChange={e=>change(k,e.target.value)}/>}
          </>}
          {err&&<div className="mat-err" role="alert">{err}</div>}
        </div>;
      })}</div>
    </div>)}
    {Object.entries(errs).filter(([k])=>k==='supplier'||k==='departmentFact').map(([k,err])=><div role="alert" className="mat-err" key={k}>{err}</div>)}
    {plan.gap&&<div className="mat-notice">请注明取证岗位与预计日期。未核实的材料会进入人工核查。</div>}
  </div>;
}
export function MaterialSummary({value,title='补充材料'}:{value?:MaterialSnapshot;title?:string}){
  if(!value)return null;
  const fields=materialFields.filter(f=>Object.hasOwn(value.values,f.id));
  if(!fields.length)return null;
  return <Collapse size="small" className="mat-summary" items={[{key:'info',label:title+' · '+fields.length+' 项',children:<dl>
    {fields.map(f=><div key={f.id}><dt>{f.label}</dt><dd>{Array.isArray(value.values[f.id])?(value.values[f.id] as string[][]).map(r=>r.join(' · ')).join('；'):String(value.values[f.id])}</dd></div>)}
  </dl>}]}/>;
}
export function MaterialSources({root,task}:{root:Row;task:Row}){
  const ids=new Set(root.shares.filter((s:Row)=>s.personal_id===task.id).map((s:Row)=>s.department_id));
  return <>{root.tasks.filter((d:Row)=>ids.has(d.id)).map((d:Row)=><MaterialSummary key={d.id} value={d.payload.materials} title={d.payload.category+' · '+d.number}/>)}</>;
}
export function MaterialHeader({root,task}:{root:Row;task:Row}){
  const a=root.application;
  return <div className="mat-overview">
    <div className="mat-caption"><CheckCircleFilled/> 已从关联单据带入 <span>{root.document_no}</span></div>
    <div className="mat-grid">{[['费用项目',a.materials.values.fee],['销售订单',a.order_number===virtualExpense.orders?virtualLabels.orders:a.order_number],['发现日期',a.discoveredOn],['本次判定金额',task.amount+' 元']].map(([k,x])=>
      <div key={k}><small>{k}</small><b>{x}</b></div>)}</div>
    <div className="mat-reason">{a.reason}</div>
  </div>;
}

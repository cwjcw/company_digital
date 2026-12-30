import {BadRequestException,ConflictException} from '@nestjs/common';
import {actionsAtWork,dutyRoles,dutyStatus,impactOptions,performanceOptions,responseOptions,vacancyOptions,type JobChoice,type MaterialSnapshot} from '@kdos/contracts';
import type {ObjectStorage} from '../../storage/object-storage';
import type {ExpenseRow as Row} from './abnormal-expense.policy';
import {only} from './classified.domain';

type DutyFile={key:string;kind:string;name:string;org:string;unit:string;job:string;items:{title:string;owners:string;detail:string}[]};
export async function dutyCatalog(storage:ObjectStorage|undefined,tenant:string):Promise<DutyFile[]>{
  if(!storage)return [];
  if(!/^[a-zA-Z0-9-]+$/.test(tenant))throw new BadRequestException('租户无效');
  const data=await storage.get('.private/expense-duties/'+tenant+'/catalog.json');
  if(!data)return [];
  const catalog=JSON.parse(data.body.toString('utf8'));
  if(!Array.isArray(catalog)||catalog.some(r=>!r.name||!Array.isArray(r.items)||!r.key))throw new ConflictException('职能资料格式不正确');
  return catalog;
}
function unitName(name:string){
  return name.replace('计划中心','PMC中心').replace(/^[一二三四]部品管部?$/,'事业部品管部').replace(/（.*$/,'');
}
export function applicableDuties(catalog:DutyFile[],path:string[]):JobChoice[]{
  const names=path.map(unitName);
  return catalog.flatMap(file=>{
    const leaf=names[names.length-1];
    if(!leaf||!names.includes(unitName(file.org)))return [];
    const branches=file.unit.split('-').map(unitName);
    if(leaf!==unitName(file.org)&&!branches.some(n=>n&&names.includes(n)))return [];
    return file.items.map((item,i)=>({id:file.key+'-'+i,name:file.name,title:item.title,owners:item.owners,kind:file.kind}));
  });
}
export function dutyReport(input:Row,people:Record<string,string[]>,choices:JobChoice[]){
  const roles=dutyRoles(people);
  const file=choices.find(c=>c.id===input?.functionId);
  if(input?.functionId&&!file)throw new ConflictException('岗位职能已变更，请重新核实');
  const reference=file?{functionId:file.id,fileName:file.name,title:file.title,owners:file.owners}:{};
  const context=file?'职能参考（非定责依据）：'+file.title+'，涉及岗位：'+file.owners+'。':'';
  const values:Record<string,string>={};
  const snapshot:MaterialSnapshot={version:1,groups:[roles.length?'personal':'vacant'],extra:[],values};
  if(!roles.length){
    only(input,['vacancy','functionId']);
    if(!vacancyOptions.includes(input.vacancy))throw new BadRequestException('请选择没有具名人员的原因');
    values.vacancy=input.vacancy;
    return {materials:snapshot,departmentFact:context+'没有具名人员的原因：'+input.vacancy,duties:{...reference,vacancy:input.vacancy}};
  }
  only(input,['jobs','statement','record','functionId']);
  if(!responseOptions.includes(input.statement))throw new BadRequestException('请选择当事人陈述情况');
  if(typeof input.record!=='string'||input.record.trim().length<4||input.record.length>600)
    throw new BadRequestException('请简述本部门实际经过、操作记录或反证');
  only(input.jobs,roles.map(([role])=>role));
  const jobs:Row={},summary:string[]=[];
  for(const [key,label] of roles){
    const item=input.jobs[key];
    only(item,['action','result','impact','ability']);
    const {action,result,impact,ability}=item;
    if(!actionsAtWork.includes(action)||!performanceOptions.includes(result)||!impactOptions.includes(impact)||!['是','否','待核'].includes(ability))
      throw new BadRequestException('请核对'+label+'的分工、履职、条件和因果');
    const status=ability==='是'?dutyStatus(result,impact):ability==='否'?'核查资源与管理条件':'待核实';
    jobs[key]={action,result,impact,ability,status,...(file?{title:file.title}:{})};
    summary.push(label+' · '+action+'，'+result+'，具备执行条件：'+ability+'，依规能否避免：'+impact+'，'+status);
  }
  values.jobRef=input.record.trim();
  values.statement=input.statement;
  return {materials:snapshot,duties:{...reference,jobs,statement:input.statement,record:values.jobRef},
    departmentFact:context+summary.join('。')+'。实际记录：'+values.jobRef+'。当事人陈述：'+input.statement};
}

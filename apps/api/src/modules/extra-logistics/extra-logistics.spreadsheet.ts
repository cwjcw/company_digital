import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import type { EntityManager } from 'typeorm';
import { auditPermissionFields, extraLogisticsFields, type TablePermissionFieldDefinition } from '@kdos/contracts';
import { assertSpreadsheetNotEncrypted } from '../../spreadsheet-upload';
import { SqlFilterCompiler } from '../../common/filtering/sql-filter.compiler';
import { AbnormalExpenseBasicsApplication, ExpensePreviewRollback } from './abnormal-expense-basics.application';
import { expenseDate, expenseUuid } from './abnormal-expense-basics.domain';
import type { ExpenseActor, ExpenseRow } from './abnormal-expense.policy';
import { ExtraLogisticsApplication } from './extra-logistics.application';
import { LOGISTICS, logisticsAssert, logisticsCan, logisticsField, logisticsScope } from './extra-logistics.policy';
import { logisticsExpressions } from './extra-logistics.query';
import { ExtraLogisticsSalesQuery } from './extra-logistics-sales.query';

type Command={row:number;id:string|null;expectedVersion:number|null;values:ExpenseRow;key:string};
const format='KDOS_EXTRA_LOGISTICS_V1';
const definitions=extraLogisticsFields.filter(field=>field.editable);
const statuses="('DRAFT','AI_RETURNED','AI_FAILED','RETURNED')";
function json(value:unknown,label:string):ExpenseRow[]{let parsed:unknown;try{parsed=JSON.parse(String(value));}catch{throw new BadRequestException(`${label}请填写JSON数组`);}if(!Array.isArray(parsed)||parsed.length>200)throw new BadRequestException(`${label}请填写不超过200项的JSON数组`);return parsed;}
function keys(row:unknown,allowed:string[],label:string):asserts row is ExpenseRow{if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(key=>!allowed.includes(key)))throw new BadRequestException(`${label}字段无效`);}
/** Excel is an authoring adapter only. It never submits AI, signs approvals,
 * changes confirmed responsibility, or imports private files by arbitrary ID. */
@Injectable()
export class ExtraLogisticsSpreadsheet {
  constructor(private readonly app:ExtraLogisticsApplication,private readonly commands:AbnormalExpenseBasicsApplication,private readonly sales:ExtraLogisticsSalesQuery=new ExtraLogisticsSalesQuery()){}
  private fields(mode:string,actor:ExpenseActor){return definitions.filter(field=>mode==='CREATE'?(logisticsField(actor,field.key)||logisticsField(actor,field.key,'update')||!logisticsCan(actor)):logisticsField(actor,field.key)&&logisticsField(actor,field.key,'update'));}
  async template(mode:string,input:ExpenseRow,actor:ExpenseActor){
    if(!['CREATE','UPDATE'].includes(mode))throw new BadRequestException('模板模式无效');if(!['read','create','import'].some(action=>logisticsCan(actor,action)))throw new ForbiddenException('无模板下载权限');
    const fields=this.fields(mode,actor);if(!fields.length)throw new ForbiddenException('无可用模板字段权限');
    const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('额外运杂费');sheet.columns=[{header:'记录ID',key:'id',width:38},{header:'版本',key:'version',width:12},...fields.map(field=>({header:field.label,key:field.key,width:field.type==='structured'?75:28}))];for(const column of sheet.columns)column.numFmt='@';sheet.views=[{state:'frozen',ySplit:1}];
    if(mode==='UPDATE'){
      for(const action of ['read','export','update'])logisticsAssert(actor,action);
      let filter=input.filterGroup;if(typeof filter==='string'){if(filter.length>100000)throw new BadRequestException('筛选条件过长');try{filter=JSON.parse(filter);}catch{throw new BadRequestException('筛选条件无效');}}
      await this.app.transaction(actor,async m=>{
        const params:unknown[]=[actor.tenantId],where=['record.tenant_id=$1',...['read','export','update'].map(action=>logisticsScope(actor,params,action)),`record.status IN ${statuses}`,`record.initiator_id=$${params.push(actor.userId)}::uuid`];
        if(filter)where.push(new SqlFilterCompiler([...extraLogisticsFields,...auditPermissionFields],logisticsExpressions,key=>logisticsField(actor,key),column=>column).compile(filter,params));
        if(input.search){if(typeof input.search!=='string'||input.search.length>500)throw new BadRequestException('搜索条件无效');const term=String(input.search);params.push(`%${term.replace(/[\\%_]/g,'\\$&')}%`);const terms=extraLogisticsFields.filter(field=>['text','number','dictionary','date','datetime'].includes(field.type)&&logisticsField(actor,field.key)&&!field.key.endsWith('_responsibility_count')).map(field=>`${logisticsExpressions[field.key]}::text ILIKE $${params.length}`);for(const field of extraLogisticsFields.filter(field=>field.type==='dictionary'&&logisticsField(actor,field.key))){const values=field.options?.filter(option=>option.label.includes(term)).map(option=>option.value)??[];if(values.length){params.push(values);terms.push(`${logisticsExpressions[field.key]}::text=ANY($${params.length}::text[])`);}}where.push(terms.length?`(${terms.join(' OR ')})`:'false');}
        const sort=input.sortField??'createdAt';if(typeof sort!=='string'||!logisticsExpressions[sort]||!logisticsField(actor,sort)||sort.endsWith('_responsibility_count'))throw new ForbiddenException('无排序字段权限');
        const records:ExpenseRow[]=await m.query(`SELECT record.* FROM extra_logistics_expenses record WHERE ${where.map(clause=>`(${clause})`).join(' AND ')} ORDER BY ${logisticsExpressions[sort]} ${input.sortOrder==='asc'?'ASC':'DESC'},record.id LIMIT 5001`,params);if(records.length>5000)throw new BadRequestException('更新模板超过5000行，请缩小查询范围');
        const catalog=await this.catalog(m,actor);
        for(const record of records){const graph=await this.app.graphIn(m,record),row:ExpenseRow={id:record.id,version:record.version};for(const field of fields)row[field.key]=this.display(field,graph,catalog);sheet.addRow(row);}
      });
    }
    book.addWorksheet('格式版本',{state:'veryHidden'}).addRow([format,LOGISTICS]);book.addWorksheet('填写说明').addRows([
      ['记录ID与版本同时留空为新增，同时有效为更新；仅维护本人草稿或已退回原始信息，导入不会提交AI、确认责任或发起审批。'],
      ['空白不修改；【清空】清除可空字段，数组清为空数组。只读统计、AI、审批、经济责任和自动字段不可导入。'],
      ['部门填写完整组织路径，人员填写登录账号，选项填写中文；产品图号、发生环节、附件名称及两项子表填写JSON数组。'],
      ['涉及责任部门格式：[{"一级责任部门":"公司 / 部门","二级责任部门":null,"责任部门负责人":"登录账号"}]；更新子行保留模板中的行标识；新增子行不填写行标识。'],
      ['涉及责任人员格式：[{"部门行号":1,"责任人员":"登录账号","责任人员岗位":"岗位","职责":"实际职责"}]；部门行号指本单责任部门数组位置，1开始。子表数组替换整项，请保留未删行；移除原子行需要删除权限。'],
      ['附件名称仅保留本单现有私有附件；Excel不上传文件，不允许用文件名绑定其他单据附件；新文件通过页面上传。JSON空数组可移除引用但保留原件。'],
      ['所有行通过预览后才可确认；确认重新验证权限、租户、数据范围、关联、状态和版本，任意行失败整批回滚。公式、链接、重名人员/组织/附件不自动猜测。'],
      [fields.map(field=>`${field.label}：${field.required?'必填':'可空'}${field.options?`（${field.options.map(option=>option.label).join('、')}）`:''}`).join('；')]
    ]);return Buffer.from(await book.xlsx.writeBuffer());
  }
  async preview(buffer:Buffer,actor:ExpenseActor){
    logisticsAssert(actor,'import');assertSpreadsheetNotEncrypted(buffer);if(!buffer.length||buffer.length>20*1024*1024)throw new BadRequestException('文件为空或超过20MB');
    const book=new ExcelJS.Workbook();try{await book.xlsx.load(buffer as never);}catch{throw new BadRequestException('无效Excel文件');}
    if(book.getWorksheet('格式版本')?.getCell('A1').text!==format||book.getWorksheet('格式版本')?.getCell('B1').text!==LOGISTICS)throw new BadRequestException('请下载当前正式导入模板');
    const sheet=book.worksheets[0];if(!sheet||sheet.rowCount>5001||sheet.columnCount>100)throw new BadRequestException('文件必须包含不超过5000行的数据');
    const columns:string[]=[];sheet.getRow(1).eachCell({includeEmpty:true},cell=>{const label=cell.text.trim(),key=label==='记录ID'?'id':label==='版本'?'expectedVersion':definitions.find(field=>field.label===label)?.key;if(!key||columns.includes(key))throw new BadRequestException(`表头无效或重复：${label}`);columns.push(key);});if(!columns.includes('id')||!columns.includes('expectedVersion')||columns.length<3)throw new BadRequestException('请使用正式导入模板');
    const errors:Array<{row:number;reason:string}>=[],commands:Command[]=[],seen=new Set<string>(),hash=createHash('sha256').update(buffer).digest('hex');
    sheet.eachRow((row,index)=>{if(index===1||!row.hasValues)return;const command:Command={row:index,id:null,expectedVersion:null,values:{},key:`xlsx:${LOGISTICS}:${hash}:${index}`};
      columns.forEach((key,column)=>{const cell=row.getCell(column+1);if(cell.value==null||!cell.text.trim())return;if([ExcelJS.ValueType.Error,ExcelJS.ValueType.Formula,ExcelJS.ValueType.Hyperlink,ExcelJS.ValueType.RichText].includes(cell.type)){errors.push({row:index,reason:'请使用明确值，不接受公式、错误或链接'});return;}if(key==='id')command.id=cell.text.trim();else if(key==='expectedVersion')command.expectedVersion=Number(cell.text);else command.values[key]=cell.text==='【清空】'?null:cell.value;});
      if(Boolean(command.id)!==(command.expectedVersion!==null))errors.push({row:index,reason:'记录ID和版本必须同时提供或留空'});if(command.id)try{command.id=expenseUuid(command.id);if(!Number.isInteger(command.expectedVersion)||command.expectedVersion!<1||seen.has(command.id))throw new BadRequestException('记录ID重复或版本无效');seen.add(command.id);}catch(error){errors.push({row:index,reason:(error as Error).message});}commands.push(command);
    });if(!commands.length)throw new BadRequestException('没有可导入数据');
    if(!errors.length)try{await this.app.transaction(actor,async m=>{const catalog=await this.catalog(m,actor);for(const command of commands){try{command.values=await this.resolve(m,command,catalog,actor);await this.execute(m,command,actor);}catch(error){errors.push({row:command.row,reason:this.reason(error)});break;}}throw new ExpensePreviewRollback();});}catch(error){if(!(error instanceof ExpensePreviewRollback))throw error;}
    const result:ExpenseRow={resource:LOGISTICS,total:commands.length,errors};if(!errors.length)result.previewId=await this.app.transaction(actor,async m=>{const [saved]=await m.query('INSERT INTO abnormal_expense_import_previews(tenant_id,actor_id,resource,file_sha256,commands) VALUES($1,$2::uuid,$3,$4,$5::jsonb) RETURNING id',[actor.tenantId,actor.userId,LOGISTICS,hash,JSON.stringify(commands)]);await this.commands.auditIn(m,actor,LOGISTICS,saved.id,'extra_logistics.import_previewed',null,{total:commands.length,fileSha256:hash},'import');return saved.id;});return result;
  }
  async confirm(previewId:string,actor:ExpenseActor){logisticsAssert(actor,'import');return this.app.transaction(actor,async m=>{
    const [preview]=await m.query('SELECT * FROM abnormal_expense_import_previews WHERE tenant_id=$1 AND actor_id=$2::uuid AND id=$3::uuid AND resource=$4 FOR UPDATE',[actor.tenantId,actor.userId,expenseUuid(previewId),LOGISTICS]);if(!preview)throw new NotFoundException('预览不存在或不属于当前用户');if(new Date(preview.expires_at).getTime()<Date.now())throw new ConflictException('预览已过期，请重新上传');if(preview.result)return {...preview.result,repeated:true};
    let created=0,updated=0,repeated=0;for(const command of preview.commands as Command[]){const saved=await this.execute(m,command,actor);if(saved.repeated)repeated++;else if(command.id)updated++;else created++;}const result={created,updated,repeated,total:preview.commands.length};await this.commands.auditIn(m,actor,LOGISTICS,preview.id,'extra_logistics.import_confirmed',null,result,'import');await m.query('UPDATE abnormal_expense_import_previews SET result=$3::jsonb WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,preview.id,JSON.stringify(result)]);return result;
  });}
  private async execute(m:EntityManager,command:Command,actor:ExpenseActor){
    logisticsAssert(actor,'import');logisticsAssert(actor,command.id?'update':'create');if(command.id)for(const action of ['read','import','batch_update','update'])await this.app.rowIn(m,command.id,actor,action);
    const body={...command.values,...(command.id?{expectedVersion:command.expectedVersion}:{})};
    const result=await this.commands.receiptIn(m,actor,command.key,{resource:LOGISTICS,id:command.id,body},()=>this.app.saveIn(m,command.id,body,actor,'import'));await this.app.rowIn(m,result.id,actor,'import');return result;
  }
  private async catalog(m:EntityManager,actor:ExpenseActor){return {units:await this.app.organizationIn(m),users:await m.query('SELECT id,username,enabled FROM users WHERE tenant_id=$1',[actor.tenantId]) as ExpenseRow[],subcategories:await m.query("SELECT id,sub_category name FROM abnormal_expense_categories WHERE tenant_id=$1 AND major_category_code='EXTRA_LOGISTICS' AND deleted_at IS NULL",[actor.tenantId]) as ExpenseRow[],stages:await m.query('SELECT id,stage_name name FROM abnormal_occurrence_stages WHERE tenant_id=$1 AND deleted_at IS NULL',[actor.tenantId]) as ExpenseRow[]};}
  private display(field:TablePermissionFieldDefinition,row:ExpenseRow,catalog:Awaited<ReturnType<ExtraLogisticsSpreadsheet['catalog']>>){
    const value=row[field.key];if(value==null)return '';
    if(field.key==='sales_delivery_id')return row.sales_delivery_label??'';
    if(field.key==='departments')return JSON.stringify(value.map((department:ExpenseRow)=>({'行标识':department.id,'一级责任部门':department.primary_department_name,'二级责任部门':department.secondary_department_name,'责任部门负责人':catalog.users.find(user=>user.id===department.leader_id)?.username??null})));
    if(field.key==='personnel')return JSON.stringify(value.map((person:ExpenseRow)=>({'行标识':person.id,'部门行号':row.departments.findIndex((department:ExpenseRow)=>department.id===person.department_row_id)+1,'责任人员':catalog.users.find(user=>user.id===person.user_id)?.username??null,'责任人员岗位':person.position,'职责':person.duties})));
    if(field.type==='attachment')return JSON.stringify(value.map((file:ExpenseRow)=>file.name));
    if(field.key==='stage_ids')return JSON.stringify(value.map((id:string)=>catalog.stages.find(stage=>stage.id===id)?.name??'已停用或未知环节'));
    if(field.key==='item_codes')return JSON.stringify(value);
    if(field.type==='department')return row[field.key.replace('_id','_name')]??'';
    if(field.key==='subcategory_id')return catalog.subcategories.find(category=>category.id===value)?.name??'';
    if(field.options)return field.options.find(option=>option.value===value)?.label??value;
    return value;
  }
  private async resolve(m:EntityManager,command:Command,catalog:Awaited<ReturnType<ExtraLogisticsSpreadsheet['catalog']>>,actor:ExpenseActor){
    const values:ExpenseRow={},old=command.id?await this.app.graphIn(m,await this.app.rowIn(m,command.id,actor)):null;
    const unit=(raw:unknown)=>{if(raw==null||raw==='')return null;const matches=catalog.units.filter(unit=>unit.pathLabel===raw);if(matches.length!==1)throw new BadRequestException('部门完整路径不存在或不唯一');return matches[0].id;};
    const user=(raw:unknown)=>{if(raw==null||raw==='')return null;const matches=catalog.users.filter(user=>user.username===raw);if(matches.length!==1)throw new BadRequestException('人员登录账号不存在或不唯一');return matches[0].id;};
    for(const [key,raw] of Object.entries(command.values)){
      const field=definitions.find(field=>field.key===key);if(!field)throw new BadRequestException('存在不可写字段');
      if(raw===null){values[key]=field.multiple||field.type==='structured'?[]:null;continue;}
      if(key==='departments'||key==='personnel')continue;
      if(key==='sales_delivery_id')continue;
      if(field.type==='department')values[key]=unit(raw);
      else if(field.type==='attachment'){values[key]=json(raw,field.label).map((name:unknown)=>{if(typeof name!=='string')throw new BadRequestException('附件请填写名称数组');const matches=(old?.[key]??[]).filter((file:ExpenseRow)=>file.name===name);if(matches.length!==1)throw new BadRequestException('附件不属于本单、名称重复或尚未上传，请使用页面管理附件');return {id:matches[0].id,name:matches[0].name};});}
      else if(key==='item_codes'){values[key]=json(raw,field.label);if(values[key].some((value:unknown)=>typeof value!=='string'))throw new BadRequestException('产品图号请填写文本数组');}
      else if(key==='stage_ids')values[key]=json(raw,field.label).map((name:unknown)=>{const matches=catalog.stages.filter(stage=>stage.name===name);if(matches.length!==1)throw new BadRequestException('异常发生环节不存在或不唯一');return matches[0].id;});
      else if(key==='subcategory_id'){const matches=catalog.subcategories.filter(category=>category.name===raw);if(matches.length!==1)throw new BadRequestException('异常二级分类不存在或不唯一');values[key]=matches[0].id;}
      else if(field.options){const options=field.options.filter(option=>option.label===raw);if(options.length!==1)throw new BadRequestException(`${field.label}选项无效`);values[key]=options[0].value;}
      else if(field.type==='date')values[key]=raw instanceof Date?expenseDate(raw.toISOString().slice(0,10),field.label):expenseDate(raw,field.label);
      else if(field.type==='number')values[key]=field.format==='integer'?Number(raw):raw;
      else{if(typeof raw!=='string')throw new BadRequestException(`${field.label}请填写文本`);values[key]=raw;}
    }
    if(command.values.sales_delivery_id!=null){
      const label=command.values.sales_delivery_id;if(typeof label!=='string')throw new BadRequestException('销货单请使用页面显示的完整业务标签');
      values.sales_delivery_id=old?.sales_delivery_id&&label===old.sales_delivery_label?old.sales_delivery_id:await this.sales.resolveLabelIn(m,label,{...old,...values},actor);
    }
    if(command.values.departments!=null)values.departments=json(command.values.departments,'涉及责任部门').map((department,index)=>{keys(department,['行标识','一级责任部门','二级责任部门','责任部门负责人'],'责任部门');return {...(department['行标识']?{id:expenseUuid(department['行标识'])}:{client_key:`xlsx-department-${index}`}),primary_department_id:unit(department['一级责任部门']),secondary_department_id:unit(department['二级责任部门']),leader_id:user(department['责任部门负责人'])};});
    if(command.values.personnel!=null){const departments=values.departments??old?.departments??[];values.personnel=json(command.values.personnel,'涉及责任人员').map(person=>{keys(person,['行标识','部门行号','责任人员','责任人员岗位','职责'],'责任人员');const index=person['部门行号'];if(!Number.isInteger(index)||index<1||index>departments.length)throw new BadRequestException('责任人员的部门行号无效');return {...(person['行标识']?{id:expenseUuid(person['行标识'])}:{}),department_row_id:departments[index-1].id??departments[index-1].client_key,user_id:user(person['责任人员']),position:person['责任人员岗位']??null,duties:person['职责']??null};});}
    return values;
  }
  private reason(error:unknown){return error instanceof BadRequestException||error instanceof ConflictException||error instanceof ForbiddenException||error instanceof NotFoundException?error.message:'导入校验失败，请检查字段及关联记录';}
}

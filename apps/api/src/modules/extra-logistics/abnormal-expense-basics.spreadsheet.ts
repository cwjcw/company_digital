import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import type { EntityManager } from 'typeorm';
import { abnormalDepartmentRoleOptions, auditPermissionFields, type TablePermissionFieldDefinition } from '@kdos/contracts';
import { SqlFilterCompiler } from '../../common/filtering/sql-filter.compiler';
import { assertSpreadsheetNotEncrypted } from '../../spreadsheet-upload';
import { OrganizationDirectoryService } from '../organization-directory/organization-directory.service';
import { AbnormalExpenseBasicsApplication, ExpensePreviewRollback } from './abnormal-expense-basics.application';
import { expenseDate, expenseUuid } from './abnormal-expense-basics.domain';
import { expenseAssert, expenseBasicColumns, expenseBasicDefinition, expenseBasicFields, expenseBasicScope, expenseBasicSearch, expenseCan, expenseField, type ExpenseActor, type ExpenseRow } from './abnormal-expense.policy';
type ImportCommand={row:number;id:string|null;expectedVersion:number|null;values:ExpenseRow;commandKey:string};
const formatVersion='KDOS_ABNORMAL_BASIC_V1';
@Injectable()
export class AbnormalExpenseBasicsSpreadsheet {
  constructor(private readonly app:AbnormalExpenseBasicsApplication,private readonly directory:OrganizationDirectoryService){}
  private writable(code:string){expenseBasicDefinition(code);if(code==='abnormal-cost-orders')throw new ForbiddenException('ERP只读订单不接受Excel写入');}
  private fields(code:string,actor:ExpenseActor,mode:string){return expenseBasicFields(code).filter(f=>f.editable&&(mode==='CREATE'?(expenseField(actor,code,f.key)||expenseField(actor,code,f.key,'update')||!expenseCan(actor,code,'read')):expenseField(actor,code,f.key)&&expenseField(actor,code,f.key,'update')));}
  async template(code:string,mode:string,query:ExpenseRow,actor:ExpenseActor){
    this.writable(code);if(!['CREATE','UPDATE'].includes(mode))throw new BadRequestException('模板模式无效');
    if(typeof query.filterGroup==='string'){
      if(query.filterGroup.length>100000)throw new BadRequestException('筛选条件过长');
      try{query={...query,filterGroup:JSON.parse(query.filterGroup)};}catch{throw new BadRequestException('筛选条件无效');}
    }
    if(!['read','create','import'].some(action=>expenseCan(actor,code,action)))throw new ForbiddenException('无模板下载权限');
    if(mode==='UPDATE')for(const action of ['read','export','update'])expenseAssert(actor,code,action);
    const fields=this.fields(code,actor,mode);if(!fields.length)throw new ForbiddenException('无可用模板字段权限');
    const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet(expenseBasicDefinition(code).label.slice(0,31));
    sheet.columns=[{header:'记录ID',key:'id',width:38},{header:'版本',key:'version',width:12},...fields.map(field=>({header:field.label,key:field.key,width:field.key==='shares'?65:28}))];
    for(const column of sheet.columns)column.numFmt='@';sheet.views=[{state:'frozen',ySplit:1}];
    if(mode==='UPDATE')await this.app.transaction(actor,async m=>{
      const params:unknown[]=[actor.tenantId],clauses=['record.tenant_id=$1',...['read','export','update'].map(action=>expenseBasicScope(actor,code,params,action))];
      const columns=expenseBasicColumns(code),expressions=Object.fromEntries(Object.entries(columns).map(([key,column])=>[key,`record.${column}`]));
      if(query.filterGroup)clauses.push(new SqlFilterCompiler([...expenseBasicFields(code),...auditPermissionFields],expressions,key=>expenseField(actor,code,key)).compile(query.filterGroup,params));
      if(query.search)clauses.push(expenseBasicSearch(code,query.search,actor,params));
      const sort=typeof query.sortField==='string'?query.sortField:'created_at';
      if(sort!=='created_at'&&(!columns[sort]||!expenseField(actor,code,sort)))throw new ForbiddenException('无排序字段读取权限');
      const records:ExpenseRow[]=await m.query(`SELECT record.* FROM ${expenseBasicDefinition(code).table} record WHERE ${clauses.map(c=>`(${c})`).join(' AND ')} ORDER BY record.${columns[sort]??'created_at'} ${query.sortOrder==='asc'?'ASC':'DESC'},record.id LIMIT 5001`,params);
      if(records.length>5000)throw new BadRequestException('更新模板超过5000行，请缩小查询范围');
      const catalog=await this.catalog(m,fields,actor);
      for(const record of records){
        const row:ExpenseRow={id:record.id,version:record.version};
        for(const field of fields){const value=record[field.key];row[field.key]=field.key==='shares'?JSON.stringify((value as ExpenseRow[]).map(s=>({'部门角色':abnormalDepartmentRoleOptions.find(r=>r.value===s.role)?.label??'未知角色','参考比例':s.ratio}))):field.type==='dictionary'?field.options?.find(option=>option.value===value)?.label??value:field.type==='boolean'?value?'是':'否':field.type==='member'?JSON.stringify((Array.isArray(value)?value:value?[value]:[]).map(id=>catalog.users.find(u=>u.id===id)?.username??'已停用或未知人员')):field.type==='department'?catalog.departments.find(d=>d.id===value)?.pathLabel??'':value;}
        sheet.addRow(row);
      }
    });
    const metadata=workbook.addWorksheet('格式版本',{state:'veryHidden'});metadata.addRows([[formatVersion,code]]);
    workbook.addWorksheet('填写说明').addRows([
      ['记录ID及版本同时为空为新增、同时有效为更新，不能只填一项；更新保留原ID及当前版本。模板下载不授予导入或写入权限。'],
      ['空白不修改已有字段；【清空】用于允许为空的字段；必填字段不能清空。金额最多两位小数，比例以0–100填写，最多一位小数，空值不是0。'],
      ['成员填写唯一登录账号的JSON数组；部门填写完整组织路径；选择项填写中文显示值；布尔填写是/否。'],
      ['部门分摊为JSON数组，示例格式：[{"部门角色":"生管部","参考比例":"50.0"},{"部门角色":"责任单位","参考比例":"50.0"}]；均摊的参考比例填null。'],
      ['所有错误阻止整批确认；确认时再次检查权限、数据范围、关联、版本及业务约束。公式、错误单元格、真实身份缺失或重名均拒绝，不猜测映射。'],
      [fields.map(field=>`${field.label}：${field.required?'必填':'可空'}${field.options?`（${field.options.map(o=>o.label).join('、')}）`:''}`).join('；')]
    ]);
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }
  async preview(code:string,buffer:Buffer,actor:ExpenseActor){
    this.writable(code);expenseAssert(actor,code,'import');assertSpreadsheetNotEncrypted(buffer);
    if(!buffer?.length||buffer.length>20*1024*1024)throw new BadRequestException('文件为空或超过20MB');
    const workbook=new ExcelJS.Workbook();try{await workbook.xlsx.load(buffer as never);}catch{throw new BadRequestException('无效Excel文件');}
    const metadata=workbook.getWorksheet('格式版本');
    if(metadata?.getCell('A1').text!==formatVersion||metadata.getCell('B1').text!==code)throw new BadRequestException('请下载当前表格的正式导入模板');
    const sheet=workbook.worksheets[0];if(!sheet||sheet.rowCount>5001||sheet.columnCount>100)throw new BadRequestException('文件必须包含不超过5000行的数据');
    const definitions=expenseBasicFields(code).filter(f=>f.editable),keys:string[]=[];
    sheet.getRow(1).eachCell({includeEmpty:true},cell=>{
      const label=cell.text.trim(),key=label==='记录ID'?'id':label==='版本'?'expectedVersion':definitions.find(f=>f.label===label)?.key;
      if(!key||keys.includes(key))throw new BadRequestException(`表头无效或重复：${label}`);keys.push(key);
    });
    if(!keys.includes('id')||!keys.includes('expectedVersion')||keys.length<3)throw new BadRequestException('请使用正式导入模板');
    const hash=createHash('sha256').update(buffer).digest('hex'),commands:ImportCommand[]=[],errors:Array<{row:number;reason:string}>=[],seen=new Set<string>();
    sheet.eachRow((row,index)=>{
      if(index===1||!row.hasValues)return;
      const command:ImportCommand={row:index,id:null,expectedVersion:null,values:{},commandKey:`xlsx:${code}:${hash}:${index}`};
      keys.forEach((key,column)=>{
        const cell=row.getCell(column+1);if(cell.value==null||cell.text.trim()==='')return;
        if([ExcelJS.ValueType.Error,ExcelJS.ValueType.Formula,ExcelJS.ValueType.Hyperlink,ExcelJS.ValueType.RichText].includes(cell.type)){errors.push({row:index,reason:'请使用明确单元格值，不接受公式、错误值或链接'});return;}
        if(key==='id')command.id=cell.text.trim();else if(key==='expectedVersion')command.expectedVersion=Number(cell.text);else command.values[key]=cell.text==='【清空】'?null:cell.value;
      });
      if(Boolean(command.id)!==(command.expectedVersion!==null))errors.push({row:index,reason:'记录ID和版本必须同时提供或留空'});
      if(command.id){try{command.id=expenseUuid(command.id);if(!Number.isInteger(command.expectedVersion)||command.expectedVersion!<1||seen.has(command.id))throw new BadRequestException('记录ID重复或版本无效');seen.add(command.id);}catch(error){errors.push({row:index,reason:(error as Error).message});}}
      commands.push(command);
    });
    if(!commands.length)throw new BadRequestException('没有可导入数据');
    if(!errors.length){
      try{await this.app.transaction(actor,async m=>{
        const catalog=await this.catalog(m,definitions,actor);
        for(const command of commands){try{command.values=this.resolve(command.values,definitions,catalog);await this.execute(m,code,command,actor);}catch(error){errors.push({row:command.row,reason:this.reason(error)});break;}}
        if(!errors.length&&code==='incident-severity-levels')try{await this.app.validateSeverityIn(m,actor);}catch(error){errors.push({row:0,reason:this.reason(error)});}
        throw new ExpensePreviewRollback();
      });}catch(error){if(!(error instanceof ExpensePreviewRollback))throw error;}
    }
    const result:ExpenseRow={resource:code,total:commands.length,errors};
    if(!errors.length)result.previewId=await this.app.transaction(actor,async m=>{
      const [saved]=await m.query('INSERT INTO abnormal_expense_import_previews(tenant_id,actor_id,resource,file_sha256,commands) VALUES($1,$2::uuid,$3,$4,$5::jsonb) RETURNING id',[actor.tenantId,actor.userId,code,hash,JSON.stringify(commands)]);
      await this.app.auditIn(m,actor,code,saved.id,'abnormal.basic.import_previewed',null,{total:commands.length,fileSha256:hash},'import');return saved.id;
    });
    return result;
  }
  async confirm(code:string,previewId:string,actor:ExpenseActor){
    this.writable(code);expenseAssert(actor,code,'import');return this.app.transaction(actor,async m=>{
      const [preview]=await m.query('SELECT * FROM abnormal_expense_import_previews WHERE tenant_id=$1 AND actor_id=$2::uuid AND id=$3::uuid AND resource=$4 FOR UPDATE',[actor.tenantId,actor.userId,expenseUuid(previewId),code]);
      if(!preview)throw new NotFoundException('预览不存在或不属于当前用户');if(new Date(preview.expires_at).getTime()<Date.now())throw new ConflictException('预览已过期，请重新上传');
      if(preview.result)return {...preview.result,repeated:true};
      let created=0,updated=0,repeated=0;
      for(const command of preview.commands as ImportCommand[]){const saved=await this.execute(m,code,command,actor);if(saved.repeated)repeated++;else if(command.id)updated++;else created++;}
      if(code==='incident-severity-levels')await this.app.validateSeverityIn(m,actor);
      const result={created,updated,repeated,total:preview.commands.length};await this.app.auditIn(m,actor,code,preview.id,'abnormal.basic.import_confirmed',null,result,'import');
      await m.query('UPDATE abnormal_expense_import_previews SET result=$3::jsonb WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,preview.id,JSON.stringify(result)]);return result;
    });
  }
  private async execute(m:EntityManager,code:string,command:ImportCommand,actor:ExpenseActor){
    expenseAssert(actor,code,'import');
    if(command.id){for(const action of ['read','import','batch_update']){expenseAssert(actor,code,action);await this.app.rowIn(m,code,command.id,action,actor);}}
    const body={...command.values,...(command.id?{expectedVersion:command.expectedVersion}:{})};
    const result=await this.app.receiptIn(m,actor,command.commandKey,{code,id:command.id,body},()=>this.app.saveIn(m,code,command.id,body,actor,{deferSeverityValidation:true,source:'import'}));
    await this.app.rowIn(m,code,result.id,'import',actor);return result;
  }
  private async catalog(m:EntityManager,fields:TablePermissionFieldDefinition[],actor:ExpenseActor){
    const users:ExpenseRow[]=fields.some(f=>f.type==='member')?await m.query('SELECT id,username,enabled FROM users WHERE tenant_id=$1',[actor.tenantId]):[];
    const departments=fields.some(f=>f.type==='department')?await this.directory.listEnabled():[];return {users,departments};
  }
  private resolve(input:ExpenseRow,fields:TablePermissionFieldDefinition[],catalog:{users:ExpenseRow[];departments:Array<{id:string;pathLabel:string}>}){
    const values:ExpenseRow={};
    for(const [key,raw] of Object.entries(input)){
      const field=fields.find(f=>f.key===key)!;if(raw===null){values[key]=null;continue;}
      if(field.type==='boolean'){if(![true,false,'是','否'].includes(raw))throw new BadRequestException(`${field.label}请填写是/否`);values[key]=raw===true||raw==='是';}
      else if(field.type==='dictionary'){
        const options=field.options?.filter(option=>option.label===String(raw))??[];if(options.length!==1)throw new BadRequestException(`${field.label}选项无效`);values[key]=options[0].value;
      }else if(field.type==='member'){
        let names:unknown;try{names=JSON.parse(String(raw));}catch{throw new BadRequestException('成员请填写登录账号JSON数组');}
        if(!Array.isArray(names)||names.length>200||names.some(name=>typeof name!=='string'))throw new BadRequestException('成员格式无效');
        values[key]=names.map(name=>{const matches=catalog.users.filter(u=>u.username===name&&u.enabled);if(matches.length!==1)throw new BadRequestException('成员不存在、已停用或不唯一');return matches[0].id;});
      }else if(field.type==='department'){
        const matches=catalog.departments.filter(d=>d.pathLabel===String(raw));if(matches.length!==1)throw new BadRequestException('部门完整路径不存在或不唯一');values[key]=matches[0].id;
      }else if(field.type==='date')values[key]=raw instanceof Date?expenseDate(raw.toISOString().slice(0,10),field.label):expenseDate(raw,field.label);
      else if(key==='shares'){
        let shares:unknown;try{shares=JSON.parse(String(raw));}catch{throw new BadRequestException('部门角色及比例请填写JSON数组');}
        if(!Array.isArray(shares)||shares.length>30)throw new BadRequestException('部门角色及比例格式无效');
        values[key]=shares.map(s=>{if(!s||typeof s!=='object'||Object.keys(s).some(k=>!['部门角色','参考比例'].includes(k)))throw new BadRequestException('部门分摊表头无效');const role=abnormalDepartmentRoleOptions.find(r=>r.label===s['部门角色']);if(!role)throw new BadRequestException('部门角色不存在');return {role:role.value,ratio:s['参考比例']};});
      }else if(field.type==='number')values[key]=field.format==='integer'?Number(raw):raw;
      else{if(typeof raw!=='string')throw new BadRequestException(`${field.label}请填写文本`);values[key]=raw;}
    }
    return values;
  }
  private reason(error:unknown){return error instanceof BadRequestException||error instanceof ForbiddenException||error instanceof ConflictException||error instanceof NotFoundException?error.message:'导入校验失败，请检查字段与关联数据';}
}

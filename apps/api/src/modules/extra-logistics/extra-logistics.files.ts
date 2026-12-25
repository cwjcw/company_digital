import { classifiedDetail } from './classified.query';
import { taskAccess } from './classified.application';
import { canAppeal } from './classified.domain';
import { archiveField, archiveCopySource, archiveScope } from './extra-logistics-archive.query';
import { approvalAssert, approvalField, approvalScope } from './extra-logistics-approval.policy';
import { approvalRecordSource } from './extra-logistics-approval.source';
import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import sharp from 'sharp';
import { OBJECT_STORAGE, type ObjectStorage } from '../../storage/object-storage';
import { assertSpreadsheetNotEncrypted } from '../../spreadsheet-upload';
import { knowledgeOfficeArchive } from '../knowledge/knowledge.file';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import { ExtraLogisticsApplication } from './extra-logistics.application';
import { expenseText, expenseUuid } from './abnormal-expense-basics.domain';
import type { ExpenseActor, ExpenseRow } from './abnormal-expense.policy';
import { LOGISTICS, logisticsCan, logisticsField } from './extra-logistics.policy';

export const logisticsFileFields={PRODUCT:'product_files',EVIDENCE:'evidence_files',SOP:'sop_files'} as const;
export type LogisticsFilePurpose=keyof typeof logisticsFileFields;
const types:Record<string,string>={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',txt:'text/plain',csv:'text/csv'};
/** Evidence/SOP bytes stay unchanged. Only oversized product pictures may be
 * compressed; the original name and the actual stored format remain explicit. */
export async function logisticsFile(file:Express.Multer.File|undefined,purpose:LogisticsFilePurpose){
  if(!file?.buffer?.length||file.buffer.length>20*1024*1024)throw new BadRequestException('请选择20MB以内的非空附件');
  const originalName=expenseText(file.originalname,'文件名',255,true)!.replace(/[/\\]/g,'_').split('').map(char=>char.charCodeAt(0)<32?'_':char).join(''),extension=originalName.split('.').pop()?.toLowerCase()??'';
  let name=originalName,body=file.buffer,contentType=types[extension],compressed=false;
  if(!contentType)throw new BadRequestException('支持PNG/JPEG/WebP图片、PDF、DOCX、XLSX、TXT及CSV附件');
  if(extension==='xlsx')assertSpreadsheetNotEncrypted(body);
  if(contentType.startsWith('image/')){
    const expected=extension==='jpg'||extension==='jpeg'?'jpeg':extension;
    try{const metadata=await sharp(body,{limitInputPixels:40_000_000}).metadata();if(metadata.format!==expected||!metadata.width||!metadata.height||metadata.pages&&metadata.pages>1)throw Error();await sharp(body,{limitInputPixels:40_000_000}).stats();}
    catch{throw new BadRequestException('图片格式与扩展名不一致、文件损坏或尺寸过大');}
    if(purpose==='PRODUCT'&&body.length>10*1024*1024){
      try{body=await sharp(body,{limitInputPixels:40_000_000}).rotate().resize({width:2400,height:2400,fit:'inside',withoutEnlargement:true}).webp({quality:85}).toBuffer();name=originalName.replace(/\.[^.]+$/,'.webp');contentType='image/webp';compressed=true;}
      catch{throw new BadRequestException('图片自动压缩失败，请手工压缩后再上传');}
    }
  }else if(['docx','xlsx'].includes(extension)){
    if(!body.subarray(0,4).equals(Buffer.from([0x50,0x4b,3,4])))throw new BadRequestException('附件格式与扩展名不一致');
    await knowledgeOfficeArchive(body,extension as 'docx'|'xlsx');
  }else if(extension==='pdf'){
    if(body.subarray(0,5).toString()!=='%PDF-'||!body.subarray(Math.max(0,body.length-2048)).includes(Buffer.from('%%EOF')))throw new BadRequestException('PDF格式不一致或文件损坏');
  }else{
    try{new TextDecoder('utf-8',{fatal:true}).decode(body);if(body.includes(0))throw Error();}catch{throw new BadRequestException('文本附件须为有效UTF-8文件');}
  }
  if(purpose==='PRODUCT'&&body.length>10*1024*1024)throw new BadRequestException('产品附件最终存储不能超过10MB；非图片请手工压缩后上传');
  return {body,name,originalName,contentType,compressed,sha256:createHash('sha256').update(body).digest('hex')};
}
@Injectable()
export class ExtraLogisticsFiles {
  constructor(private readonly app:ExtraLogisticsApplication,private readonly commands:AbnormalExpenseBasicsApplication,@Inject(OBJECT_STORAGE) private readonly storage:ObjectStorage){}
  private field(purpose:string):string{if(!Object.hasOwn(logisticsFileFields,purpose))throw new BadRequestException('附件用途无效');return logisticsFileFields[purpose as LogisticsFilePurpose];}
  async upload(file:Express.Multer.File|undefined,purpose:string,actor:ExpenseActor,taskId?:string){
    const field=this.field(purpose),mayCreate=logisticsCan(actor,'create');
    if(taskId){
      taskAccess(actor);taskAccess(actor,true);
      await this.app.transaction(actor,async m=>{
        const [task]=await m.query(`SELECT task.* FROM classified_tasks task
          JOIN classified_expenses root ON root.tenant_id=task.tenant_id AND root.id=task.root_id
          LEFT JOIN abnormal_expense_test_batches batch ON batch.tenant_id=root.tenant_id AND batch.id=root.test_batch_id
          WHERE task.tenant_id=$1 AND task.id=$2 AND ((root.test_batch_id IS NULL AND task.assignee_id=$3) OR
            ($4::boolean AND root.test_batch_id IS NOT NULL AND batch.status='OPEN'))`,
          [actor.tenantId,expenseUuid(taskId),actor.userId,actor.abnormalExpenseTestMode===true]);
        if(!task||!(purpose==='SOP'&&task.kind==='DEPARTMENT'&&task.status==='PENDING'||purpose==='SOP'&&task.kind==='PERSONAL'&&['MANUAL','REJUDGE'].includes(task.status)||purpose==='EVIDENCE'&&canAppeal(task,actor.userId!,new Date())))throw new ForbiddenException('任务无附件权限');
      });
    }else if(!(mayCreate||logisticsCan(actor,'update'))||!(logisticsField(actor,field,'update')||mayCreate&&(logisticsField(actor,field)||!logisticsCan(actor))))throw new ForbiddenException('无附件上传权限');
    const value=await logisticsFile(file,purpose as LogisticsFilePurpose),id=uuidv7();
    // Authenticate before writing object bytes, then recheck inside the command.
    await this.app.transaction(actor,async()=>undefined);
    const stored=await this.storage.put({key:`abnormal-expense/${id}`,body:value.body,contentType:value.contentType,visibility:'private'});
    try{return await this.app.transaction(actor,async m=>{
      await m.query('INSERT INTO extra_logistics_attachments(id,tenant_id,object_key,name,mime_type,size,sha256,purpose,original_name,compressed,created_by) VALUES($1::uuid,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::uuid)',[id,actor.tenantId,stored.key,value.name,value.contentType,value.body.length,value.sha256,purpose,value.originalName,value.compressed,actor.userId]);
      await this.commands.auditIn(m,actor,LOGISTICS,null,'extra_logistics.attachment_uploaded',null,{id,name:value.name,size:value.body.length,purpose,compressed:value.compressed});
      return {id,name:value.name,size:value.body.length,compressed:value.compressed,extractionStatus:'PENDING'};
    });}catch(error){await this.storage.delete(stored.key).catch(()=>undefined);throw error;}
  }
  async download(id:string,actor:ExpenseActor,taskId?:string,archiveCopyId?:string,classifiedId?:string){
    if(classifiedId){
      const detail=await classifiedDetail(this.commands,classifiedId,actor);
      const files=[...detail.application.product_files,...detail.application.evidence_files,...detail.tasks.flatMap((task:ExpenseRow)=>[...(task.payload.files??[]),...(task.payload.sopFiles??[])])];
      if(!files.some(f=>f.id===id))throw new ForbiddenException('无此附件访问权限');
    }
    const file:ExpenseRow=await this.app.transaction(actor,async m=>{
      const [record]=await m.query('SELECT * FROM extra_logistics_attachments WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,expenseUuid(id,'附件')]);
      if(!record)throw new NotFoundException('附件不存在或无权访问');const field=this.field(record.purpose);
      if(record.classified_id||classifiedId){
        if(!classifiedId||record.classified_id!==classifiedId)throw new ForbiddenException('无此附件访问权限');
        return record;
      }
      if(archiveCopyId){const params:unknown[]=[actor.tenantId,expenseUuid(archiveCopyId,'归档抄送')],scope=archiveScope(actor,params);const [copy]=await m.query(`SELECT record.expense_id,record.business_snapshot FROM ${archiveCopySource} record WHERE record.tenant_id=$1 AND record.id=$2::uuid AND (${scope})`,params);if(!copy||copy.expense_id!==record.expense_id||!archiveField(actor,field)||!copy.business_snapshot[field]?.some((item:ExpenseRow)=>item.id===record.id))throw new ForbiddenException('归档抄送无此私有附件访问权限');return record;}
      if(taskId){
        approvalAssert(actor);if(!approvalField(actor,field))throw new ForbiddenException('无审批附件字段读取权限');
        const params:unknown[]=[actor.tenantId,expenseUuid(taskId,'审批任务')],scope=approvalScope(actor,params),[task]=await m.query(`SELECT record.expense_id,record.business_snapshot FROM ${approvalRecordSource} record WHERE record.tenant_id=$1 AND record.id=$2::uuid AND (${scope})`,params);
        if(!task||task.expense_id!==record.expense_id||!Array.isArray(task.business_snapshot[field])||!task.business_snapshot[field].some((file:ExpenseRow)=>file.id===id))throw new NotFoundException('附件不属于获权审批快照');
        return record;
      }
      if(!logisticsField(actor,field))throw new ForbiddenException('无此附件字段读取权限');
      if(record.expense_id){const expense=await this.app.rowIn(m,record.expense_id,actor);if(!expense[field].some((f:ExpenseRow)=>f.id===id))throw new NotFoundException('附件已从当前单据移除');}
      else if(record.created_by!==actor.userId||!['read','create','update'].some(action=>logisticsCan(actor,action)))throw new ForbiddenException('无附件访问权限');
      return record;
    });
    const stored=await this.storage.get(file.object_key);if(!stored)throw new NotFoundException('附件文件不存在');
    if(createHash('sha256').update(stored.body).digest('hex')!==file.sha256)throw new BadRequestException('附件校验失败，请联系管理员');
    return {name:file.name,contentType:file.mime_type,body:stored.body};
  }
}

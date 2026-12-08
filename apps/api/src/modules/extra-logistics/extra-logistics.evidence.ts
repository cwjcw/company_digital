import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import { DataSource } from 'typeorm';
import { v7 as uuidv7 } from 'uuid';
import type { ObjectStorage } from '../../storage/object-storage';
import { knowledgeOfficeArchive } from '../knowledge/knowledge.file';

type EvidenceResult={status:'READ'|'UNAVAILABLE'|'FAILED';text:string|null;error:string|null};
export type EvidenceCommand=(executable:string,args:string[],options:{timeout:number;cwd:string})=>Promise<string>;
const execute=promisify(execFile);
const command:EvidenceCommand=async(executable,args,options)=>{
  const result=await execute(executable,args,{cwd:options.cwd,timeout:options.timeout,killSignal:'SIGKILL',maxBuffer:1024*1024,encoding:'utf8',env:{PATH:process.env.PATH,LANG:'C.UTF-8',TMPDIR:options.cwd}});return result.stdout;
};
class EvidenceUnavailable extends Error {}
const bounded=(text:string)=>{if(text.length>100000)throw new EvidenceUnavailable('EVIDENCE_TEXT_TOO_LARGE');if(!text.trim())throw new EvidenceUnavailable('EVIDENCE_NO_READABLE_TEXT');return text.trim();};
/** Runs in the existing isolated document worker. No network, model calls,
 * macros or source writes; failures remain explicit evidence states. */
export async function extractLogisticsEvidence(body:Buffer,mime:string,run:EvidenceCommand=command):Promise<EvidenceResult>{
  let scratch:string|undefined;
  try{
    if(!body.length||body.length>20*1024*1024)throw new EvidenceUnavailable('EVIDENCE_SIZE_INVALID');
    if(mime==='text/plain'||mime==='text/csv')return {status:'READ',text:bounded(new TextDecoder('utf-8',{fatal:true}).decode(body)),error:null};
    if(mime.includes('wordprocessingml')){await knowledgeOfficeArchive(body,'docx');const result=await mammoth.extractRawText({buffer:body});return {status:'READ',text:bounded(result.value),error:null};}
    if(mime.includes('spreadsheetml')){
      await knowledgeOfficeArchive(body,'xlsx');const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(body as never);const lines:string[]=[];let characters=0;
      for(const sheet of workbook.worksheets){lines.push(`工作表：${sheet.name}`);if(sheet.rowCount>5000||sheet.columnCount>100)throw new EvidenceUnavailable('EVIDENCE_SPREADSHEET_TOO_LARGE');sheet.eachRow(row=>{const cells:string[]=[];row.eachCell({includeEmpty:true},cell=>cells.push(cell.text));const line=cells.join(' | ');characters+=line.length;if(characters>100000)throw new EvidenceUnavailable('EVIDENCE_TEXT_TOO_LARGE');lines.push(line);});}
      return {status:'READ',text:bounded(lines.join('\n')),error:null};
    }
    if(mime!=='application/pdf'&&!['image/png','image/jpeg','image/webp'].includes(mime))throw new EvidenceUnavailable('EVIDENCE_FORMAT_UNSUPPORTED');
    scratch=await fs.mkdtemp(path.join(os.tmpdir(),'kdos-expense-evidence-'));const input=path.join(scratch,mime==='application/pdf'?'source.pdf':'source.image');await fs.writeFile(input,body,{mode:0o600});
    const deadline=Date.now()+120000;
    const invoke=(executable:string,args:string[])=>{const remaining=deadline-Date.now();if(remaining<=0)throw new EvidenceUnavailable('EVIDENCE_EXTRACTION_TIMEOUT');return run(executable,args,{cwd:scratch!,timeout:Math.min(remaining,30000)});};
    if(mime.startsWith('image/'))return {status:'READ',text:bounded(await invoke('tesseract',[input,'stdout','-l','chi_sim+eng','--psm','3'])),error:null};
    const info=await invoke('pdfinfo',[input]),pages=Number(/^Pages:\s*(\d+)/m.exec(info)?.[1]);
    if(/^Encrypted:\s*yes/im.test(info))throw new EvidenceUnavailable('EVIDENCE_PDF_ENCRYPTED');
    if(!Number.isInteger(pages)||pages<1||pages>20)throw new EvidenceUnavailable('EVIDENCE_PDF_PAGE_LIMIT');
    const texts:string[]=[];
    for(let page=1;page<=pages;page++){
      let text=await invoke('pdftotext',['-f',String(page),'-l',String(page),'-layout','-enc','UTF-8',input,'-']);
      if(text.replace(/\s/g,'').length<50){
        const prefix=path.join(scratch,`page-${page}`);
        const ocr=async(size:string)=>{await invoke('pdftoppm',['-f',String(page),'-l',String(page),'-singlefile','-scale-to',size,'-png',input,prefix]);return invoke('tesseract',[prefix+'.png','stdout','-l','chi_sim+eng','--psm','3']);};
        text=await ocr('2400');
        // Large type on short scanned pages can be discarded as graphics at
        // the larger scale. Retry sparsely recognized pages under the SAME
        // deadline, preserving the fuller extraction rather than just its tail.
        if(text.replace(/\s/g,'').length<50){const alternate=await ocr('1200');if(alternate.replace(/\s/g,'').length>text.replace(/\s/g,'').length)text=alternate;}
      }
      if(!text.trim())throw new EvidenceUnavailable('EVIDENCE_PDF_UNREADABLE_PAGE');texts.push(`第${page}页\n${text.trim()}`);bounded(texts.join('\n\n'));
    }
    return {status:'READ',text:bounded(texts.join('\n\n')),error:null};
  }catch(error){return {status:error instanceof EvidenceUnavailable?'UNAVAILABLE':'FAILED',text:null,error:error instanceof EvidenceUnavailable?error.message:(error as NodeJS.ErrnoException)?.code==='ENOENT'?'EVIDENCE_TOOL_UNAVAILABLE':'EVIDENCE_EXTRACTION_FAILED'};}
  finally{if(scratch)await fs.rm(scratch,{recursive:true,force:true});}
}

/** A second transactional job type in the existing document-worker loop,
 * protected by tenant and expiring leases rather than a new scheduler. */
export class ExtraLogisticsEvidenceJobs {
  constructor(private readonly db:DataSource,private readonly storage:ObjectStorage){}
  async processNext(tenant:string,extract=extractLogisticsEvidence){
    const lease=uuidv7();
    const file=await this.db.transaction(async m=>{
      await m.query("SELECT set_config('app.tenant_id',$1,true)",[tenant]);
      await m.query("UPDATE extra_logistics_attachments SET extraction_status='FAILED',extraction_error='EVIDENCE_LEASE_EXPIRED',extraction_lease_token=NULL,extraction_lease_until=NULL WHERE tenant_id=$1 AND extraction_status='PENDING' AND extraction_attempts>=3 AND extraction_lease_until<=now()",[tenant]);
      const [next]=await m.query("SELECT * FROM extra_logistics_attachments WHERE tenant_id=$1 AND extraction_status='PENDING' AND extraction_attempts<3 AND (extraction_lease_until IS NULL OR extraction_lease_until<=now()) ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED",[tenant]);
      if(!next)return null;await m.query("UPDATE extra_logistics_attachments SET extraction_attempts=extraction_attempts+1,extraction_lease_token=$3::uuid,extraction_lease_until=now()+interval '4 minutes' WHERE tenant_id=$1 AND id=$2::uuid",[tenant,next.id,lease]);return next;
    });
    if(!file)return false;
    let result:EvidenceResult;
    try{const object=await this.storage.get(file.object_key);if(!object||createHash('sha256').update(object.body).digest('hex')!==file.sha256)result={status:'FAILED',text:null,error:'EVIDENCE_SOURCE_INTEGRITY_FAILED'};else result=await extract(object.body,file.mime_type);}
    catch{result={status:'FAILED',text:null,error:'EVIDENCE_SOURCE_UNAVAILABLE'};}
    await this.db.transaction(async m=>{await m.query("SELECT set_config('app.tenant_id',$1,true)",[tenant]);await m.query("UPDATE extra_logistics_attachments SET extraction_status=$4,extracted_text=$5,extraction_error=$6,extracted_at=now(),extraction_lease_token=NULL,extraction_lease_until=NULL WHERE tenant_id=$1 AND id=$2::uuid AND extraction_status='PENDING' AND extraction_lease_token=$3::uuid AND extraction_lease_until>now()",[tenant,file.id,lease,result.status,result.text,result.error]);});return true;
  }
}

import fs from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { extractLogisticsEvidence, type EvidenceCommand } from './extra-logistics.evidence';
describe('expense evidence extraction boundary',()=>{
  it('extracts original UTF-8 text and real spreadsheet cells without model or network access',async()=>{
    expect(await extractLogisticsEvidence(Buffer.from('合成中文职责及事实'),'text/plain')).toEqual({status:'READ',text:'合成中文职责及事实',error:null});
    const workbook=new ExcelJS.Workbook();workbook.addWorksheet('合成证据').addRows([['职责','实际执行'],['生管跟进','合成记录']]);
    const result=await extractLogisticsEvidence(Buffer.from(await workbook.xlsx.writeBuffer()),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(result.status).toBe('READ');expect(result.text).toContain('职责 | 实际执行');expect(result.text).toContain('生管跟进 | 合成记录');
  });
  it('reads PDF pages individually and uses real OCR command paths for scanned pages, then removes its private scratch directory',async()=>{
    const run=jest.fn<ReturnType<EvidenceCommand>,Parameters<EvidenceCommand>>().mockImplementation(async(executable,args,options)=>{
      expect(options.timeout).toBeGreaterThan(0);expect(options.timeout).toBeLessThanOrEqual(30000);
      if(executable==='pdfinfo')return 'Pages: 2\nEncrypted: no\n';
      if(executable==='pdftotext')return args[1]==='1'?'合成可靠文字层事实'.repeat(15):'';
      if(executable==='pdftoppm')return '';
      if(executable==='tesseract'){expect(args).toContain('chi_sim+eng');return '第二页合成扫描件正文'.repeat(8);}
      throw new Error('unexpected command');
    });
    const result=await extractLogisticsEvidence(Buffer.from('%PDF-synthetic'),'application/pdf',run);expect(result.status).toBe('READ');expect(result.text).toContain('第1页');expect(result.text).toContain('第二页合成扫描件正文');
    expect(run.mock.calls.filter(([executable])=>executable==='tesseract')).toHaveLength(1);await expect(fs.stat(run.mock.calls[0][2].cwd)).rejects.toMatchObject({code:'ENOENT'});
  });
  it('retries a sparsely recognized scanned page at a smaller scale within the same deadline',async()=>{
    let calls=0;const sizes:string[]=[];
    const result=await extractLogisticsEvidence(Buffer.from('%PDF-synthetic'),'application/pdf',async(executable,args)=>{
      if(executable==='pdfinfo')return 'Pages: 1\nEncrypted: no';
      if(executable==='pdftotext')return '';
      if(executable==='pdftoppm'){sizes.push(args[args.indexOf('-scale-to')+1]);return '';}
      if(executable==='tesseract')return ++calls===1?'仅识别末行':'合成完整标题、历史责任总次数12、该类责任次数5和包装破损证据';
      throw new Error('unexpected command');
    });
    expect(sizes).toEqual(['2400','1200']);expect(result.status).toBe('READ');expect(result.text).toContain('合成完整标题');
  });
  it('never marks an unreadable, encrypted, oversized or failed attachment as read',async()=>{
    expect(await extractLogisticsEvidence(Buffer.from(''),'text/plain')).toMatchObject({status:'UNAVAILABLE',text:null});
    expect(await extractLogisticsEvidence(Buffer.from('a'.repeat(100001)),'text/plain')).toMatchObject({status:'UNAVAILABLE',error:'EVIDENCE_TEXT_TOO_LARGE'});
    expect(await extractLogisticsEvidence(Buffer.from('%PDF-synthetic'),'application/pdf',async()=> 'Pages: 30\nEncrypted: no')).toMatchObject({status:'UNAVAILABLE',error:'EVIDENCE_PDF_PAGE_LIMIT'});
    expect(await extractLogisticsEvidence(Buffer.from('%PDF-synthetic'),'application/pdf',async()=> 'Pages: 1\nEncrypted: yes')).toMatchObject({status:'UNAVAILABLE',error:'EVIDENCE_PDF_ENCRYPTED'});
    const failed=await extractLogisticsEvidence(Buffer.from('synthetic-image'),'image/png',async()=>{throw new Error('untrusted stderr must never leak');});expect(failed).toEqual({status:'FAILED',text:null,error:'EVIDENCE_EXTRACTION_FAILED'});
  });
});

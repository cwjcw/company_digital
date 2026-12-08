import sharp from 'sharp';
import ExcelJS from 'exceljs';
import { logisticsFile } from './extra-logistics.files';
const file=(name:string,buffer:Buffer)=>({originalname:name,buffer,mimetype:'application/octet-stream'} as Express.Multer.File);
describe('extra logistics protected attachment formats',()=>{
  it('preserves evidence/SOP bytes and recognizes their real format',async()=>{
    const image=await sharp({create:{width:2,height:2,channels:3,background:'white'}}).png().toBuffer();
    const evidence=await logisticsFile(file('聊天证据.png',image),'EVIDENCE');expect(evidence.body.equals(image)).toBe(true);expect(evidence.compressed).toBe(false);expect(evidence.contentType).toBe('image/png');
    const sop=Buffer.from('原始制度正文');expect((await logisticsFile(file('制度.txt',sop),'SOP')).body.equals(sop)).toBe(true);
    await expect(logisticsFile(file('伪装.jpg',image),'EVIDENCE')).rejects.toMatchObject({status:400});
  });
  it('accepts the real office archive and detects spreadsheet encryption before parsing',async()=>{
    const workbook=new ExcelJS.Workbook();workbook.addWorksheet('证据').addRows([['业务字段'],['合成内容']]);
    expect((await logisticsFile(file('证据.xlsx',Buffer.from(await workbook.xlsx.writeBuffer())),'EVIDENCE')).compressed).toBe(false);
    await expect(logisticsFile(file('证据.xlsx',Buffer.from([0x88,0x7d,0x1c,0])),'EVIDENCE')).rejects.toThrow('该文件被加密,请解密后再导入.');
  });
  it('enforces final product size while retaining larger non-product source bytes',async()=>{
    const content=Buffer.alloc(10*1024*1024+1,0x61);
    await expect(logisticsFile(file('产品说明.txt',content),'PRODUCT')).rejects.toThrow('最终存储不能超过10MB');
    expect((await logisticsFile(file('证据.txt',content),'EVIDENCE')).body.length).toBe(content.length);
    await expect(logisticsFile(file('证据.txt',Buffer.alloc(20*1024*1024+1,0x61)),'EVIDENCE')).rejects.toMatchObject({status:400});
  });
  it('rejects malformed PDFs, non-UTF8 text and executable or mismatched archives',async()=>{
    await expect(logisticsFile(file('文档.pdf',Buffer.from('%PDF-1.7\n损坏')),'SOP')).rejects.toMatchObject({status:400});
    await expect(logisticsFile(file('文档.txt',Buffer.from([0xff,0x00])),'SOP')).rejects.toMatchObject({status:400});
    await expect(logisticsFile(file('文档.docx',Buffer.from('假DOCX')),'SOP')).rejects.toMatchObject({status:400});
    await expect(logisticsFile(file('文档.exe',Buffer.from('可执行')),'SOP')).rejects.toMatchObject({status:400});
  });
});

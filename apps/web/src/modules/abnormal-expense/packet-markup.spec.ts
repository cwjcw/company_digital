import {describe,expect,it} from 'vitest';
import {packetHtml,packetBody,type Packet} from './packet-markup';
describe('expense print',()=>{
  const doc:Packet={number:'示例',printedAt:'',printedBy:'核对人',flag:'测试单 · 不得扣款',revision:1,basis:'预估',status:'待处理',settlement:false,
    sections:['申请','部门'].map(title=>({title,status:'待核',number:title+'01',fields:[['意见','<img src=x onerror=alert(1)>']]}))};
  it('escapes user values, includes every stage and keeps denial on paper',()=>{
    const src=packetHtml(packetBody(doc,'2026-12-15'),true);
    expect(src).toContain('部门01');expect(src).toContain('申请01');
    expect(src).toContain('不得扣款');expect(src).not.toContain('<img');expect(src).toContain('&lt;img');
  });
  it('labels continuation pages using a safe case number only',()=>{
    const html=(number:string)=>packetHtml(packetBody({...doc,number},''),true);
    expect(html('YCWL20261203001')).toContain('@page case_YCWL20261203001');
    expect(html('a"></style><script>alert(1)</script>')).not.toContain('<script>');
    expect(html('a">')).not.toContain('@page case_');
  });
  it('prints an individual stage with case number and status',()=>{
    const src=packetBody(doc,'2026-12-15',1);
    expect(src).not.toContain('申请01');expect(src).toContain('部门01');expect(src).toContain('示例');
  });
});

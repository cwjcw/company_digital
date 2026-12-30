import {validPreviewItem} from './preview-relay';

const legacy={x:1,kind:'',fee:'',fact:'仓库门分批发出'};
const context={stage:'仓库交接',event:'延误',quantity:1,discovered:'2026-06-12',shipped:null,itemCount:1,loss:'216.00',estimated:'216'};
const wire=(v:object)=>JSON.parse(JSON.stringify(v));
it('accepts legacy requests and both application and department advice over JSON',()=>{
  for(const advice of [true,false])expect(validPreviewItem(wire(legacy),advice)).toBe(true);
  expect(validPreviewItem(wire({...legacy,context}),true)).toBe(true);
  expect(validPreviewItem(wire({...legacy,kind:'交期原因',context:{...context,quantity:undefined,discovered:null,shipped:'2026-06-01'}}),true)).toBe(true);
  expect(validPreviewItem(wire({...legacy,context}),false)).toBe(false);
  expect(validPreviewItem(wire({...legacy,context,other:'x'}),true)).toBe(false);
});
it.each([{stage:'非法'},{event:'未列值'},{quantity:-1},{quantity:2.5},{itemCount:201},{loss:'0'},{estimated:'foo'},
  {discovered:'2026-02-30'},{shipped:'2026-06-01T00:00'},{extra:'prompt'},{fact:'abc'},{stage:['待核']}])('rejects unapproved context %j',bad=>{
  expect(validPreviewItem(wire({...legacy,context:{...context,...bad}}),true)).toBe(false);
});
it('keeps rejecting non-text, URL and malformed payloads',()=>{
  for(const v of [{context:null},{context:[]},{context:{}},{fact:42},{kind:'https://example.org'},{x:0.2}])
    expect(validPreviewItem(wire({...legacy,context,...v}),true)).toBe(false);
});

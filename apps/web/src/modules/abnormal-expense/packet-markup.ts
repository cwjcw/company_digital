export type PaperSection={title:string;number:string;status:string;fields:[string,string][]};
export type Packet={flag:string;number:string;status:string;revision:number;basis:string;sections:PaperSection[];settlement:boolean;printedAt:string;printedBy:string};
const esc=(s:string)=>String(s??'—').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const sheet=`
*{box-sizing:border-box}body{font:14px/1.62 "Microsoft YaHei",sans-serif;color:#172932;margin:0;background:#e9eff1}
article{background:#fff;width:min(100%,192mm);padding:9mm;margin:10px auto 20px;box-shadow:0 4px 15px #1232;overflow-wrap:anywhere}
h1{font-size:24px;margin:14px 0 4px;line-height:1.4}h2{font-size:17px;margin:18px 0 7px;padding-top:7px;border-top:2px solid #24575c}
header,footer{display:flex;flex-wrap:wrap;gap:6px 18px;align-items:baseline;justify-content:space-between}
header{color:#1c515c;font-size:13px;font-weight:600}em{color:#893405;font-style:normal;border:1px solid;padding:2px 8px}
small{font-size:12px;font-weight:400;color:#475e69}footer{border-top:1px solid #9aabad;margin-top:24px;padding-top:10px;color:#566b75;font-size:12px}
p{white-space:pre-wrap;margin:0;min-width:0;line-height:1.66}b{display:block;font-size:12px;color:#465e68;margin-bottom:3px}
table{border-collapse:collapse;table-layout:fixed;width:100%}td{padding:7px 10px;vertical-align:top;border:1px solid #bfcdd0;overflow-wrap:anywhere;width:50%}
.meta{color:#526b75;display:flex;gap:6px 16px;flex-wrap:wrap;font-size:12px}.sign{border:1px solid #a1b6b8;margin-top:20px;padding:16px 12px;line-height:3}
@page{size:A4 portrait;margin:15mm 13mm 16mm;@bottom-right{content:counter(page)" / "counter(pages);font:9pt sans-serif;color:#526b75}}
@media print{body{background:white;font-size:10pt}article{width:auto;margin:0;padding:0;box-shadow:none;break-after:page}article:last-child{break-after:auto}
h1,h2,header,.meta{break-after:avoid}tr,.sign,footer,section:last-of-type{break-inside:avoid}section:last-of-type{break-after:avoid}p{orphans:2;widows:2;display:inline;line-height:1.52}td{padding:6px 9px}b{display:inline;margin-right:12px}h2{margin:12px 0 5px;font-size:12pt}footer{margin-top:12px}}
`;

// All business values are plain text, even when the source contains HTML or spreadsheet formula prefixes.
function sectionMarkup(s:PaperSection){
  const render=(field:[string,string],wide=false)=>'<td'+(wide?' colspan="2"':'')+'><b>'+esc(field[0])+'</b><p>'+esc(field[1])+'</p></td>';
  const long=(field:[string,string])=>String(field[1]).length>23||String(field[1]).includes('\n');
  let table='';
  for(let i=0;i<s.fields.length;i++){
    const a=s.fields[i]!,b=s.fields[i+1];
    if(!long(a)&&b&&!long(b)){table+='<tr>'+render(a)+render(b)+'</tr>';i++}
    else table+='<tr>'+render(a,true)+'</tr>';
  }
  return '<section><h2>'+esc(s.title)+'　<small>'+esc(s.number)+' · '+esc(s.status)+'</small></h2><table><tbody>'+table+'</tbody></table></section>';
}
export function packetBody(doc:Packet,printedAt:string,focus=-1){
  const parts=focus<0?doc.sections:[doc.sections[focus]!];
  const sign=doc.settlement&&parts.some(s=>s.title==='财务及人力核对单');
  const page=/^[A-Za-z0-9_-]{1,50}$/.test(doc.number)?' style="page:case_'+doc.number+'"':'';
  return '<article'+page+'><header>凯南数字化工作台　/　异常费用<em>'+esc(doc.flag)+'</em></header>'+
    '<h1>'+esc(focus<0?'异常费用过程单':parts[0]!.title)+'</h1><div class="meta"><span>'+esc(doc.number)+' · 第 '+esc(String(doc.revision))+' 版</span><span>'+esc(doc.status)+'</span><span>金额口径　'+esc(doc.basis)+'</span></div>'+
    '<div class="meta"><span>打印时间　'+esc(printedAt)+'</span><span>打印人　'+esc(doc.printedBy)+'</span><span>打印范围　已选 '+parts.length+' 份</span></div>'+
    parts.map(sectionMarkup).join('')+
    (sign?'<div class="sign">财务复核 __________________　人力复核 __________________<br>执行期间 __________________　核对日期 __________________<br>请核对原审批、本人身份、上限、分期与既执行金额。空岗保留，无自动扣款。</div>':'')+
    '<footer><span>'+esc(doc.number)+'</span><span>'+esc(doc.flag)+'</span></footer></article>';
}
export function packetHtml(content:string,restricted:boolean){
  const stamp=restricted?'@page{@bottom-left{content:"仅供核查 · 不得扣款";font:9pt sans-serif;color:#73391c}}':'';
  const pages=Array.from(content.matchAll(/<article style="page:case_([A-Za-z0-9_-]{1,50})">/g),m=>
    '@page case_'+m[1]+'{@top-right{content:"'+m[1]+'";font:9pt sans-serif;color:#455d65}}').join('');
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;"><title>异常费用过程单</title><style>'+sheet+stamp+pages+'</style></head><body>'+content+'</body></html>';
}

import {useRef,useState} from 'react';
import {App,Button,Modal,Select,Space} from 'antd';
import {api} from '../../api';
import {formatPrintDateTime} from '../../shared/table-print-document';
import {packetBody,packetHtml,type Packet} from './packet-markup';

export function ExpenseProcess({id,revision,canPrint}:{id:string;revision:number;canPrint:boolean}){
  const [doc,setDoc]=useState<Packet>(),[focus,select]=useState(-1),[busy,setBusy]=useState(false),[ready,setReady]=useState(false);
  const frame=useRef<HTMLIFrameElement>(null),{message}=App.useApp();
  const request=async(print=false)=>{
    if(busy)return;
    setBusy(true);
    try{
      const current=await api<Packet>('/abnormal-expense/classified/'+encodeURIComponent(id)+'/packet',{cache:'no-store'});
      const same=(p:Packet)=>JSON.stringify({...p,printedAt:null});
      if(current.revision!==revision)throw Error('单据版本已变化，请刷新详情');
      if(print&&doc&&same(doc)===same(current)&&ready&&frame.current?.contentWindow){
        frame.current.contentWindow.print();
      }else{
        if(print)message.warning('单据已变化，请核对更新后的预览');
        select(-1);setReady(false);setDoc(current);
      }
    }catch(e){setDoc(undefined);message.error(e instanceof Error?e.message:'无法读取过程单')}
    finally{setBusy(false)}
  };
  if(!canPrint)return null;
  return <><Button loading={busy} onClick={()=>void request()}>打印过程单</Button>
    <Modal open={!!doc} width={920} destroyOnHidden centered title="过程单打印预览" onCancel={()=>setDoc(undefined)} footer={
      <Space wrap><Button onClick={()=>setDoc(undefined)}>关闭</Button>
      <Button type="primary" disabled={!ready} loading={busy} onClick={()=>void request(true)}>打印 / 另存 PDF</Button></Space>}>
      {doc&&<>
        <Select aria-label="打印范围" style={{width:'100%',marginBottom:10}} value={focus} onChange={(v)=>{if(v!==focus){setReady(false);select(v)}}}
          options={[{label:'全部过程单（'+doc.sections.length+' 份）',value:-1},...doc.sections.map((s,i)=>({label:s.title+' · '+s.number,value:i}))]}/>
        <iframe ref={frame} title="过程单预览" sandbox="allow-same-origin allow-modals" style={{border:0,width:'100%',height:'62vh'}}
          onLoad={()=>setReady(true)} srcDoc={packetHtml(packetBody(doc,formatPrintDateTime(doc.printedAt),focus),!doc.settlement)}/>
      </>}
    </Modal></>;
}

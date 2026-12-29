import { useEffect,useRef,useState } from 'react';
import type { SelectProps } from 'antd';
import { ReadableSelect } from '../../shared/ReadableSelect';
import { api } from '../../api';
type Choice={value:string;label:string;shippingOn?:string|null};
export function LogisticsSalesSelect({customerCode,orderNumber,itemCodes,currentLabel,originalDocument,onSelected,...props}:SelectProps&{customerCode?:string;orderNumber?:string;itemCodes:string[];currentLabel?:string;originalDocument?:string;onSelected:(value?:string,shippingOn?:string|null)=>void}){
  const [options,setOptions]=useState<Choice[]>([]),[search,setSearch]=useState(''),[page,setPage]=useState(1),[more,setMore]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState(false),[incomplete,setIncomplete]=useState<string[]>([]);
  const touched=useRef(false);
  const {onChange,value:current}=props;
  const handlers=useRef({onChange,onSelected,current});
  useEffect(()=>{handlers.current={onChange,onSelected,current};},[onChange,onSelected,current]);
  const itemsKey=JSON.stringify(itemCodes);
  useEffect(()=>{touched.current=false;setOptions([]);setSearch('');setPage(1);setMore(false);setIncomplete([]);},[customerCode,orderNumber,itemsKey]);
  useEffect(()=>{
    if(!customerCode||!orderNumber||!itemCodes.length)return;
    const abort=new AbortController(),timer=setTimeout(()=>{
      setLoading(true);setError(false);const query=new URLSearchParams({customerCode,orderNumber,itemCodes:itemsKey,search,page:String(page)});
      void api<{options:Choice[];hasMore:boolean;incompleteSources:string[]}>(`/abnormal-expense/extra-logistics/sales-options?${query}`,{signal:abort.signal}).then(result=>{
        if(abort.signal.aborted)return;
        const matches=result.options.filter(o=>originalDocument&&o.label.split('｜')[0]===originalDocument);
        if(!search&&page===1&&itemCodes.length===1&&!result.hasMore&&!result.incompleteSources.length&&matches.length===1&&!touched.current&&!handlers.current.current){
          touched.current=true;
          handlers.current.onChange?.(matches[0]!.value,matches[0]);
          handlers.current.onSelected(matches[0]!.value,matches[0]!.shippingOn);
        }
        setOptions(previous=>page===1?result.options:[...previous,...result.options.filter(option=>!previous.some(old=>old.value===option.value))]);setMore(result.hasMore);setIncomplete(result.incompleteSources);
      }).catch(()=>{if(!abort.signal.aborted){setError(true);setMore(false);}}).finally(()=>{if(!abort.signal.aborted)setLoading(false);});
    },250);return()=>{clearTimeout(timer);abort.abort();};
  },[customerCode,orderNumber,itemsKey,itemCodes.length,search,page,originalDocument]);
  const choices=props.value&&!options.some(option=>option.value===props.value)?[...options,{value:props.value,label:currentLabel??'已保存销货关联'}]:options;
  return <ReadableSelect {...props} allowClear showSearch filterOption={false} loading={loading} options={choices}
    onChange={(value,option)=>{touched.current=true;props.onChange?.(value,option);const selected=Array.isArray(option)?option[0]:option;onSelected(value,selected?.shippingOn as string|null|undefined);}}
    onSearch={value=>{setSearch(value);setPage(1);}} onPopupScroll={event=>{const element=event.currentTarget;if(more&&!loading&&element.scrollTop+element.clientHeight>=element.scrollHeight-24)setPage(value=>value+1);}}
    notFoundContent={loading?'正在加载…':error?'候选读取失败，请重新搜索':'无获权且已核验的匹配销货'}
    popupRender={menu=><>{menu}{incomplete.length>0&&<div role="status">{incomplete.join('、')}暂未完成当前核验，候选可能不完整。</div>}{error&&<div role="alert">销货候选读取失败，请重新搜索。</div>}</>}/>;
}

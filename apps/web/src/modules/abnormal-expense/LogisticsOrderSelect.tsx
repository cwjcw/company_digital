import { virtualExpense,virtualLabels } from '@kdos/contracts';
import { useEffect, useMemo, useState } from 'react';
import type { SelectProps } from 'antd';
import { ReadableSelect } from '../../shared/ReadableSelect';
import { api } from '../../api';
type Choice={value:string;label:string};
export function LogisticsOrderSelect({kind,customerCode,orderNumber,allowVirtual,...props}:SelectProps&{allowVirtual?:boolean;kind:'customers'|'orders'|'items';customerCode?:string;orderNumber?:string}){
  const [search,setSearch]=useState(''),[page,setPage]=useState(1),[choices,setChoices]=useState<Choice[]>([]),[more,setMore]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState(false);
  useEffect(()=>{setSearch('');setPage(1);setChoices([]);setMore(false);},[kind,customerCode,orderNumber]);
  useEffect(()=>{
    if(kind!=='customers'&&!customerCode||kind==='items'&&!orderNumber)return;
    const abort=new AbortController(),timer=setTimeout(()=>{
      setLoading(true);setError(false);const query=new URLSearchParams({kind,search,page:String(page),...(customerCode?{customerCode}:{}),...(orderNumber?{orderNumber}:{})});
      void api<{options:Choice[];hasMore:boolean}>(`/abnormal-expense/extra-logistics/order-options?${query}`,{signal:abort.signal}).then(result=>{
        if(abort.signal.aborted)return;setChoices(old=>page===1?result.options:[...old,...result.options.filter(option=>!old.some(p=>p.value===option.value))]);setMore(result.hasMore);
      }).catch(()=>{if(!abort.signal.aborted){setError(true);setMore(false);}}).finally(()=>{if(!abort.signal.aborted)setLoading(false);});
    },250);return()=>{clearTimeout(timer);abort.abort();};
  },[kind,customerCode,orderNumber,search,page]);
  const options=useMemo(()=>{const selected=(Array.isArray(props.value)?props.value:props.value?[props.value]:[]) as string[];return [...(allowVirtual?[{value:virtualExpense[kind],label:virtualLabels[kind]}]:[]),...choices,...selected.filter(value=>(!allowVirtual||value!==virtualExpense[kind])&&!choices.some(option=>option.value===value)).map(value=>({value,label:value}))];},[choices,props.value,allowVirtual,kind]);
  return <ReadableSelect {...props} options={options} filterOption={false} loading={loading} onSearch={term=>{setSearch(term);setPage(1);}} onPopupScroll={event=>{const element=event.currentTarget;if(more&&!loading&&element.scrollTop+element.clientHeight>=element.scrollHeight-24)setPage(value=>value+1);}} notFoundContent={loading?'正在加载…':error?'加载失败，请重新搜索':'无匹配记录'} popupRender={menu=><>{menu}{more&&<div>继续搜索或向下滚动加载更多</div>}{error&&<div role="alert">候选加载失败，请重新搜索</div>}</>}/>;
}

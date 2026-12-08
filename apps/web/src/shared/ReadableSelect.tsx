import {Select,Tooltip,type SelectProps} from 'antd';
import './ReadableSelect.css';
const completeText=(text:unknown)=><Tooltip title={String(text??'')} trigger={['hover','focus']} getPopupContainer={()=>document.body}><span tabIndex={0} className="kdos-readable-select-label">{String(text??'')}</span></Tooltip>;
/** Local wrapper only; KDOS global Select styling remains scoped to its owners. */
export function ReadableSelect(props:SelectProps){return <Select showSearch optionFilterProp="label" popupMatchSelectWidth={false} styles={{popup:{root:{maxWidth:'min(680px, calc(100vw - 32px))'}}}} getPopupContainer={()=>document.body} optionRender={option=>completeText(option.label)} labelRender={option=>completeText(option.label??option.value)} {...props}/>;}

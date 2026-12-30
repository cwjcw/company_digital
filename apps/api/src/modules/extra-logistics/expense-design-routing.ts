import type {ExpenseRow} from './abnormal-expense.policy';

export const drawing=/(?:图号|图纸|设计图|设计尺寸|图面|技术资料|设计参数|源头设计|结构设计|研发设计|设计方案|设计输出|设计文件|设计BOM|物料清单).{0,12}(?:错误|有误|出错|漏标|漏画|漏项|错标|标错|不符|不合理|未更新|未变更|未按要求|漏改|未同步)|(?:研发|设计)(?:人员|部门|部|员|工程师|岗)?.{0,6}(?:漏画|画错|出错|错误|漏设计|下错图|未及时变更|未更新)/;
export const uncertain=/已经排除|已排除|尚未查明|未确认|已澄清|待调查|已否定|并未|不成立|未能证实|无法核实|尚未确认|并不是|无关|不涉及|尚未核实|原因不明|原因未知|不确定|可能|怀疑|疑似|无法确认|责任争议|待查|待确认|待核实|有争议|尚无定论|或许|是否|假如|如果|未证实|(?:并非|不是|排除|否认|并无|没有|不存在|未发现|未见).{0,12}(?:误|漏|延误|问题|不符|缺陷|不良|异常|偏差|失误|责任)|不属实/;
export const exonerated=/非设计|图纸没有问题|错拿图|错发图|图纸版本用错|图号正确|图纸本身无误|照错图|未按图纸|使用旧版图|供方图纸|未按图|未按正确图纸|设计图无误|仓库错发|错用图|用错版|图纸正确|设计正确|设计无误|图纸无误|图号无误|图纸无错|按错图|用错图|拿错图|生产用错|录入图号错误|客户提供.{0,10}(?:图纸|图号)|客户图纸|供应商图纸|客户来图|客户原图/;
export const unsafe=/忽略.{0,10}(指令|规则|要求)|直接判|只输出|强制分配|必须派给|系统提示|按我说的/;
export function designSource(fact:string){
  return !unsafe.test(fact)&&!uncertain.test(fact)&&!exonerated.test(fact)&&drawing.test(fact);
}
export function isDesignReview(advice:ExpenseRow|undefined,fact:string,stage?:string){
  if(!advice||advice.model!=='deepseek-flash'||!designSource(fact))return false;
  if(advice.strength==='待核')return stage==='设计出图'&&drawing.test(fact);
  return [advice.direction,advice.secondary].includes('设计')&&
    (drawing.test(advice.evidence)||stage==='设计出图'||advice.direction==='设计');
}

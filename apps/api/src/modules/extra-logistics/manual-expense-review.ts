import {createHash,randomUUID} from 'node:crypto';
import type {ExpenseActor as Actor,ExpenseRow as Row} from './abnormal-expense.policy';
import type {PreviewInput} from './classified.preview';

// The browser receives an opaque reference only. Submitting never starts a model call.
type Entry={key:string;expires:number;row:unknown;at:string};
function fingerprint(actor:Actor,body:Row,input:PreviewInput){
  return createHash('sha256').update(JSON.stringify([actor.tenantId,actor.userId,!!actor.abnormalExpenseTestMode,
    body.customer_code,body.order_number,body.item_codes,body.sales_delivery_id??null,body.reason?.trim(),
    String(body.shop_name??'').trim(),String(body.intake?.impact??'').trim(),input])).digest('hex');
}
export class ManualReviewBook {
  private entries=new Map<string,Entry>();
  save(actor:Actor,body:Row,input:PreviewInput,row:unknown,at:string){
    const now=Date.now();
    for(const [id,entry] of this.entries)if(entry.expires<=now)this.entries.delete(id);
    if(this.entries.size>=1024)this.entries.delete(this.entries.keys().next().value!);
    const id=randomUUID();
    this.entries.set(id,{key:fingerprint(actor,body,input),expires:now+30*60*1000,row,at});
    return id;
  }
  get(actor:Actor,body:Row,input:PreviewInput){
    if(typeof body.manualReview!=='string')return;
    const entry=this.entries.get(body.manualReview);
    if(!entry||entry.expires<=Date.now()||entry.key!==fingerprint(actor,body,input))return;
    return {row:entry.row,at:entry.at};
  }
}

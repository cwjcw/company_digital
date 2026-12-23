import { scaled } from '@kdos/contracts';
import { AiCallError } from '../../integrations/ai/ai-model.client';
import type { ExpenseRow as Row } from './abnormal-expense.policy';

// Capture the source token before any Number rounding. Older engines without
// JSON.parse context keep the original value, so strict checks still apply.
export function decodeClassified(json:string){
  const tokens=new WeakMap<object,Map<string,string>>();
  const content=JSON.parse(json,function(this:object,key:string,value:unknown,context?:{source?:string}){
    if((key==='natureClause'||key==='ratio')&&typeof value==='number'&&context?.source){
      const fields=tokens.get(this)??new Map<string,string>();
      fields.set(key,context.source);tokens.set(this,fields);
    }
    return value;
  });
  const normalizedFields:string[]=[];
  if(content?.review===false){
    if(tokens.get(content)?.get('natureClause')==='5'){
      content.natureClause='5';normalizedFields.push('natureClause');
    }
    if(Array.isArray(content.posts)&&content.posts.length===6){
      content.posts.forEach((post:unknown,i:number)=>{
        if(!post||typeof post!=='object')return;
        const ratio=tokens.get(post)?.get('ratio');
        if(ratio!==undefined&&/^(?:0|[1-9][0-9]?|100)$/.test(ratio)){
          (post as Row).ratio=ratio;normalizedFields.push('posts['+i+'].ratio');
        }
      });
    }
  }
  return {content,normalizedFields};
}

export class InvalidJudgment extends AiCallError {
  constructor(readonly field:string,readonly issue:string){
    super('AI_INVALID_OUTPUT',true);
  }
}
export function verify(value:unknown,field:string,issue:string):asserts value{
  if(!value)throw new InvalidJudgment(field,issue);
}
export function fields(row:Row,path:string,allowed:string[]){
  verify(row&&typeof row==='object'&&!Array.isArray(row),path,'OBJECT');
  verify(Object.keys(row).every(key=>allowed.includes(key)),path,'EXTRA_FIELD');
}

export function postRatio(value:unknown,path:string){
  verify(typeof value==='string',path,'DECIMAL_STRING');
  try{return scaled(value,2);}catch{throw new InvalidJudgment(path,'DECIMAL_FORMAT');}
}

/** Never promote business facts, role labels or untrusted quotes to system instructions. */
export function fixedSlots(e:Row){
  const findings=e.sources.map((s:Row)=>({id:s.id,role:s.role,clause:s.rule.policy_clause}));
  const posts=e.posts.map((p:Row)=>({id:p.id,active:p.active,reference:p.ratio}));
  return {findings,posts};
}

// Paths and expected types are supplied only by the validator. Never include field values.
export function failureTypes(row:unknown,error:InvalidJudgment){
  const expected:Record<string,string>={
    BOOLEAN:'boolean',OBJECT:'object',SOURCE_COVERAGE:'array',SOURCE_REQUIRED:'array',
    SOURCE_COUNT:'array',SIX_POSTS:'array',SUM_100:'array',ALLOCATION_CHECK:'array',
    EXTRA_FIELD:'object',A_ONLY:'absent'
  };
  let field=row;
  if(error.field!=='result'&&!(error.field==='review'&&error.issue==='EXTRA_FIELD')){
    for(const key of error.field.match(/[a-zA-Z0-9_]+/g)??[]){
      field=field&&typeof field==='object'&&Object.hasOwn(field,key)?(field as Row)[key]:undefined;
    }
  }
  return {expected:expected[error.issue]??'string',actual:Array.isArray(field)?'array':field===null?'null':typeof field};
}

import { Injectable } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import path from 'node:path';
import type { CanonicalSalesDeliveryLine } from '@kdos/canonical-model';
import { canonicalSalesDelivery, salesDeliverySources, type SalesDeliverySource } from './sales-delivery.facts';
export type SalesDeliveryRead={records:CanonicalSalesDeliveryLine[];sourceDigest:string;since:string;capturedAt:string;tableCounts:Record<string,number>};
@Injectable()
export class SalesDeliveryReader {
  async read(source:SalesDeliverySource,since='2026-01-01'):Promise<SalesDeliveryRead>{
    for(let attempt=0;attempt<2;attempt++)try{return await this.once(source,since);}catch(error){if(attempt===1)throw Error(error instanceof Error&&/^SALES_DELIVERY_[A-Z_]+$/.test(error.message)?error.message:'SALES_DELIVERY_SOURCE_READ_FAILED');}
    throw Error('SALES_DELIVERY_SOURCE_READ_FAILED');
  }
  private async once(source:SalesDeliverySource,since:string):Promise<SalesDeliveryRead>{
    if(!Object.hasOwn(salesDeliverySources,source)||!/^\d{4}-\d{2}-\d{2}$/.test(since)||since<'2000-01-01')throw Error('SALES_DELIVERY_INVALID_SOURCE_RANGE');
    const child=spawn(process.env.RD_E10_PYTHON??'/data/automation/code/work/basci/basic_code/.venv/bin/python',[path.resolve(process.cwd(),'../../data-operations/sales-deliveries/reader.py')],{env:{...process.env,PYTHONPATH:process.env.RD_BASIC_CODE_ROOT??'/data/automation/code/work/basci/basic_code'},stdio:['pipe','pipe','pipe']});
    let sourceError:string|undefined;const closed=new Promise<number|null>(resolve=>{child.once('error',()=>resolve(-1));child.once('close',resolve);}),timer=setTimeout(()=>child.kill('SIGKILL'),240000);
    child.stderr.on('data',(chunk:Buffer)=>{const value=chunk.toString().trim();if(/^SALES_DELIVERY_SOURCE_[A-Z_]{1,60}$/.test(value))sourceError=value;});child.stdin.on('error',()=>undefined);child.stdin.end(JSON.stringify({source,since}));
    let begin=false,end:Record<string,any>|undefined,bytes=0;const records:CanonicalSalesDeliveryLine[]=[],identities=new Set<string>();
    try{
      for await(const line of createInterface({input:child.stdout,crlfDelay:Infinity})){
        bytes+=Buffer.byteLength(line);if(bytes>250_000_000||line.length>5_000_000||end)throw Error('SALES_DELIVERY_PROTOCOL_INVALID');const entry=JSON.parse(line);
        if(entry.type==='begin'&&!begin&&entry.source===source&&entry.since===since&&entry.database===salesDeliverySources[source].database)begin=true;
        else if(entry.type==='page'&&begin&&Array.isArray(entry.records)&&entry.records.length<=1000){for(const raw of entry.records){const value=canonicalSalesDelivery(source,raw),id=value.sourceTable+'|'+value.sourceLineId;if(identities.has(id))throw Error('SALES_DELIVERY_DUPLICATE_SOURCE_ID');identities.add(id);records.push(value);}if(records.length>200000)throw Error('SALES_DELIVERY_SOURCE_LIMIT');}
        else if(entry.type==='end'&&begin&&entry.source===source&&entry.database===salesDeliverySources[source].database&&entry.since===since&&entry.verified===true&&entry.scanned===records.length&&/^[0-9a-f]{64}$/.test(entry.digest)&&entry.tableCounts&&Object.values(entry.tableCounts).every(count=>Number.isInteger(count)&&Number(count)>=0)&&Object.values(entry.tableCounts).reduce<number>((sum,count)=>sum+Number(count),0)===records.length)end=entry;
        else throw Error('SALES_DELIVERY_PROTOCOL_INVALID');
      }
      if(await closed!==0||!begin||!end)throw Error(sourceError??'SALES_DELIVERY_SOURCE_INCOMPLETE');return {records,sourceDigest:end.digest,since,capturedAt:new Date().toISOString(),tableCounts:end.tableCounts};
    }finally{clearTimeout(timer);child.kill('SIGKILL');await closed;}
  }
}

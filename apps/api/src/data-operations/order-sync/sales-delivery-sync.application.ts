import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { CanonicalSalesDeliveryLine } from '@kdos/canonical-model';
import { SalesDeliveryReader } from '../../integrations/sales-deliveries/sales-delivery.reader';
import { salesDeliverySources, validatedSalesDelivery, type SalesDeliverySource } from '../../integrations/sales-deliveries/sales-delivery.facts';
import { OrderSyncApplicationService } from './order-sync.application.service';
import { OrderSyncRepository } from './order-sync.repository';
import { SalesDeliverySyncRepository } from './sales-delivery-sync.repository';
import type { RawStagingRecord, SyncActor } from './order-sync.types';

/** Verified ERP adapter -> canonical facts -> existing staging Commands ->
 * source-isolated projection consumer. No scheduler or public SQL capability. */
@Injectable()
export class SalesDeliverySyncApplication {
  constructor(private readonly reader: SalesDeliveryReader,
    private readonly gate: SalesDeliverySyncRepository,
    private readonly sync: OrderSyncApplicationService,
    private readonly runs: OrderSyncRepository) {}

  async refresh(source: SalesDeliverySource, actor: SyncActor, since = '2026-01-01') {
    actor={...actor,source:'SYSTEM'};
    if (!Object.hasOwn(salesDeliverySources,source) || !/^\d{4}-\d{2}-\d{2}$/.test(since)
      || !Number.isFinite(Date.parse(since+'T00:00:00Z')) || new Date(since+'T00:00:00Z').toISOString().slice(0,10)!==since
      || since < '2000-01-01' || since > new Date().toISOString().slice(0,10)) throw Error('SALES_DELIVERY_INVALID_SOURCE_RANGE');
    const sourceKey = 'sales-delivery-'+source;
    const requestedSince=since;
    const result = await this.gate.withSourceGate(source, async () => {
      since=await this.gate.requiredSince(requestedSince);
      // Only this source's gate owner can retire an interrupted old run. A new
      // verified capture is required; stale page cursors are never resumed.
      const previous = await this.runs.latestRunningRun(sourceKey);
      if (previous) await this.sync.fail(previous.id,sourceKey,'SALES_DELIVERY_INTERRUPTED_CAPTURE',0,actor);
      const config = salesDeliverySources[source];
      const started = await this.sync.start({sourceKey,sourceSystem:config.system,sourceDatabase:config.database,
        sourceAccountName:config.label+'销货',runType:'COMPENSATION',fieldMapping:{businessDate:'documentOn',modifiedAt:'modifiedAt',
          primaryKey:['sourceSystem','sourceDatabase','sourceTable','sourceLineId'],since,verification:'TWO_IDENTICAL_BOUNDED_PASSES_V1'}},actor);
      const runId = started.run.id;
      try {
        const capture = await this.reader.read(source,since);
        // Validate the complete capture before the first mutation or absence
        // reconciliation, including adapters replaced by a different caller.
        const identities = new Set<string>();
        const facts = capture.records.map(input => {
          const fact = validatedSalesDelivery(input), identity = fact.sourceTable+'|'+fact.sourceLineId;
          if (fact.sourceKey!==source || !fact.sourcePresent || fact.documentOn<since || identities.has(identity)) throw Error('SALES_DELIVERY_CAPTURE_INVALID');
          identities.add(identity); return fact;
        });
        if (capture.since!==since || !/^[0-9a-f]{64}$/.test(capture.sourceDigest) || facts.length>200000
          || Object.values(capture.tableCounts).reduce((sum,value)=>sum+value,0)!==facts.length) throw Error('SALES_DELIVERY_CAPTURE_INVALID');
        const missing = await this.gate.missingFromRange(source,since,facts);
        const tables = new Map<string,CanonicalSalesDeliveryLine[]>();
        for (const fact of [...facts,...missing]) {const rows=tables.get(fact.sourceTable)??[];rows.push(fact);tables.set(fact.sourceTable,rows);}
        let batches = 0;
        for (const [table,rows] of tables) for (let offset=0;offset<rows.length;offset+=1000) {
          const records = rows.slice(offset,offset+1000).map(fact=>this.rawRecord(fact));
          await this.sync.commit({sourceKey,runId,phase:'INITIALIZATION',stream:'verified-'+table,sourceTable:table,
            batchNumber:++batches,idempotencyKey:`sales-delivery:${runId}:${batches}`,batchFull:records.length===1000,durationMs:0,records},actor);
        }
        const metrics = {scanned:facts.length,missingFromRange:missing.length,batches,sourceDigest:capture.sourceDigest,
          tableCounts:capture.tableCounts,since,requestedSince,capturedAt:capture.capturedAt,verified:true};
        await this.sync.complete(runId,sourceKey,metrics,actor);
        return {runId,source,...metrics};
      } catch (error) {
        const message = error instanceof Error && /^SALES_DELIVERY_[A-Z_]+$/.test(error.message) ? error.message : 'SALES_DELIVERY_SYNC_FAILED';
        await this.sync.fail(runId,sourceKey,message,0,actor);
        throw Error(message);
      }
    });
    // Gate is released only after source completion. Shared projection locks
    // reject partial runs. An interrupted projection is replayed by its lease.
    let projected = 0;
    for (let batch=0;batch<250;batch++) {
      const page = await this.sync.projectFormalBatch(`sales-deliveries-${source}-v1`,actor);
      projected += page.processed;
      if (!page.processed) return {...result,projected,projectionDrained:true};
    }
    throw Error('SALES_DELIVERY_PROJECTION_BACKLOG');
  }

  private rawRecord(fact: CanonicalSalesDeliveryLine): RawStagingRecord {
    return {sourceSystem:fact.sourceSystem,sourceDatabase:fact.sourceDatabase,sourceTable:fact.sourceTable,sourceId:fact.sourceLineId,
      recordType:'SALES_DELIVERY_LINE',sourceOrderId:fact.sourceOrderId,sourceOrderLineId:fact.sourceOrderLineId,
      orderNumber:fact.orderNumber,businessDate:fact.documentOn,modifiedAt:fact.modifiedAt,customerCode:fact.customerCode,
      customerName:fact.customerName,itemCode:fact.itemCode,itemName:fact.itemName,
      // The generic staging numeric(28,6) cannot represent all source precision.
      // Canonical JSON and the dedicated numeric projection retain it exactly.
      quantity:null,deliveryDate:fact.shippingOn,statusCode:fact.sourceStatus,orderLinkStable:fact.orderLinkVerified,
      rawPayload:fact as unknown as Record<string,unknown>,contentHash:createHash('sha256').update(JSON.stringify(fact)).digest('hex')};
  }
}

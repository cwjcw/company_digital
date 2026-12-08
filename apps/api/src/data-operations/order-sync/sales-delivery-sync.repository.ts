import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { CanonicalSalesDeliveryLine } from '@kdos/canonical-model';
import { salesDeliverySources, validatedSalesDelivery, type SalesDeliverySource } from '../../integrations/sales-deliveries/sales-delivery.facts';

const tenant = () => process.env.KDOS_DEFAULT_TENANT_CODE ?? 'KAINAN';

/** Owns the publication gate, not a second raw store. All raw writes continue
 * through OrderSyncApplicationService and its transactional change outbox. */
@Injectable()
export class SalesDeliverySyncRepository {
  constructor(private readonly db: DataSource) {}
  async requiredSince(requested:string){
    return this.db.transaction(async manager=>{
      await manager.query("SELECT set_config('app.tenant_id',$1,true)",[tenant()]);
      const [row]=await manager.query('SELECT min(order_date)::text required_since FROM mps_order_allocations WHERE tenant_id=$1',[tenant()]);
      const since=row?.required_since&&row.required_since<requested?row.required_since:requested;
      if(since<'2000-01-01')throw Error('SALES_DELIVERY_HISTORICAL_RANGE_REQUIRES_REVIEW');
      return since as string;
    });
  }

  async withSourceGate<T>(source: SalesDeliverySource, work: () => Promise<T>): Promise<T> {
    const runner = this.db.createQueryRunner();
    const key = `sales-delivery-sync:${tenant()}:${source}`;
    let acquired = false;
    await runner.connect();
    try {
      const [lock] = await runner.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) acquired', [key]);
      if (!lock.acquired) throw Error('SALES_DELIVERY_ALREADY_RUNNING');
      acquired = true;
      return await work();
    } finally {
      try { if (acquired) await runner.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [key]); }
      finally { await runner.release(); }
    }
  }

  /** A verified absence from the requested range is not a cancellation. Keep
   * the old facts, identity and status, and publish a separate presence flag. */
  async missingFromRange(source: SalesDeliverySource, since: string, seen: CanonicalSalesDeliveryLine[]) {
    const config = salesDeliverySources[source];
    return this.db.transaction(async manager => {
      await manager.query("SELECT set_config('app.tenant_id',$1,true)", [tenant()]);
      const rows = await manager.query(`SELECT r.raw_payload FROM erp_staging_raw_records r
        WHERE r.tenant_id=$1 AND r.source_system=$2 AND r.source_database=$3 AND r.record_type='SALES_DELIVERY_LINE'
          AND r.business_date >= $4::date AND r.raw_payload->>'sourcePresent'='true'
          AND NOT EXISTS(SELECT 1 FROM jsonb_to_recordset($5::jsonb) AS seen("sourceTable" text,"sourceLineId" text)
            WHERE seen."sourceTable"=r.source_table AND seen."sourceLineId"=r.source_id)
        ORDER BY r.source_table,r.source_id LIMIT 5001`, [tenant(),config.system,config.database,since,
        JSON.stringify(seen.map(row => ({sourceTable:row.sourceTable,sourceLineId:row.sourceLineId})))]);
      if (rows.length > 5000) throw Error('SALES_DELIVERY_UNEXPECTED_MISSING_RANGE');
      return rows.map((row: {raw_payload: unknown}) => {
        const fact = validatedSalesDelivery(row.raw_payload);
        if (fact.sourceKey !== source) throw Error('SALES_DELIVERY_STAGING_IDENTITY_MISMATCH');
        return {...fact,sourcePresent:false};
      });
    });
  }
}

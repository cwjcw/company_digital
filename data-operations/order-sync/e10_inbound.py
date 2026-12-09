"""Read-only E10 production receipt facts. No credentials or target database access."""
from __future__ import annotations
from datetime import datetime, timedelta
import time
from zoneinfo import ZoneInfo

TABLE = 'MO_RECEIPT_D'
STREAM = 'inbound_detail'
BOOTSTRAP = 'e10_inbound_bootstrap'
RECONCILE = 'e10_inbound_reconcile'
START = datetime(2026, 1, 1)
ZERO = '00000000-0000-0000-0000-000000000000'


def source_time(value):
    parsed=value if isinstance(value,datetime) else datetime.fromisoformat(str(value))
    if parsed.tzinfo:parsed=parsed.astimezone(ZoneInfo('Asia/Shanghai'))
    return parsed.replace(tzinfo=None)


def source_iso(value):
    if value is None:return None
    return source_time(value).replace(tzinfo=ZoneInfo('Asia/Shanghai')).isoformat(timespec='microseconds')


def projection(limit=1000):
    # Aggregate demand evidence BEFORE joining: multiple schedules/lines must
    # never multiply one physical receipt. An ambiguous line ID is left null.
    return f"""SELECT TOP ({limit}) d.MO_RECEIPT_D_ID source_id,
      CASE WHEN link.order_count=1 THEN CONVERT(uniqueidentifier,link.order_id) END source_order_id,
      CASE WHEN link.order_count=1 AND link.line_count=1 THEN CONVERT(uniqueidentifier,link.line_id) END source_order_line_id,
      CASE WHEN link.order_count=1 THEN link.order_number END order_number,
      h.DOC_DATE business_date,modified.modified_at,
      CASE WHEN link.order_count=1 THEN link.customer_code END customer_code,
      CAST(NULL AS nvarchar(200)) customer_name,i.ITEM_CODE item_code,i.ITEM_NAME item_name,
      d.ACCEPTED_QTY*doc.STOCK_ACTION quantity,d.ACCEPTED_QTY native_quantity,
      d.ACCEPTED_INVENTORY_QTY inventory_quantity,ledger.ledger_quantity,
      h.ApproveStatus header_status,d.ApproveStatus line_status,
      CASE WHEN h.ApproveStatus=N'Y' AND d.ApproveStatus=N'Y'
        AND doc.CATEGORY=N'5A' AND doc.STOCK_ACTION IN (1,-1)
        AND ledger.ledger_quantity=d.ACCEPTED_INVENTORY_QTY*doc.STOCK_ACTION THEN N'Y' ELSE N'UNVERIFIED' END status_code,
      CASE WHEN h.ApproveStatus=N'V' OR d.ApproveStatus=N'V' THEN 1 ELSE 0 END is_cancelled,
      CASE WHEN link.order_count=1 AND link.unit_count=1 AND u.UNIT_ID IS NOT NULL
        AND link.unit_id=CONVERT(nvarchar(36),d.BUSINESS_UNIT_ID) THEN 1 ELSE 0 END link_stable,
      N'E10_MO_DEMAND_SALES_SCHEDULE_ITEM_UNIT' link_rule,link.order_count candidate_order_count,
      link.line_count candidate_line_count,link.unit_id order_unit_id,
      link.order_date source_order_date,d.BUSINESS_UNIT_ID unit_id,u.UNIT_NAME unit,
      h.DOC_NO document_number,doc.DOC_CODE document_code,doc.DOC_NAME document_name,
      doc.CATEGORY document_category,doc.STOCK_ACTION stock_action,
      h.TRANSACTION_DATE transaction_date,h.CreateDate header_created_at,d.CreateDate line_created_at,
      h.LastModifiedDate header_modified_at,d.LastModifiedDate line_modified_at,
      d.MO_ID manufacturing_order_id,m.DOC_NO manufacturing_order_code,
      d.SequenceNumber line_number,w.WAREHOUSE_CODE warehouse_code,w.WAREHOUSE_NAME warehouse,
      CAST(1 AS bit) source_present,N'2026-01-01' coverage_start
    FROM dbo.MO_RECEIPT_D d JOIN dbo.MO_RECEIPT h ON h.MO_RECEIPT_ID=d.MO_RECEIPT_ID
      LEFT JOIN dbo.DOC doc ON doc.DOC_ID=h.DOC_ID
      LEFT JOIN dbo.ITEM i ON i.ITEM_BUSINESS_ID=d.ITEM_ID
      LEFT JOIN dbo.MO m ON m.MO_ID=d.MO_ID
      LEFT JOIN dbo.UNIT u ON u.UNIT_ID=d.BUSINESS_UNIT_ID
      LEFT JOIN dbo.WAREHOUSE w ON w.WAREHOUSE_ID=d.WAREHOUSE_ID
      OUTER APPLY(SELECT COUNT(DISTINCT od.SALES_ORDER_DOC_ID) order_count,
        COUNT(DISTINCT od.SALES_ORDER_DOC_D_ID) line_count,COUNT(DISTINCT od.BUSINESS_UNIT_ID) unit_count,
        MIN(CONVERT(nvarchar(36),od.SALES_ORDER_DOC_ID)) order_id,
        MIN(CONVERT(nvarchar(36),od.SALES_ORDER_DOC_D_ID)) line_id,
        MIN(CONVERT(nvarchar(36),od.BUSINESS_UNIT_ID)) unit_id,
        MIN(oh.DOC_NO) order_number,MIN(oh.ORDER_DATE) order_date,MIN(c.CUSTOMER_CODE) customer_code,
        MAX(md.LastModifiedDate) demand_modified_at,MAX(sd.LastModifiedDate) schedule_modified_at,
        MAX(od.LastModifiedDate) order_line_modified_at,MAX(oh.LastModifiedDate) order_modified_at
        FROM dbo.MO_DEMAND md JOIN dbo.SALES_ORDER_DOC_SD sd ON sd.SALES_ORDER_DOC_SD_ID=md.DEMAND_DOC_ROid
          AND md.DEMAND_DOC_RTK=N'SALES_ORDER_DOC.SALES_ORDER_DOC_D.SALES_ORDER_DOC_SD'
        JOIN dbo.SALES_ORDER_DOC_D od ON od.SALES_ORDER_DOC_D_ID=sd.SALES_ORDER_DOC_D_ID AND od.ITEM_ID=d.ITEM_ID
        JOIN dbo.SALES_ORDER_DOC oh ON oh.SALES_ORDER_DOC_ID=od.SALES_ORDER_DOC_ID
        LEFT JOIN dbo.CUSTOMER c ON c.CUSTOMER_BUSINESS_ID=oh.CUSTOMER_ID
        WHERE md.MO_ID=d.MO_ID) link
      OUTER APPLY(SELECT SUM(t.INVENTORY_QTY*t.STOCK_ACTION) ledger_quantity,MAX(t.LastModifiedDate) ledger_modified_at
        FROM dbo.TRANSACTION_LINE t WHERE t.SOURCE_ID_RTK=N'MO_RECEIPT.MO_RECEIPT_D' AND t.SOURCE_ID_ROid=d.MO_RECEIPT_D_ID) ledger
      CROSS APPLY(SELECT CAST(MAX(value) AS datetime2(6)) modified_at FROM (VALUES
        (h.LastModifiedDate),(d.LastModifiedDate),(doc.LastModifiedDate),(m.LastModifiedDate),
        (link.demand_modified_at),(link.schedule_modified_at),(link.order_line_modified_at),
        (link.order_modified_at),(ledger.ledger_modified_at)) changes(value)) modified"""


def initial_sql(limit=1000):
    return projection(limit)+" WHERE h.DOC_DATE>=%s AND h.DOC_DATE<=%s AND (h.DOC_DATE>%s OR (h.DOC_DATE=%s AND d.MO_RECEIPT_D_ID>CONVERT(uniqueidentifier,%s))) ORDER BY h.DOC_DATE,d.MO_RECEIPT_D_ID"


def incremental_sql(limit=1000):
    return projection(limit)+" WHERE h.DOC_DATE>=%s AND (modified.modified_at>%s OR (modified.modified_at=%s AND d.MO_RECEIPT_D_ID>CONVERT(uniqueidentifier,%s))) AND modified.modified_at<=%s ORDER BY modified.modified_at,d.MO_RECEIPT_D_ID"


def by_ids_sql(ids):
    if not ids or len(ids)>1000:
        raise ValueError('E10 receipt lookup requires 1..1000 source IDs')
    return projection()+" WHERE h.DOC_DATE>=%s AND d.MO_RECEIPT_D_ID IN ("+','.join('CONVERT(uniqueidentifier,%s)' for _ in ids)+")"


def invalidate(record, observed_at):
    """Keep the original fact and stable identity as a persistent tombstone."""
    import hashlib, json
    result=dict(record)
    raw=dict(record['rawPayload'])
    if raw.get('source_present') is False:
        return dict(record,sourceActive=False)
    raw.update(source_present=False, invalidation_reason='SOURCE_MISSING_OR_OUTSIDE_COVERAGE', invalidated_at=observed_at)
    result.update(sourceActive=False,isCancelled=True,orderLinkStable=False,rawPayload=raw,
                  contentHash=hashlib.sha256(json.dumps(raw,ensure_ascii=False,sort_keys=True,default=str).encode()).hexdigest())
    return result


def synchronize(source, api, run, upper, state, start_batches, make_record):
    """Bootstrap only this new stream, then incremental and bounded reconciliation.

    All data and recovery markers commit via the existing batch command. A failed
    call leaves its last acknowledged checkpoint intact; no other flow is reset.
    """
    iso=source_iso
    checkpoints=api.call('GET','/data-operations/order-sync/e10-inbound/checkpoints')
    checkpoint=checkpoints.get(BOOTSTRAP) or {}
    snapshot=source_time(checkpoint['snapshotAt']) if checkpoint.get('snapshotAt') else upper
    bootstrap_rows=0
    if not checkpoint.get('complete'):
        cdate=source_time(checkpoint.get('businessDate') or START.isoformat())
        pk=checkpoint.get('sourcePk') or ZERO
        batch=int(start_batches.get(BOOTSTRAP,0))
        while True:
            began=time.perf_counter()
            before={'businessDate':iso(cdate),'sourcePk':pk}
            rows=source.query(initial_sql(),(START,snapshot,cdate,cdate,pk),operation='E10生产入库新增流历史分页')
            if rows:
                cdate=rows[-1]['business_date'];pk=str(rows[-1]['source_id'])
                if before=={'businessDate':iso(cdate),'sourcePk':pk}:
                    raise RuntimeError('E10入库历史分页游标未推进')
            batch+=1
            after={'businessDate':iso(cdate),'sourcePk':pk,'snapshotAt':iso(snapshot),'complete':len(rows)<1000}
            api.call('POST','/data-operations/order-sync/batches',{
                'sourceKey':source.key,'runId':run['id'],'phase':'INITIALIZATION','stream':BOOTSTRAP,'sourceTable':TABLE,
                'batchNumber':batch,'idempotencyKey':f"{source.key}:{run['id']}:{BOOTSTRAP}:{batch}",
                'cursorBefore':before,'cursorAfter':after,'batchFull':len(rows)==1000,'durationMs':round((time.perf_counter()-began)*1000,3),
                'records':[make_record(source,STREAM,TABLE,row) for row in rows]})
            bootstrap_rows+=len(rows)
            if len(rows)<1000:break
    cursors={(r['phase'],r['stream']):r for r in state.get('cursors',[])}
    cursor=cursors.get(('INCREMENTAL',STREAM),{})
    # On first integration compensate from the STARTED snapshot, including when
    # bootstrap spans failed runs. Never fall back to the old order-flow snapshot.
    anchor=source_time(cursor.get('last_successful_scan_upper_bound') or snapshot)
    page_time=anchor-timedelta(minutes=2);pk=ZERO
    if str(cursor.get('active_run_id'))==str(run['id']) and cursor.get('active_page_modified_at'):
        page_time=source_time(cursor['active_page_modified_at']);pk=cursor.get('active_page_source_pk') or ZERO
    last_actual={'modifiedAt':source_iso(cursor['last_processed_modified_at']),'sourcePk':cursor.get('last_processed_source_pk')} if cursor.get('last_processed_modified_at') else None
    batch=int(start_batches.get(STREAM,0));changed=0
    while True:
        began=time.perf_counter()
        before={'modifiedAt':iso(page_time),'sourcePk':pk}
        rows=source.query(incremental_sql(),(START,page_time,page_time,pk,upper),operation='E10生产入库修改时间增量')
        if rows:
            page_time=rows[-1]['modified_at'];pk=str(rows[-1]['source_id'])
            if before=={'modifiedAt':iso(page_time),'sourcePk':pk}:raise RuntimeError('E10入库增量游标未推进')
            last_actual={'modifiedAt':iso(page_time),'sourcePk':pk}
        batch+=1
        api.call('POST','/data-operations/order-sync/batches',{
            'sourceKey':source.key,'runId':run['id'],'phase':'INCREMENTAL','stream':STREAM,'sourceTable':TABLE,
            'batchNumber':batch,'idempotencyKey':f"{source.key}:{run['id']}:{STREAM}:{batch}",
            'cursorBefore':before,'cursorAfter':last_actual,'scanUpperBound':iso(upper),
            'batchFull':len(rows)==1000,'durationMs':round((time.perf_counter()-began)*1000,3),'records':[make_record(source,STREAM,TABLE,row) for row in rows]})
        changed+=len(rows)
        if len(rows)<1000:break
    # CT is absent on child tables. Re-read a bounded rolling window of EXISTING
    # identities, including no-timestamp child/link deletions, without full sync.
    reconcile=checkpoints.get(RECONCILE) or {}
    after_id=reconcile.get('sourcePk') or ''
    reconciled=missing=0;batch=int(start_batches.get(RECONCILE,0))
    for _ in range(2):
        began=time.perf_counter()
        previous=api.call('POST','/data-operations/order-sync/e10-inbound/reconciliation-page',{'after':after_id})
        ids=[r['sourceId'] for r in previous]
        current=source.query(by_ids_sql(ids),(START,*ids),operation='E10入库有界身份与有效性核对') if ids else []
        current_by_id={str(r['source_id']).lower():r for r in current}
        records=[]
        for original in previous:
            row=current_by_id.get(original['sourceId'].lower())
            if row is None:
                # This is an exact primary-key lookup, not an inference from an
                # incomplete/failed source scan. The original fact is retained.
                records.append(invalidate(original,iso(upper)));missing+=1
            else:records.append(make_record(source,STREAM,TABLE,row))
        complete=len(previous)<1000
        next_id='' if complete else ids[-1]
        after={'sourcePk':next_id,'cycleCompletedAt':iso(upper) if complete else reconcile.get('cycleCompletedAt')}
        batch+=1
        api.call('POST','/data-operations/order-sync/batches',{
            'sourceKey':source.key,'runId':run['id'],'phase':'INITIALIZATION','stream':RECONCILE,'sourceTable':TABLE,
            'batchNumber':batch,'idempotencyKey':f"{source.key}:{run['id']}:{RECONCILE}:{batch}",
            'cursorBefore':{'sourcePk':after_id},'cursorAfter':after,'batchFull':len(records)==1000,'durationMs':round((time.perf_counter()-began)*1000,3),'records':records})
        reconciled+=len(records);after_id=next_id
        if complete:break
    return {'status':'COMPLETED','bootstrapRecords':bootstrap_rows,'records':changed,'reconciled':reconciled,'invalidated':missing}

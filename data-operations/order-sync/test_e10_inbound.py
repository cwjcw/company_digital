import copy
import sys
import unittest
from datetime import datetime
from decimal import Decimal
from pathlib import Path
sys.path.insert(0,str(Path(__file__).parent))
import sync
import e10_inbound as inbound

NOW=datetime(2026,12,9,10)
ID='11111111-1111-4111-8111-111111111111'
def row(**changes):
    return dict(source_id=ID,business_date=datetime(2026,1,1),modified_at=NOW,quantity=Decimal('2.123456'),
                source_order_id='order-1',source_order_line_id='line-1',order_number='SYN-ORDER',item_code='ITEM',
                status_code='Y',link_stable=1,source_order_date=datetime(2026,1,1),candidate_order_count=1,**changes)

class FakeSource:
    adapter='e10';system='E10';database='SYNTHETIC';key='e10-main'
    def __init__(self,initial=None,incremental=None,reconcile=None):
        self.initial=iter(initial if initial is not None else [[]]);self.incremental=iter(incremental if incremental is not None else [[]]);self.reconcile=iter(reconcile if reconcile is not None else [[]]);self.calls=[]
    def query(self,sql,params=(),operation=''):
        self.calls.append((operation,params))
        queue=self.initial if '历史分页' in operation else self.incremental if '修改时间增量' in operation else self.reconcile
        result=next(queue)
        if isinstance(result,Exception):raise result
        return result

class FakeApi:
    def __init__(self,checkpoint=None,previous=None):
        self.checkpoints=copy.deepcopy(checkpoint or {});self.previous=list(previous or []);self.batches=[]
    def call(self,method,path,body=None):
        if path.endswith('/checkpoints'):return copy.deepcopy(self.checkpoints)
        if path.endswith('/reconciliation-page'):return self.previous.pop(0) if self.previous else []
        if path.endswith('/batches'):
            self.batches.append(copy.deepcopy(body))
            if body['stream'] in (inbound.BOOTSTRAP,inbound.RECONCILE):self.checkpoints[body['stream']]=copy.deepcopy(body['cursorAfter'])
            return {'ok':True}
        raise AssertionError(path)

def run(source,api,state=None):
    return inbound.synchronize(source,api,{'id':'synthetic-run'},NOW,state or {'cursors':[]},{},sync.record)

class E10InboundTests(unittest.TestCase):
    def test_first_run_bootstraps_only_inbound_and_persists_its_completion(self):
        source=FakeSource(initial=[[row()]]);api=FakeApi();metrics=run(source,api)
        self.assertEqual(metrics['bootstrapRecords'],1)
        self.assertTrue(api.checkpoints[inbound.BOOTSTRAP]['complete'])
        self.assertEqual({b['sourceTable'] for b in api.batches},{'MO_RECEIPT_D'})
        self.assertFalse(any('order_header' in b['stream'] or 'inventory'==b['stream'] for b in api.batches))
        self.assertEqual(api.batches[0]['records'][0]['quantity'],'2.123456')
        again=FakeSource();run(again,api)
        self.assertFalse(any('历史分页' in operation for operation,_ in again.calls))

    def test_failed_bootstrap_resumes_last_committed_page_with_original_snapshot(self):
        page=[dict(row(),source_id=f'{n:08x}-1111-4111-8111-111111111111') for n in range(1,1001)]
        api=FakeApi();source=FakeSource(initial=[page,RuntimeError('source disconnected')])
        with self.assertRaisesRegex(RuntimeError,'disconnected'):run(source,api)
        checkpoint=copy.deepcopy(api.checkpoints[inbound.BOOTSTRAP]);self.assertFalse(checkpoint['complete'])
        api.checkpoints[inbound.BOOTSTRAP]['snapshotAt']='2026-12-08T10:00:00.000000'
        retry=FakeSource(initial=[[dict(row(),source_id='ffffffff-1111-4111-8111-111111111111')]])
        run(retry,api)
        parameters=retry.calls[0][1]
        self.assertEqual(parameters[-1],page[-1]['source_id']);self.assertEqual(parameters[1],datetime(2026,12,8,10))
        self.assertEqual(api.checkpoints[inbound.BOOTSTRAP]['snapshotAt'],'2026-12-08T10:00:00.000000+08:00')

    def test_incremental_uses_own_success_watermark_with_two_minute_overlap(self):
        source=FakeSource();api=FakeApi({inbound.BOOTSTRAP:{'complete':True,'snapshotAt':'2026-01-01T00:00:00'}})
        run(source,api,{'cursors':[{'phase':'INCREMENTAL','stream':'inbound_detail','last_successful_scan_upper_bound':'2026-12-09T01:00:00+00:00'}]})
        params=source.calls[0][1];self.assertEqual(params[1],datetime(2026,12,9,8,58));self.assertEqual(params[-1],NOW)

    def test_missing_source_keeps_original_fact_and_marks_inactive_through_existing_batch(self):
        source=FakeSource(reconcile=[[]]);original=sync.record(source,'inbound_detail',inbound.TABLE,row())
        api=FakeApi({inbound.BOOTSTRAP:{'complete':True,'snapshotAt':NOW.isoformat()}},[[original]])
        metrics=run(source,api);record=api.batches[-1]['records'][0]
        self.assertEqual(metrics['invalidated'],1);self.assertFalse(record['sourceActive']);self.assertTrue(record['isCancelled'])
        self.assertEqual(record['quantity'],original['quantity']);self.assertEqual(record['sourceId'],ID)
        self.assertFalse(record['rawPayload']['source_present'])
        self.assertEqual(inbound.invalidate(record,'later'),record)

    def test_source_time_roundtrip_is_explicit_shanghai_and_empty_scan_has_no_fictitious_actual_cursor(self):
        source=FakeSource(incremental=[[row()]])
        api=FakeApi({inbound.BOOTSTRAP:{'complete':True,'snapshotAt':NOW.isoformat()}})
        run(source,api)
        batch=next(b for b in api.batches if b['stream']==inbound.STREAM)
        self.assertEqual(batch['scanUpperBound'],'2026-12-09T10:00:00.000000+08:00')
        self.assertEqual(batch['records'][0]['modifiedAt'],batch['cursorAfter']['modifiedAt'])
        self.assertEqual(inbound.source_time('2026-12-09T02:00:00Z'),NOW)
        empty_api=FakeApi({inbound.BOOTSTRAP:{'complete':True,'snapshotAt':NOW.isoformat()}})
        run(FakeSource(),empty_api)
        self.assertIsNone(next(b for b in empty_api.batches if b['stream']==inbound.STREAM)['cursorAfter'])

    def test_failed_exact_lookup_does_not_invalidate_or_advance_reconciliation(self):
        source=FakeSource(reconcile=[RuntimeError('lookup failed')]);original=sync.record(source,'inbound_detail',inbound.TABLE,row())
        api=FakeApi({inbound.BOOTSTRAP:{'complete':True,'snapshotAt':NOW.isoformat()},inbound.RECONCILE:{'sourcePk':ID}},[[original]])
        with self.assertRaisesRegex(RuntimeError,'lookup failed'):run(source,api)
        self.assertEqual(api.checkpoints[inbound.RECONCILE],{'sourcePk':ID})
        self.assertFalse(any(b['stream']==inbound.RECONCILE for b in api.batches))

    def test_signed_quantities_and_original_state_are_preserved_without_floating_point(self):
        source=FakeSource();record=sync.record(source,'inbound_detail',inbound.TABLE,dict(row(),quantity=Decimal('-1.000001'),header_status='N',line_status='N',status_code='UNVERIFIED'))
        self.assertEqual(record['quantity'],'-1.000001');self.assertEqual(record['statusCode'],'UNVERIFIED')
        self.assertEqual(record['rawPayload']['header_status'],'N')

    def test_ambiguous_candidate_evidence_is_deterministic_under_source_row_reordering(self):
        candidates=[{'order_id':'B','line_id':'2','schedule_id':'3'},{'order_id':'A','line_id':'1','schedule_id':'4'}]
        source=FakeSource(reconcile=[candidates,list(reversed(candidates))])
        ambiguous=dict(row(),candidate_order_count=2,link_stable=0,source_order_id=None)
        first=sync.record(source,'inbound_detail',inbound.TABLE,ambiguous)
        second=sync.record(source,'inbound_detail',inbound.TABLE,ambiguous)
        self.assertEqual(first['contentHash'],second['contentHash'])
        self.assertEqual(first['rawPayload']['association_candidates'],second['rawPayload']['association_candidates'])
        self.assertFalse(first['orderLinkStable'])

    def test_order_identity_is_returned_as_native_uuid_to_match_existing_order_adapter(self):
        from uuid import UUID
        sql=inbound.projection()
        self.assertIn('CONVERT(uniqueidentifier,link.order_id) END source_order_id',sql)
        self.assertIn('CONVERT(uniqueidentifier,link.line_id) END source_order_line_id',sql)
        source=FakeSource();identity=UUID('AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE')
        fact=sync.record(source,'inbound_detail',inbound.TABLE,dict(row(),source_order_id=identity,source_order_line_id=identity))
        self.assertEqual(fact['sourceOrderId'],str(identity))
        self.assertEqual(fact['sourceOrderLineId'],str(identity))

    def test_sql_requires_verified_production_category_ledger_item_and_unit(self):
        sql=inbound.initial_sql()
        for evidence in ["doc.CATEGORY=N'5A'","ledger.ledger_quantity=d.ACCEPTED_INVENTORY_QTY*doc.STOCK_ACTION","od.ITEM_ID=d.ITEM_ID","link.order_count=1 AND link.unit_count=1","md.DEMAND_DOC_RTK=N'SALES_ORDER_DOC.SALES_ORDER_DOC_D.SALES_ORDER_DOC_SD'","h.DOC_DATE>=%s"]:
            self.assertIn(evidence,sql)
        self.assertNotIn('NOLOCK',sql);self.assertNotIn('h.ORDER_DATE>=',sql)
        with self.assertRaises(ValueError):inbound.by_ids_sql([])

    def test_unchanged_history_cursor_fails_before_committing_duplicate_page(self):
        source=FakeSource(initial=[[dict(row(),source_id=inbound.ZERO)]]);api=FakeApi()
        with self.assertRaisesRegex(RuntimeError,'未推进'):run(source,api)
        self.assertEqual(api.batches,[])

if __name__=='__main__':unittest.main()

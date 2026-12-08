import contextlib
import importlib.util
import io
import json
import unittest
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('canonical_sales_reader',Path(__file__).with_name('reader.py'))
reader=importlib.util.module_from_spec(spec);spec.loader.exec_module(reader)

class Source:
    def __init__(self,pages,before=None,after=None):
        self.pages=list(pages);self.before=before or {'total':sum(len(page) for page in pages),'unique_lines':sum(len(page) for page in pages)}
        self.after=after or self.before;self.count_calls=0;self.closed=False
    def query(self,sql,params=()):
        if sql=='SELECT DB_NAME() db':return [{'db':reader.DATABASES['tplus-kejia']}]
        if sql.startswith('SELECT COUNT_BIG'):
            self.count_calls+=1;return [self.before if self.count_calls==1 else self.after]
        return self.pages.pop(0) if self.pages else []
    def close(self):self.closed=True

class SalesReaderTests(unittest.TestCase):
    def test_exact_decimal_pages_are_private_and_counted_without_float_conversion(self):
        source=Source([[{'source_line_id':'1','native_quantity':Decimal('1.12345678')}],[{'source_line_id':'2','native_quantity':Decimal('-0.00000001')}]])
        output=io.StringIO()
        with patch.object(reader,'connect',return_value=source),contextlib.redirect_stdout(output):result=reader.read('tplus-kejia','2026-01-01',True)
        pages=[json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual(result['scanned'],2);self.assertEqual(pages[0]['records'][0]['native_quantity'],'1.12345678');self.assertEqual(pages[1]['records'][0]['native_quantity'],'-0.00000001');self.assertTrue(source.closed)
    def test_source_change_and_duplicate_join_fail_without_complete_capture(self):
        changed=Source([[{'source_line_id':'1'}]],after={'total':2,'unique_lines':2})
        with patch.object(reader,'connect',return_value=changed),self.assertRaisesRegex(ValueError,'source_changed'):reader.read('tplus-kejia','2026-01-01',False)
        self.assertTrue(changed.closed)
        duplicate=Source([],before={'total':2,'unique_lines':1})
        with patch.object(reader,'connect',return_value=duplicate),self.assertRaisesRegex(ValueError,'source_identity_or_limit'):reader.read('tplus-kejia','2026-01-01',False)
        self.assertTrue(duplicate.closed)
    def test_two_pass_fingerprint_mismatch_never_emits_verified_end(self):
        output=io.StringIO();one={'scanned':1,'digest':'a'*64,'tableCounts':{'SA_SaleDelivery_b':1}};two={**one,'digest':'b'*64}
        with patch.object(reader.sys,'stdin',io.StringIO('{"source":"tplus-kejia","verifyOnly":true}')),patch.object(reader,'read',side_effect=[one,two]),contextlib.redirect_stdout(output),self.assertRaisesRegex(ValueError,'source_changed'):reader.main()
        self.assertNotIn('"verified":true',output.getvalue());self.assertNotIn('"type":"end"',output.getvalue())
    def test_verify_only_success_prints_aggregates_without_business_rows(self):
        output=io.StringIO();result={'scanned':2,'digest':'a'*64,'tableCounts':{'SA_SaleDelivery_b':2}}
        with patch.object(reader.sys,'stdin',io.StringIO('{"source":"tplus-kejia","verifyOnly":true}')),patch.object(reader,'read',return_value=result) as reads,contextlib.redirect_stdout(output):reader.main()
        self.assertEqual(reads.call_args_list[0].args,('tplus-kejia','2026-01-01',False));entries=[json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual([entry['type'] for entry in entries],['begin','end']);self.assertTrue(entries[-1]['verified']);self.assertNotIn('records',entries[-1])
    def test_stalled_keyset_and_bounded_range_do_not_succeed(self):
        stalled=Source([[{'source_line_id':'1'}],[{'source_line_id':'1'}]])
        with patch.object(reader,'connect',return_value=stalled),self.assertRaisesRegex(ValueError,'source_cursor_stalled'):reader.read('tplus-kejia','2026-01-01',False)
        self.assertTrue(stalled.closed)
        for since in ['2026-02-30','1999-12-31','2026-1-1']:
            with patch.object(reader.sys,'stdin',io.StringIO(json.dumps({'source':'tplus-kejia','since':since}))),self.assertRaises(ValueError):reader.main()

if __name__=='__main__':unittest.main()

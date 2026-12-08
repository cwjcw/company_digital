#!/usr/bin/env python3
"""Read-only sales and return source adapter. No ERP writes or business state
updates. Two bounded identical passes verify the emitted range; timestamps do
not claim a database-wide historical snapshot. Output is a private protocol,
never a command log. -- callers must retain only aggregate/hash diagnostics."""
from __future__ import annotations
import importlib.util
import hashlib
import json
import sys
from pathlib import Path
from datetime import date, datetime
from decimal import Decimal
ROOT=Path(__file__).resolve().parents[2]
DATABASES={'e10-main':'E10_6.0.0.1.NEW.CHS','tplus-kainan':'UFTData741219_000012','tplus-kejia':'UFTData418971_000003'}
PAGE_SIZE=1000
MAX_LINES=200000
ZERO='00000000-0000-0000-0000-000000000000'
ORDER_SCHEDULE='SALES_ORDER_DOC.SALES_ORDER_DOC_D.SALES_ORDER_DOC_SD'

def module(name,path):
    spec=importlib.util.spec_from_file_location(name,path);value=importlib.util.module_from_spec(spec);sys.modules[name]=value;spec.loader.exec_module(value);return value

def connect(source):
    return module('delivery_e10',ROOT/'data-operations/e10/pmc_rd_progress_reader.py').E10Repository() if source=='e10-main' else module('delivery_tplus',ROOT/'data-operations/tplus/bom-index-reader.py').load_source(source)

def encode(value):
    if isinstance(value,Decimal):return format(value,'f')
    if isinstance(value,(date,datetime)):return value.isoformat()
    if isinstance(value,bytes):return value.decode('gb18030')
    raise TypeError('unsupported_source_type')

def emit(value):print(json.dumps(value,ensure_ascii=False,default=encode,separators=(',',':')),flush=True)

def statements(source,stream):
    if source=='e10-main':
        returning=stream=='RETURN';table='SALES_RETURN_D' if returning else 'SALES_DELIVERY_D';header='SALES_RETURN' if returning else 'SALES_DELIVERY';header_id=header+'_ID';line_id=table+'_ID'
        original="LEFT JOIN dbo.SALES_DELIVERY_D original ON d.SOURCE_ID_RTK=N'SALES_DELIVERY.SALES_DELIVERY_D' AND original.SALES_DELIVERY_D_ID=d.SOURCE_ID_ROid LEFT JOIN dbo.SALES_DELIVERY original_h ON original_h.SALES_DELIVERY_ID=original.SALES_DELIVERY_ID" if returning else ''
        schedule=f"CASE WHEN d.SOURCE_ID_RTK=N'{ORDER_SCHEDULE}' THEN d.SOURCE_ID_ROid WHEN original.SOURCE_ID_RTK=N'{ORDER_SCHEDULE}' AND original.ITEM_ID=d.ITEM_ID THEN original.SOURCE_ID_ROid ELSE NULL END" if returning else f"CASE WHEN d.SOURCE_ID_RTK=N'{ORDER_SCHEDULE}' THEN d.SOURCE_ID_ROid ELSE NULL END"
        joins=f"""FROM dbo.{header} h JOIN dbo.{table} d ON d.{header_id}=h.{header_id}
          LEFT JOIN dbo.CUSTOMER c ON c.CUSTOMER_BUSINESS_ID=h.CUSTOMER_ID LEFT JOIN dbo.ITEM i ON i.ITEM_BUSINESS_ID=d.ITEM_ID
          {original} LEFT JOIN dbo.SALES_ORDER_DOC_SD sd ON sd.SALES_ORDER_DOC_SD_ID={schedule}
          LEFT JOIN dbo.SALES_ORDER_DOC_D od ON od.SALES_ORDER_DOC_D_ID=sd.SALES_ORDER_DOC_D_ID
          LEFT JOIN dbo.SALES_ORDER_DOC oh ON oh.SALES_ORDER_DOC_ID=d.SALES_ORDER_DOC_ID
          LEFT JOIN dbo.CUSTOMER oc ON oc.CUSTOMER_BUSINESS_ID=oh.CUSTOMER_ID"""
        verified="oh.SALES_ORDER_DOC_ID=od.SALES_ORDER_DOC_ID AND od.ITEM_ID=d.ITEM_ID"
        selected=f"""CONVERT(varchar(36),h.{header_id}) source_document_id,CONVERT(varchar(36),d.{line_id}) source_line_id,
          CONVERT(varchar(80),d.SequenceNumber) line_number,LTRIM(RTRIM(h.DOC_NO)) document_no,CONVERT(varchar(10),h.DOC_DATE,23) document_on,
          {'CAST(NULL AS varchar(10))' if returning else 'CONVERT(varchar(10),h.SHIPPING_DATE,23)'} shipping_on,
          c.CUSTOMER_CODE customer_code,c.CUSTOMER_NAME customer_name,oc.CUSTOMER_CODE order_customer_code,
          CONVERT(varchar(36),oh.SALES_ORDER_DOC_ID) source_order_id,CONVERT(varchar(36),od.SALES_ORDER_DOC_D_ID) source_order_line_id,oh.DOC_NO order_number,
          i.ITEM_CODE item_code,i.ITEM_NAME item_name,d.BUSINESS_QTY native_quantity,h.CATEGORY business_code,h.ApproveStatus header_state,d.ApproveStatus line_state,
          CAST(NULL AS varchar(30)) settlement_state,CASE WHEN {verified} THEN 1 ELSE 0 END order_link_verified,
          {'original_h.DOC_NO' if returning else 'CAST(NULL AS nvarchar(100))'} original_document_no,
          CONVERT(varchar(33),CAST(CASE WHEN h.LastModifiedDate>d.LastModifiedDate OR d.LastModifiedDate IS NULL THEN h.LastModifiedDate ELSE d.LastModifiedDate END AS datetime2(6)),126) modified_at"""
        pk=f'd.{line_id}';minimum=ZERO;comparison='CONVERT(uniqueidentifier,%s)';business='h.DOC_DATE'
    else:
        table='SA_SaleDelivery_b';minimum=0;comparison='%s';pk='d.ID';business='h.voucherdate'
        joins="""FROM dbo.SA_SaleDelivery h JOIN dbo.SA_SaleDelivery_b d ON d.idSaleDeliveryDTO=h.ID
          LEFT JOIN dbo.AA_InventoryEntity i ON i.id=d.idinventory LEFT JOIN dbo.AA_PartnerEntity c ON c.id=h.idcustomer
          LEFT JOIN dbo.SA_SaleOrder_b od ON od.ID=d.saleOrderDetailId LEFT JOIN dbo.SA_SaleOrder oh ON oh.ID=od.idSaleOrderDTO
          LEFT JOIN dbo.AA_PartnerEntity oc ON oc.id=oh.idcustomer"""
        selected="""CONVERT(varchar(100),h.ID) source_document_id,CONVERT(varchar(100),d.ID) source_line_id,CONVERT(varchar(80),d.code) line_number,LTRIM(RTRIM(h.code)) document_no,
          CONVERT(varchar(10),h.voucherdate,23) document_on,CONVERT(varchar(10),h.SaleOutDate,23) shipping_on,
          c.code customer_code,c.name customer_name,oc.code order_customer_code,CONVERT(varchar(100),oh.ID) source_order_id,CONVERT(varchar(100),od.ID) source_order_line_id,oh.code order_number,
          i.code item_code,i.name item_name,d.quantity native_quantity,CONVERT(varchar(30),h.idbusinesstype) business_code,CONVERT(varchar(30),h.voucherState) header_state,
          CAST(NULL AS varchar(30)) line_state,CONVERT(varchar(30),h.isCancel) settlement_state,
          CASE WHEN oh.ID=od.idSaleOrderDTO AND od.idinventory=d.idinventory AND (d.saleOrderId IS NULL OR d.saleOrderId=0 OR d.saleOrderId=oh.ID) THEN 1 ELSE 0 END order_link_verified,
          CAST(NULL AS nvarchar(100)) original_document_no,
          CONVERT(varchar(33),CASE WHEN h.updated>d.updated OR d.updated IS NULL THEN h.updated ELSE d.updated END,126) modified_at"""
    where=f'{business}>=%s'
    count=f'SELECT COUNT_BIG(*) total,COUNT(DISTINCT {pk}) unique_lines {joins} WHERE {where}'
    page=f'SELECT TOP (%s) {selected} {joins} WHERE {where} AND {pk}>{comparison} ORDER BY {pk}'
    return table,minimum,count,page

def read(source,since,streaming):
    repo=connect(source);query=repo._query if source=='e10-main' else repo.query
    total=0;digest=hashlib.sha256();counts={}
    try:
        if query('SELECT DB_NAME() db')[0]['db']!=DATABASES[source]:raise ValueError('source_database_mismatch')
        for stream in (['SALE','RETURN'] if source=='e10-main' else ['SALE']):
            table,last,count_sql,page_sql=statements(source,stream);before=query(count_sql,(since,))[0]
            if before['total']!=before['unique_lines'] or before['total']>MAX_LINES:raise ValueError('source_identity_or_limit')
            scanned=0
            while True:
                rows=query(page_sql,(PAGE_SIZE,since,last))
                if not rows:break
                if len(rows)>PAGE_SIZE or len({str(row['source_line_id']) for row in rows})!=len(rows):raise ValueError('source_identity_duplicate')
                for row in rows:
                    row['source_table']=table
                    digest.update(json.dumps(row,ensure_ascii=False,default=encode,sort_keys=True,separators=(',',':')).encode());digest.update(b'\n')
                total+=len(rows);scanned+=len(rows)
                if total>MAX_LINES:raise ValueError('source_limit')
                if streaming:emit({'type':'page','records':rows})
                current=rows[-1]['source_line_id'] if source=='e10-main' else int(rows[-1]['source_line_id'])
                if current==last:raise ValueError('source_cursor_stalled')
                last=current
            if scanned!=before['unique_lines'] or query(count_sql,(since,))[0]!=before:raise ValueError('source_changed')
            counts[table]=scanned
        return {'scanned':total,'digest':digest.hexdigest(),'tableCounts':counts}
    finally:repo.close()

def main():
    request=json.load(sys.stdin);source=request['source'];since=request.get('since','2026-01-01')
    if source not in DATABASES or not isinstance(since,str) or date.fromisoformat(since).isoformat()!=since or since<'2000-01-01':raise ValueError('source_or_range_invalid')
    emit({'type':'begin','source':source,'database':DATABASES[source],'since':since})
    first=read(source,since,request.get('verifyOnly') is not True);second=read(source,since,False)
    if first!=second:raise ValueError('source_changed')
    emit({'type':'end','source':source,'database':DATABASES[source],'since':since,**first,'verified':True})
if __name__=='__main__':
    try:main()
    except Exception as error:
        # Fixed reason codes only; source exceptions can contain SQL and data.
        reason={'source_changed':'SALES_DELIVERY_SOURCE_CHANGED','source_database_mismatch':'SALES_DELIVERY_SOURCE_DATABASE_MISMATCH',
                'source_identity_or_limit':'SALES_DELIVERY_SOURCE_IDENTITY_OR_LIMIT','source_identity_duplicate':'SALES_DELIVERY_SOURCE_IDENTITY_DUPLICATE',
                'source_limit':'SALES_DELIVERY_SOURCE_LIMIT','source_cursor_stalled':'SALES_DELIVERY_SOURCE_CURSOR_STALLED'}
        print(reason.get(str(error),'SALES_DELIVERY_SOURCE_READ_FAILED') if isinstance(error,ValueError) else 'SALES_DELIVERY_SOURCE_READ_FAILED',file=sys.stderr);sys.exit(1)

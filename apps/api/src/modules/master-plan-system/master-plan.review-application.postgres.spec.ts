import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { discoverMigrationFiles } from '../../migration-files';
import { MasterPlanDemandLinkService } from './master-plan.demand-link.service';
import { MasterPlanReviewApplicationService } from './master-plan.review-application.service';
import { ReviewDueDateApplicationService } from './review-due-date.application.service';
import type { MasterPlanActor } from './master-plan.types';

const socket=process.env.KDOS_SYNC_RELIABILITY_TEST_SOCKET;
const integration=socket?describe:describe.skip;
const tenant='REVIEW-CURRENT-SYNTHETIC',user='0199c000-0000-7000-8000-000000000001',division='0199c000-0000-7000-8000-000000000002';
const actor=():MasterPlanActor=>({tenantId:tenant,userId:user,username:'合成评审用户',isSystemAdmin:true,permissions:['*'],tableDataScopes:[],source:'web',requestId:randomUUID()});

integration('review application retirement and current independent-date contract: isolated PostgreSQL',()=>{
  let db:DataSource,review:ReviewDueDateApplicationService,applications:MasterPlanReviewApplicationService;
  const directory={
    listEnabled:async()=>[{id:division,name:'事业三部',path:['凯南','事业三部'],pathLabel:'凯南/事业三部'}],
    resolve:(id:string)=>({id,name:'事业三部',path:['凯南','事业三部'],pathLabel:'凯南/事业三部'})
  };
  const create=(commandId=randomUUID(),identity:{orderNumber?:string;drawingNumber?:string}={})=>review.manualCreate({divisionId:division,orderNumber:identity.orderNumber??'SYN-REVIEW',batchNumber:'01',drawingNumber:identity.drawingNumber??'SYN-ITEM',orderDate:'2026-11-01',productReviewDueDate:'2026-12-20',inspectionTimeName:'合成品项',quantity:'12.5000',inboundDate:'2026-12-10',commandId},actor());

  beforeAll(async()=>{
    if(!socket?.endsWith('/test/mps_sync_reliability/pg_socket'))throw Error('Only the dedicated network-none PostgreSQL socket is allowed');
    const options={type:'postgres' as const,host:socket,username:'postgres',entities:[],logging:false as const};
    const admin=new DataSource({...options,database:'postgres'});await admin.initialize();
    try{await admin.query('DROP DATABASE IF EXISTS mps_review_round3_test WITH (FORCE)');await admin.query('CREATE DATABASE mps_review_round3_test');}finally{await admin.destroy();}
    const files=discoverMigrationFiles(path.join(__dirname,'../../migrations')).filter(file=>Number(path.basename(file).slice(0,13))<=1722920124000);
    db=new DataSource({...options,database:'mps_review_round3_test',migrations:files});await db.initialize();
    await db.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
    expect(await db.runMigrations({transaction:'all'})).toHaveLength(125);
    await db.query("INSERT INTO users(id,tenant_id,username,display_name,password_hash,enabled)VALUES($1,$2,'review-current-synthetic','合成用户','synthetic-invalid-hash',true)",[user,tenant]);
    await db.query("INSERT INTO organization_units(id,name,level)VALUES($1,'事业三部',1)",[division]);
    review=new ReviewDueDateApplicationService(db,directory as never);
    applications=new MasterPlanReviewApplicationService(db,new MasterPlanDemandLinkService(db));
  },180000);
  afterAll(async()=>{if(db?.isInitialized)await db.destroy();});

  it('applies current migration history and retires only the old review-to-demand linkage',async()=>{
    expect((await db.query("SELECT timestamp FROM migrations WHERE timestamp IN(1722920120000,1722920121000,1722920122000,1722920123000,1722920124000) ORDER BY timestamp")).map((row:any)=>Number(row.timestamp)))
      .toEqual([1722920120000,1722920121000,1722920122000,1722920123000,1722920124000]);
    expect((await db.query("SELECT to_regclass('mps_review_base_plan_links') relation"))[0].relation).toBeNull();
    expect((await db.query("SELECT count(*)::int n FROM information_schema.columns WHERE table_name='mps_review_due_dates' AND column_name='monthly_plan_id'"))[0].n).toBe(0);
    expect((await applications.availability(actor())).schemaReady).toBe(false);
  });

  it('creates an independent review-date row with stable idempotency and no inferred demand link',async()=>{
    const commandId=randomUUID(),first=await create(commandId),repeated=await create(commandId);
    expect(first).toMatchObject({repeated:false,version:1});expect(repeated).toMatchObject({id:first.id,repeated:true});
    const [row]=await db.query('SELECT id,order_date::text,customer_due_date::text,inbound_date::text,quantity::text,version FROM mps_review_due_dates WHERE tenant_id=$1 AND id=$2',[tenant,first.id]);
    expect(row).toMatchObject({id:first.id,order_date:'2026-11-01',customer_due_date:'2026-12-20',inbound_date:'2026-12-10',quantity:'12.5',version:1});
    expect((await db.query("SELECT count(*)::int n FROM information_schema.columns WHERE table_name='mps_review_due_dates' AND column_name='monthly_plan_id'"))[0].n).toBe(0);
  });

  it('edits independent dates by record id, records the audit event, and rejects retired batch application',async()=>{
    const row=await create(randomUUID(),{orderNumber:'SYN-REVIEW-EDIT',drawingNumber:'SYN-ITEM-EDIT'});
    const edited=await review.manualEdit(row.id,{expectedVersion:row.version,commandId:randomUUID(),inboundDate:'2026-12-12'},actor());
    expect(edited).toMatchObject({id:row.id,version:2,dateChanged:true});
    const [audit]=await db.query("SELECT action,after_json->>'inbound_date' AS inbound_date FROM audit_logs WHERE tenant_id=$1 AND record_id=$2 AND action='review_due_date.manually_updated'",[tenant,row.id]);
    expect(audit.action).toBe('review_due_date.manually_updated');
    expect(new Date(audit.inbound_date).toISOString()).toBe(new Date('2026-12-12T00:00:00+08:00').toISOString());
    await expect(applications.info(row.id,actor())).rejects.toMatchObject({status:409});
    expect((await db.query('SELECT inbound_date::text,version FROM mps_review_due_dates WHERE tenant_id=$1 AND id=$2',[tenant,row.id]))[0]).toEqual({inbound_date:'2026-12-12',version:2});
  });
});

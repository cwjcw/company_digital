import type { MigrationInterface, QueryRunner } from 'typeorm';
/** Formal objects. No demo rows, fake calendar or guessed approver mapping. */
export class ExtraLogisticsExpenses1796622120000 implements MigrationInterface {
  name='ExtraLogisticsExpenses1796622120000';
  async up(r:QueryRunner){
    await r.query(`
      CREATE TABLE abnormal_workflow_definitions(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,definition_code varchar(100) NOT NULL,
        definition_version integer NOT NULL CHECK(definition_version>0),name varchar(200) NOT NULL,definition jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE(tenant_id,id),UNIQUE(tenant_id,definition_code,definition_version));
      CREATE TABLE abnormal_workflow_instances(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,definition_id uuid NOT NULL,
        resource_code varchar(100) NOT NULL,business_id uuid NOT NULL,initial_content_version integer NOT NULL CHECK(initial_content_version>0),content_version integer NOT NULL CHECK(content_version>0),
        status varchar(20) NOT NULL CHECK(status IN('ACTIVE','RETURNED','CONFIG_ERROR','PENDING_REVIEW','ARCHIVED','WITHDRAWN','VOID')),
        review_round integer NOT NULL DEFAULT 0 CHECK(review_round>=0),current_stage varchar(40),definition_snapshot jsonb NOT NULL,business_snapshot jsonb NOT NULL DEFAULT '{}',started_at timestamptz NOT NULL DEFAULT now(),completed_at timestamptz,
        created_by uuid NOT NULL REFERENCES users(id),updated_by varchar NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),version integer NOT NULL DEFAULT 1,
        UNIQUE(tenant_id,id),UNIQUE(tenant_id,id,business_id),UNIQUE(tenant_id,resource_code,business_id,initial_content_version),FOREIGN KEY(tenant_id,definition_id) REFERENCES abnormal_workflow_definitions(tenant_id,id));
      CREATE UNIQUE INDEX ux_abnormal_workflow_active ON abnormal_workflow_instances(tenant_id,resource_code,business_id) WHERE status IN('ACTIVE','CONFIG_ERROR');
      CREATE TABLE extra_logistics_expenses(
        id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,
        document_no varchar(15),category_code varchar(80) NOT NULL DEFAULT 'EXTRA_LOGISTICS' CHECK(category_code='EXTRA_LOGISTICS'),
        status varchar(24) NOT NULL DEFAULT 'DRAFT' CHECK(status IN('DRAFT','AI_PENDING','AI_RETURNED','AI_FAILED','APPROVING','RETURNED','CONFIG_ERROR','PENDING_REVIEW','ARCHIVED','WITHDRAWN','VOID')),
        content_version integer NOT NULL DEFAULT 0 CHECK(content_version>=0),requires_manual_review boolean NOT NULL DEFAULT false,manual_review_reason varchar(4000),
        initiator_id uuid NOT NULL REFERENCES users(id),initiator_name varchar(200) NOT NULL,initiator_department_id uuid REFERENCES organization_units(id),initiator_department_name varchar(500),
        receiving_department_id uuid REFERENCES organization_units(id),receiving_department_name varchar(500),initiated_on date NOT NULL,
        customer_code varchar(128),order_number varchar(128),sales_delivery_id uuid,shop_name varchar(200),shipping_on date,
        item_codes jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(item_codes)='array'),
        product_files jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(product_files)='array'),evidence_files jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(evidence_files)='array'),
        description varchar(4000),quantity integer NOT NULL DEFAULT 0 CHECK(quantity>=0),estimated_amount numeric(18,2) CHECK(estimated_amount>=0),
        actual_amount numeric(18,2) CHECK(actual_amount>=0),actual_amount_manually_changed boolean NOT NULL DEFAULT false,
        severity_level_id uuid,subcategory_id uuid,supplier_name varchar(200),
        sop_situation varchar(40) CHECK(sop_situation IN('RULE_DEVIATION','RULE_FOLLOWED','RULE_UNCLEAR','UNKNOWN','NOT_APPLICABLE')),
        sop_files jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(sop_files)='array'),
        no_personnel_acknowledged boolean NOT NULL DEFAULT false,
        company_ratio numeric(4,1) CHECK(company_ratio BETWEEN 0 AND 100),department_ratio numeric(4,1) CHECK(department_ratio BETWEEN 0 AND 100),
        personnel_ratio numeric(4,1) CHECK(personnel_ratio BETWEEN 0 AND 100),third_party_ratio numeric(4,1) CHECK(third_party_ratio BETWEEN 0 AND 100),
        company_amount numeric(18,2) CHECK(company_amount>=0),department_amount numeric(18,2) CHECK(department_amount>=0),
        personnel_amount numeric(18,2) CHECK(personnel_amount>=0),third_party_amount numeric(18,2) CHECK(third_party_amount>=0),
        incident_nature varchar(16) CHECK(incident_nature IN('A','B','C','SUPPLIER','REVIEW')),reasoning varchar(20000),corrective_action varchar(4000),corrective_due_on date,
        current_stage varchar(40),workflow_instance_id uuid,workflow_definition_snapshot jsonb,latest_ai_run_id uuid,
        submitted_at timestamptz,archived_at timestamptz,deleted_at timestamptz,
        created_by uuid NOT NULL REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now(),updated_by varchar NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),version integer NOT NULL DEFAULT 1 CHECK(version>0),
        UNIQUE(tenant_id,id),UNIQUE(tenant_id,document_no),
        FOREIGN KEY(tenant_id,category_code) REFERENCES abnormal_major_categories(tenant_id,code),
        FOREIGN KEY(tenant_id,severity_level_id) REFERENCES incident_severity_levels(tenant_id,id),
        FOREIGN KEY(tenant_id,subcategory_id) REFERENCES abnormal_expense_categories(tenant_id,id),
        FOREIGN KEY(tenant_id,workflow_instance_id,id) REFERENCES abnormal_workflow_instances(tenant_id,id,business_id),
        CHECK(document_no IS NULL OR document_no ~ '^YCWL[0-9]{11}$'),
        CHECK(status='DRAFT' OR document_no IS NOT NULL),
        CHECK(status<>'ARCHIVED' OR (archived_at IS NOT NULL AND actual_amount IS NOT NULL AND company_ratio IS NOT NULL AND department_ratio IS NOT NULL AND personnel_ratio IS NOT NULL AND third_party_ratio IS NOT NULL
          AND company_ratio+department_ratio+personnel_ratio+third_party_ratio=100 AND company_amount IS NOT NULL AND department_amount IS NOT NULL AND personnel_amount IS NOT NULL AND third_party_amount IS NOT NULL
          AND company_amount+department_amount+personnel_amount+third_party_amount=actual_amount))
      );
      CREATE INDEX ix_extra_logistics_list ON extra_logistics_expenses(tenant_id,status,initiated_on DESC,id) WHERE deleted_at IS NULL;
      CREATE INDEX ix_extra_logistics_order ON extra_logistics_expenses(tenant_id,customer_code,order_number);
      CREATE TABLE extra_logistics_departments(
        id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,expense_id uuid NOT NULL,sort_order integer NOT NULL,
        primary_department_id uuid REFERENCES organization_units(id),primary_department_name varchar(500),secondary_department_id uuid REFERENCES organization_units(id),secondary_department_name varchar(500),
        leader_id uuid REFERENCES users(id),leader_name varchar(200),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),version integer NOT NULL DEFAULT 1,
        UNIQUE(tenant_id,id),UNIQUE(tenant_id,expense_id,id),FOREIGN KEY(tenant_id,expense_id) REFERENCES extra_logistics_expenses(tenant_id,id)
      );
      CREATE INDEX ix_extra_logistics_departments ON extra_logistics_departments(tenant_id,expense_id,sort_order,id);
      CREATE TABLE extra_logistics_personnel(
        id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,expense_id uuid NOT NULL,department_row_id uuid NOT NULL,
        user_id uuid REFERENCES users(id),user_name varchar(200),original_position varchar(200),position varchar(200),duties varchar(4000),sort_order integer NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),version integer NOT NULL DEFAULT 1,
        UNIQUE(tenant_id,id),FOREIGN KEY(tenant_id,expense_id,department_row_id) REFERENCES extra_logistics_departments(tenant_id,expense_id,id),FOREIGN KEY(tenant_id,expense_id) REFERENCES extra_logistics_expenses(tenant_id,id)
      );
      CREATE INDEX ix_extra_logistics_personnel ON extra_logistics_personnel(tenant_id,expense_id,sort_order,id);
      CREATE TABLE extra_logistics_expense_stages(tenant_id varchar(64) NOT NULL,expense_id uuid NOT NULL,stage_id uuid NOT NULL,
        PRIMARY KEY(tenant_id,expense_id,stage_id),FOREIGN KEY(tenant_id,expense_id) REFERENCES extra_logistics_expenses(tenant_id,id),FOREIGN KEY(tenant_id,stage_id) REFERENCES abnormal_occurrence_stages(tenant_id,id));
      CREATE TABLE extra_logistics_attachments(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,expense_id uuid,
        object_key text NOT NULL,name varchar(255) NOT NULL,mime_type varchar(128) NOT NULL,size integer NOT NULL CHECK(size>0),sha256 varchar(64) NOT NULL,
        purpose varchar(16) NOT NULL CHECK(purpose IN('PRODUCT','EVIDENCE','SOP')),
        extraction_status varchar(20) NOT NULL DEFAULT 'PENDING' CHECK(extraction_status IN('PENDING','READ','UNAVAILABLE','FAILED')),
        extraction_attempts integer NOT NULL DEFAULT 0 CHECK(extraction_attempts BETWEEN 0 AND 3),extraction_lease_token uuid,extraction_lease_until timestamptz,extracted_at timestamptz,
        extracted_text text,extraction_error varchar(100),original_name varchar(255) NOT NULL,compressed boolean NOT NULL DEFAULT false,
        created_by uuid NOT NULL REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(tenant_id,id),
        FOREIGN KEY(tenant_id,expense_id) REFERENCES extra_logistics_expenses(tenant_id,id),CHECK(purpose<>'PRODUCT' OR size<=10485760));
      CREATE INDEX ix_extra_logistics_evidence_pending ON extra_logistics_attachments(tenant_id,created_at,id) WHERE extraction_status='PENDING';
      CREATE TABLE extra_logistics_responsibility_decisions(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,expense_id uuid NOT NULL,
        subject_type varchar(20) NOT NULL CHECK(subject_type IN('DEPARTMENT','PERSONNEL','THIRD_PARTY')),subject_id varchar(200) NOT NULL,subject_name varchar(500) NOT NULL,
        input_content_version integer NOT NULL CHECK(input_content_version>0),
        primary_department_id uuid REFERENCES organization_units(id),secondary_department_id uuid REFERENCES organization_units(id),primary_department_name varchar(500),secondary_department_name varchar(500),position_snapshot varchar(200),department_snapshots jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(department_snapshots)='array'),
        confirmation_status varchar(20) NOT NULL CHECK(confirmation_status IN('SUGGESTED','CONFIRMED','EXCLUDED')),
        responsibility_nature varchar(200) NOT NULL,facts varchar(4000) NOT NULL,causality varchar(4000) NOT NULL,
        rule_references jsonb NOT NULL DEFAULT '[]',evidence_ids jsonb NOT NULL DEFAULT '[]',ratio numeric(4,1) CHECK(ratio BETWEEN 0 AND 100),amount numeric(18,2) CHECK(amount>=0),
        confirmed_by uuid REFERENCES users(id),confirmed_at timestamptz,confirmed_content_version integer,
        ai_run_id uuid,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),version integer NOT NULL DEFAULT 1,
        UNIQUE(tenant_id,id),UNIQUE(tenant_id,expense_id,input_content_version,subject_type,subject_id),FOREIGN KEY(tenant_id,expense_id) REFERENCES extra_logistics_expenses(tenant_id,id),
        CHECK(confirmation_status<>'CONFIRMED' OR (confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL AND confirmed_content_version IS NOT NULL)));
      ALTER TABLE abnormal_workflow_instances ADD COLUMN archived_snapshot jsonb;
      CREATE FUNCTION abnormal_archive_copy_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD.archived_snapshot IS NOT NULL AND NEW.archived_snapshot IS DISTINCT FROM OLD.archived_snapshot THEN RAISE EXCEPTION 'ABNORMAL_ARCHIVE_COPY_IMMUTABLE';END IF;RETURN NEW;END;$$;
      CREATE TRIGGER abnormal_archive_copy_immutable BEFORE UPDATE ON abnormal_workflow_instances FOR EACH ROW EXECUTE FUNCTION abnormal_archive_copy_immutable();
      CREATE TABLE extra_logistics_daily_counters(tenant_id varchar(64) NOT NULL,business_date date NOT NULL,last_number integer NOT NULL CHECK(last_number BETWEEN 1 AND 999),PRIMARY KEY(tenant_id,business_date));
      CREATE TABLE abnormal_expense_command_receipts(tenant_id varchar(64) NOT NULL,actor_id uuid NOT NULL REFERENCES users(id),command_key varchar(200) NOT NULL,
        body_hash varchar(64) NOT NULL,result jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(tenant_id,actor_id,command_key));
      CREATE TABLE abnormal_expense_import_previews(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,actor_id uuid NOT NULL REFERENCES users(id),
        resource varchar(100) NOT NULL,file_sha256 varchar(64) NOT NULL,commands jsonb NOT NULL,expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes',
        result jsonb,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(tenant_id,id));
      CREATE TABLE extra_logistics_ai_worker_health(tenant_id varchar(64) NOT NULL,worker_id uuid NOT NULL,enabled boolean NOT NULL,running boolean NOT NULL,
        heartbeat_at timestamptz NOT NULL,last_tick timestamptz,last_success timestamptz,error_code varchar(80),PRIMARY KEY(tenant_id,worker_id));
      CREATE INDEX ix_extra_logistics_ai_heartbeat ON extra_logistics_ai_worker_health(tenant_id,heartbeat_at DESC);
      CREATE TABLE extra_logistics_ai_jobs(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,expense_id uuid NOT NULL,content_version integer NOT NULL,
        requested_by uuid NOT NULL REFERENCES users(id),status varchar(16) NOT NULL CHECK(status IN('QUEUED','PROCESSING','RETRY','SUCCESS','FAILED','STALE')),
        attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),next_attempt_at timestamptz NOT NULL DEFAULT now(),lease_token uuid,lease_until timestamptz,
        last_error_code varchar(100),created_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz,UNIQUE(tenant_id,id),UNIQUE(tenant_id,expense_id,content_version),
        FOREIGN KEY(tenant_id,expense_id) REFERENCES extra_logistics_expenses(tenant_id,id));
      CREATE INDEX ix_extra_logistics_ai_claim ON extra_logistics_ai_jobs(status,next_attempt_at) WHERE status IN('QUEUED','RETRY','PROCESSING');
      CREATE TABLE extra_logistics_ai_attempt_inputs(tenant_id varchar(64) NOT NULL,job_id uuid NOT NULL,attempt integer NOT NULL CHECK(attempt BETWEEN 1 AND 3),
        query_actor_id uuid NOT NULL REFERENCES users(id),authorization_sha256 varchar(64) NOT NULL,input_sha256 varchar(64) NOT NULL,skill_sha256 varchar(64) NOT NULL,schema_sha256 varchar(64) NOT NULL,input_snapshot jsonb NOT NULL,policy_references jsonb NOT NULL,
        captured_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(tenant_id,job_id,attempt),FOREIGN KEY(tenant_id,job_id) REFERENCES extra_logistics_ai_jobs(tenant_id,id));
      CREATE TABLE extra_logistics_ai_runs(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,expense_id uuid NOT NULL,job_id uuid NOT NULL,content_version integer NOT NULL,attempt integer NOT NULL,
        status varchar(16) NOT NULL CHECK(status IN('SUCCESS','FAILED','STALE')),model_alias varchar(100) NOT NULL,model_id varchar(100),provider varchar(100),
        input_snapshot jsonb,analysis jsonb,error_code varchar(100),input_tokens integer CHECK(input_tokens>=0),output_tokens integer CHECK(output_tokens>=0),
        cost_amount numeric(20,8),cost_currency varchar(10),price_version varchar(100),started_at timestamptz NOT NULL,finished_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(tenant_id,id),UNIQUE(tenant_id,job_id,attempt),
        FOREIGN KEY(tenant_id,expense_id) REFERENCES extra_logistics_expenses(tenant_id,id),FOREIGN KEY(tenant_id,job_id) REFERENCES extra_logistics_ai_jobs(tenant_id,id));
      ALTER TABLE extra_logistics_expenses ADD FOREIGN KEY(tenant_id,latest_ai_run_id) REFERENCES extra_logistics_ai_runs(tenant_id,id);
      ALTER TABLE extra_logistics_responsibility_decisions ADD FOREIGN KEY(tenant_id,ai_run_id) REFERENCES extra_logistics_ai_runs(tenant_id,id);
      CREATE TABLE extra_logistics_approval_tasks(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,expense_id uuid NOT NULL,workflow_instance_id uuid NOT NULL,stage_key varchar(40) NOT NULL,
        review_snapshot jsonb NOT NULL DEFAULT '{}',review_round integer NOT NULL DEFAULT 0 CHECK(review_round>=0),assignee_id uuid NOT NULL REFERENCES users(id),represented_roles jsonb NOT NULL,content_version integer NOT NULL,
        status varchar(16) NOT NULL CHECK(status IN('PENDING','APPROVED','RETURNED','TIMED_OUT','CANCELLED')),
        due_at timestamptz NOT NULL,completed_at timestamptz,created_by uuid REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now(),updated_by varchar NOT NULL DEFAULT 'system',updated_at timestamptz NOT NULL DEFAULT now(),version integer NOT NULL DEFAULT 1,
        UNIQUE(tenant_id,id),FOREIGN KEY(tenant_id,expense_id) REFERENCES extra_logistics_expenses(tenant_id,id),FOREIGN KEY(tenant_id,workflow_instance_id,expense_id) REFERENCES abnormal_workflow_instances(tenant_id,id,business_id));
      CREATE UNIQUE INDEX ux_extra_logistics_pending_approver ON extra_logistics_approval_tasks(tenant_id,expense_id,stage_key,assignee_id) WHERE status='PENDING';
      CREATE INDEX ix_extra_logistics_task_assignee ON extra_logistics_approval_tasks(tenant_id,assignee_id,created_at DESC,id);
      CREATE INDEX ix_extra_logistics_task_due ON extra_logistics_approval_tasks(tenant_id,due_at,id) WHERE status='PENDING';
      CREATE TABLE extra_logistics_approval_events(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,expense_id uuid NOT NULL,task_id uuid,
        workflow_instance_id uuid,stage_key varchar(40),actor_id uuid REFERENCES users(id),event_type varchar(40) NOT NULL,opinion varchar(4000),change_reason varchar(4000),
        content_version integer NOT NULL,before_json jsonb,after_json jsonb,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(tenant_id,id),
        FOREIGN KEY(tenant_id,expense_id) REFERENCES extra_logistics_expenses(tenant_id,id),FOREIGN KEY(tenant_id,task_id) REFERENCES extra_logistics_approval_tasks(tenant_id,id),FOREIGN KEY(tenant_id,workflow_instance_id,expense_id) REFERENCES abnormal_workflow_instances(tenant_id,id,business_id));
      CREATE INDEX ix_extra_logistics_approval_history ON extra_logistics_approval_events(tenant_id,workflow_instance_id,created_at,id);
      CREATE INDEX ix_extra_logistics_approval_task_history ON extra_logistics_approval_events(tenant_id,task_id,created_at,id);
      CREATE TABLE abnormal_policy_references(tenant_id varchar(64) NOT NULL,resource varchar(100) NOT NULL,record_id uuid NOT NULL,expense_id uuid NOT NULL,
        captured_version integer NOT NULL,captured_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(tenant_id,resource,record_id,expense_id,captured_version),
        FOREIGN KEY(tenant_id,expense_id) REFERENCES extra_logistics_expenses(tenant_id,id));
      CREATE FUNCTION abnormal_v51_append_only() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'ABNORMAL_HISTORY_IMMUTABLE';END;$$;
      CREATE TRIGGER abnormal_workflow_definitions_immutable BEFORE UPDATE OR DELETE ON abnormal_workflow_definitions FOR EACH ROW EXECUTE FUNCTION abnormal_v51_append_only();
      CREATE TRIGGER extra_logistics_ai_runs_immutable BEFORE UPDATE OR DELETE ON extra_logistics_ai_runs FOR EACH ROW EXECUTE FUNCTION abnormal_v51_append_only();
      CREATE TRIGGER extra_logistics_ai_attempt_inputs_immutable BEFORE UPDATE OR DELETE ON extra_logistics_ai_attempt_inputs FOR EACH ROW EXECUTE FUNCTION abnormal_v51_append_only();
      CREATE TRIGGER extra_logistics_approval_events_immutable BEFORE UPDATE OR DELETE ON extra_logistics_approval_events FOR EACH ROW EXECUTE FUNCTION abnormal_v51_append_only();
    `);
    for(const table of ['abnormal_workflow_definitions','abnormal_workflow_instances','extra_logistics_expenses','extra_logistics_departments','extra_logistics_personnel','extra_logistics_expense_stages','extra_logistics_attachments','extra_logistics_responsibility_decisions','extra_logistics_daily_counters','abnormal_expense_command_receipts','abnormal_expense_import_previews','extra_logistics_ai_worker_health','extra_logistics_ai_jobs','extra_logistics_ai_attempt_inputs','extra_logistics_ai_runs','extra_logistics_approval_tasks','extra_logistics_approval_events','abnormal_policy_references'])await r.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;CREATE POLICY tenant_isolation ON ${table} USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true))`);
    const tenants:Array<{tenant_id:string}>=await r.query("SELECT DISTINCT tenant_id FROM users WHERE tenant_id IS NOT NULL AND btrim(tenant_id)<>''");
    const definition={schemaVersion:1,entry:'DEPARTMENT',deadline:{value:5,unit:'CALENDAR_DAY',timeZone:'Asia/Shanghai'},nodes:[{key:'DEPARTMENT',mode:'PARALLEL',actorSource:'DOCUMENT_DEPARTMENT_LEADERS',next:'MARKETING_FINANCE'},{key:'MARKETING_FINANCE',mode:'PARALLEL',actorSource:['MARKETING','FINANCE'],next:'ZHU_YONGYUAN'},{key:'ZHU_YONGYUAN',mode:'SERIAL',actorSource:'ZHU_YONGYUAN',next:'LIU_LIQIU'},{key:'LIU_LIQIU',mode:'SERIAL',actorSource:'LIU_LIQIU',condition:{key:'ACTUAL_AMOUNT_GT',value:'5000.00',then:'LIU_YIXIANG',else:'FINISH'}},{key:'LIU_YIXIANG',mode:'SERIAL',actorSource:'LIU_YIXIANG',next:'FINISH'}],cc:['CC_HUANG_KAILIANG','CC_JIANG_CAI_E'],archiveRequires:'CURRENT_CONTENT_HUMAN_FINANCIAL_AND_RESPONSIBILITY_CONFIRMATION'};
    for(const {tenant_id} of tenants){
      await r.query("SELECT set_config('app.tenant_id',$1,true)",[tenant_id]);
      await r.query("INSERT INTO abnormal_workflow_definitions(tenant_id,definition_code,definition_version,name,definition) VALUES($1,'EXTRA_LOGISTICS_APPROVAL',1,'额外运杂费审批',$2::jsonb) ON CONFLICT DO NOTHING",[tenant_id,JSON.stringify(definition)]);
      await r.query("INSERT INTO notification_rules(tenant_id,rule_key,name,event_type,channel,resource,recipient_rule,enabled,config,module_code) VALUES($1,'extra_logistics_workflow','额外运杂费流程通知','abnormal.expense.workflow_changed','WECHAT_WORK','extra-logistics-expenses','EXTRA_LOGISTICS_CURRENT_RECIPIENT',true,'{}'::jsonb,'abnormal-expense') ON CONFLICT(tenant_id,rule_key) DO NOTHING",[tenant_id]);
    }

  }
  async down(){throw Error('保留正式费用、附件、审批及AI运行历史；禁止破坏性自动回退。');}
}

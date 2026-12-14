import type { MigrationInterface, QueryRunner } from 'typeorm';

const rules=[
  ['NATURE','事故性质判定','核对原始事实、过失、因果及不可抗力','A公司50%，B公司70%，C公司100%，其余归责任人','第5条'],
  ['BASE','默认岗位比例','使用整单损失级别，禁止按部门金额降级','第8条适用岗位合计100%，不适用为0','第8条'],
  ['ADJUST','岗位比例调整','逐项说明职责、偏差、因果、证据及制度依据','只能调整适用岗位比例，合计100%','第8.1条'],
  ['SKILL','无SOP判定','核实基本技能、培训告知及管理职责，缺件不等于无规则','事实不足退回补充，不定金额','第4条及V6.2 §11.3'],
  ['HISTORY','历史责任分析','区分总次数、大类次数与已确认同因重复','次数不是处罚系数','第5条及V6.2 §11.4'],
  ['DEPARTMENT','部门金额约束','全部分类的同一实际部门来源合并','不得改动已判定的分担金额','第7条及V6.2 §8'],
  ['DIRECT','多直接责任人','核对真实成员及人数','岗位总额按人数均分','V6.2 §12'],
  ['VACANT','无人员岗位','适用岗位未填仍保留','不得转嫁或自动扣款','V6.2 §8.7'],
  ['CENTS','金额精度','核验分类、部门、人员池、岗位及每人','按分采用最大余数法','V6.2 §12.6'],
  ['SPECIAL','特殊制度约束','合同、争议、月工资上限和分期需人工核验','不强制套用固定比例或重复计费','第5.1、5.2及8条备注'],
  ['REVIEW','人工审核','送达、申诉及整单审批完成后方可生效','不得自动处罚或执行扣款','V6.2 §14–15']
];
const base=`id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),created_by uuid REFERENCES users(id),
  updated_by varchar NOT NULL DEFAULT 'classified-expense-v62',UNIQUE(tenant_id,id)`;
export class ClassifiedExpense1797206460000 implements MigrationInterface {
  async up(r:QueryRunner){
    await r.query(`
      ALTER TABLE abnormal_expense_categories ADD COLUMN previous_label text;
      CREATE TABLE abnormal_ai_amount_rules(${base},rule_code varchar(80) NOT NULL,rule_name text NOT NULL,step text NOT NULL,
        conditions text NOT NULL,principle text NOT NULL,calculation text NOT NULL,allowed_fields text NOT NULL,forbidden_fields text NOT NULL,
        required_evidence text NOT NULL,policy_reference text NOT NULL,rule_version text NOT NULL,sort_order int NOT NULL,
        is_enabled boolean NOT NULL DEFAULT true,deleted_at timestamptz);
      CREATE UNIQUE INDEX ai_rule_key ON abnormal_ai_amount_rules(tenant_id,rule_code) WHERE deleted_at IS NULL;
      CREATE TABLE classified_expenses(${base},document_no varchar(15) NOT NULL,initiator_id uuid NOT NULL REFERENCES users(id),
        loss numeric(18,2) NOT NULL CHECK(loss>0),application jsonb NOT NULL,status text NOT NULL DEFAULT 'ACTIVE',
        revision int NOT NULL DEFAULT 1, previous_applications jsonb NOT NULL DEFAULT '[]', lifecycle jsonb, archived_at timestamptz,UNIQUE(tenant_id,document_no));
      CREATE TABLE classified_tasks(${base},root_id uuid NOT NULL,revision int NOT NULL DEFAULT 1,
        kind text NOT NULL CHECK(kind IN ('DEPARTMENT','PERSONAL','FINAL','APPEAL','REVIEW')),
        number varchar(32) NOT NULL,parent_id uuid,category_id uuid,unit_id uuid REFERENCES organization_units(id),
        assignee_id uuid REFERENCES users(id),status text NOT NULL,amount numeric(18,2) NOT NULL CHECK(amount>=0),
        ratio numeric(7,4) CHECK(ratio BETWEEN 0 AND 100),payload jsonb NOT NULL DEFAULT '{}',
        delivered_at timestamptz,deadline timestamptz,decision_version int NOT NULL DEFAULT 1 CHECK(decision_version>=1),UNIQUE(tenant_id,root_id,id),UNIQUE(tenant_id,number,revision,decision_version),
        FOREIGN KEY(tenant_id,root_id) REFERENCES classified_expenses(tenant_id,id),
        FOREIGN KEY(tenant_id,root_id,parent_id) REFERENCES classified_tasks(tenant_id,root_id,id),
        FOREIGN KEY(tenant_id,category_id) REFERENCES abnormal_expense_categories(tenant_id,id));
      CREATE UNIQUE INDEX classified_one_category ON classified_tasks(tenant_id,root_id,revision,category_id) WHERE kind='DEPARTMENT';
      CREATE UNIQUE INDEX classified_one_personal ON classified_tasks(tenant_id,root_id,revision,unit_id) WHERE kind='PERSONAL';
      CREATE UNIQUE INDEX classified_one_appeal ON classified_tasks(tenant_id,parent_id,revision) WHERE kind='APPEAL';
      CREATE UNIQUE INDEX classified_one_review ON classified_tasks(tenant_id,root_id,revision) WHERE kind='REVIEW';
      CREATE INDEX classified_inbox ON classified_tasks(tenant_id,assignee_id,status);
      CREATE TABLE classified_shares(${base},root_id uuid NOT NULL,department_id uuid NOT NULL,personal_id uuid,
        unit_id uuid REFERENCES organization_units(id),role text NOT NULL,reference numeric(7,4) NOT NULL,
        ratio numeric(7,4) NOT NULL CHECK(ratio BETWEEN 0 AND 100),amount numeric(18,2) NOT NULL CHECK(amount>=0),adjustment text,
        UNIQUE(tenant_id,department_id,role),FOREIGN KEY(tenant_id,root_id,department_id) REFERENCES classified_tasks(tenant_id,root_id,id),
        FOREIGN KEY(tenant_id,root_id,personal_id) REFERENCES classified_tasks(tenant_id,root_id,id));
      CREATE TABLE classified_ai_runs(${base},personal_id uuid NOT NULL,revision int NOT NULL,attempt int NOT NULL,
        input jsonb NOT NULL,output jsonb,model text NOT NULL,status text NOT NULL,usage jsonb,
        UNIQUE(tenant_id,personal_id,revision,attempt),FOREIGN KEY(tenant_id,personal_id) REFERENCES classified_tasks(tenant_id,id));
      ALTER TABLE extra_logistics_attachments ADD COLUMN classified_id uuid,
        ADD FOREIGN KEY(tenant_id,classified_id) REFERENCES classified_expenses(tenant_id,id),
        ADD CHECK(expense_id IS NULL OR classified_id IS NULL);
      CREATE INDEX classified_files ON extra_logistics_attachments(tenant_id,classified_id) WHERE classified_id IS NOT NULL;
    `);
    for(const table of ['abnormal_ai_amount_rules','classified_expenses','classified_tasks','classified_shares','classified_ai_runs']){
      await r.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON ${table} USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true))`);
    }
    for(const {tenant_id:tenant} of await r.query('SELECT DISTINCT tenant_id FROM users WHERE tenant_id IS NOT NULL')){
      await r.query("SELECT set_config('app.tenant_id',$1,true)",[tenant]);
      await r.query(`UPDATE abnormal_expense_categories SET previous_label=sub_category,
        sub_category=CASE WHEN sub_category='交付原因' THEN '交期原因' ELSE '客户原因' END,version=version+1,updated_at=now(),updated_by='classified-expense-v62'
        WHERE tenant_id=$1 AND major_category_code='EXTRA_LOGISTICS' AND deleted_at IS NULL AND sub_category IN ('交付原因','其它原因')`,[tenant]);
      for(const [i,[code,name,logic,formula,basis]] of rules.entries()){
        await r.query(`INSERT INTO abnormal_ai_amount_rules(tenant_id,rule_code,rule_name,step,conditions,principle,calculation,allowed_fields,forbidden_fields,required_evidence,policy_reference,rule_version,sort_order)
          VALUES($1,$2,$3,$4,$5,$5,$6,'事故性质建议及适用岗位比例','原始事实、分类、部门、人员身份、审批和金额','本案有效事实、制度及可追溯证据',$7,'6.2',$8) ON CONFLICT DO NOTHING`,
          [tenant,code,name,String(i+1),logic,formula,basis,i+1]);
      }
      // Bind verified organization identities only once. The existing MARKETING role refers to the parent.
      await r.query(`INSERT INTO abnormal_workflow_roles(tenant_id,role_code,department_id)
        SELECT $1::varchar,role_code,(array_agg(d.id))[1] FROM organization_units d JOIN organization_units parent ON parent.id=d.parent_id
        JOIN (VALUES ('QUALITY_CENTER','质量中心','凯南'),('PLANNING_CENTER','计划中心','凯南'),('CUSTOMER_CENTER','营销中心','营销中心')) x(role_code,unit_name,parent_name)
          ON d.name=unit_name AND parent.name=parent_name
        WHERE d.enabled AND parent.enabled AND EXISTS(SELECT FROM users u WHERE u.tenant_id=$1 AND u.enabled AND d.leader_user_ids ? u.id::text
          AND (role_code<>'CUSTOMER_CENTER' OR u.display_name='林杨凤'))
        GROUP BY role_code HAVING count(*)=1 ON CONFLICT DO NOTHING`,[tenant]);
      await r.query(`INSERT INTO abnormal_workflow_roles(tenant_id,role_code,user_ids)
        SELECT $1::varchar,'GENERAL_MANAGER',jsonb_agg(u.id) FROM users u JOIN abnormal_workflow_roles r ON r.tenant_id=u.tenant_id AND r.user_ids ? u.id::text
        WHERE u.tenant_id=$1 AND u.enabled AND u.position='总经理' AND r.role_code='LIU_YIXIANG' AND r.is_enabled AND r.deleted_at IS NULL
        HAVING count(*)=1 ON CONFLICT DO NOTHING`,[tenant]);
    }
  }
  async down(){throw Error('保留分类、审批和判责版本，禁止自动删除');}
}

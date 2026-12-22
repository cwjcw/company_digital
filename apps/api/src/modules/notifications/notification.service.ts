import { OrderAllocationDeliveryService } from "./order-allocation.delivery.service";
import { ConflictException, Injectable, Optional } from "@nestjs/common";
import { createHash } from "node:crypto";
import { DataSource, EntityManager } from "typeorm";
import {
  EQUIPMENT_RESPONSIBLE_RECIPIENT_RULE,
  ABNORMAL_JUDGE_RECIPIENT_RULE,
  FIXED_USERS_RECIPIENT_RULE,
  EXTRA_LOGISTICS_EVENT,
  EXTRA_LOGISTICS_RECIPIENT_RULE,
  notificationEventDefinition
} from "./notification-event.registry";
import type {
  NotificationActor,
  NotificationClaim,
  NotificationDeliveryResult,
  NotificationEnqueueResult,
  NotificationEventDefinition,
  NotificationEventInput,
  NotificationOutboxInput,
  NotificationRuleInput,
  NotificationRecipientTarget,
  NotificationFileDelivery,
  NotificationGroupEventComponent
} from "./notification.types";
import { decryptGroupWebhook } from "./group-webhook.crypto";

const MAX_ERROR_LENGTH = 4000;
const DEFAULT_LOCK_TIMEOUT_SECONDS = 300;

type NotificationRuleRow = Record<string, unknown> & {
  id: string;
  resource?: string;
  recipient_rule?: string;
  config?: Record<string, unknown>;
};

@Injectable()
export class NotificationService {
  private financeFiles?: NotificationFileDelivery;
  constructor(private readonly dataSource: DataSource, @Optional() private readonly allocationDelivery?: OrderAllocationDeliveryService) {}

  registerFinanceFiles(handler: NotificationFileDelivery) { this.financeFiles = handler; }
  async financeAttachment(tenantId: string, outboxId: string, attachmentId: string, workerId: string) {
    this.requireJobIdentity(tenantId, outboxId, workerId);
    if (!this.financeFiles) throw new ConflictException("财务附件服务未配置");
    return this.financeFiles.attachment(tenantId, outboxId, attachmentId, workerId);
  }
  configuredRecipientUsers(manager: EntityManager, tenantId: string, targets: NotificationRecipientTarget[]) {
    return this.resolveConfiguredRecipients(manager, targets, tenantId);
  }

  async upsertRule(tenantId: string, input: NotificationRuleInput, actor: NotificationActor, manager?: EntityManager) {
    this.requireTenant(tenantId);
    this.requireText(input.ruleKey, "ruleKey", 128);
    this.requireText(input.name, "name", 255);
    this.requireText(input.eventType, "eventType", 128);
    this.requireText(input.channel, "channel", 64);
    const resource = input.resource ?? "notification";
    const recipientRule = input.recipientRule ?? "NONE";
    this.requireText(resource, "resource", 128);
    this.requireText(recipientRule, "recipientRule", 128);
    return this.withManager(tenantId, manager, async (scoped) => {
      const rows = await scoped.query(`
        INSERT INTO notification_rules(tenant_id,rule_key,name,event_type,channel,resource,recipient_rule,enabled,config,created_by,updated_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::uuid,$10::uuid)
        ON CONFLICT(tenant_id,rule_key) DO UPDATE SET
          name=EXCLUDED.name,event_type=EXCLUDED.event_type,channel=EXCLUDED.channel,
          resource=EXCLUDED.resource,recipient_rule=EXCLUDED.recipient_rule,
          enabled=EXCLUDED.enabled,config=EXCLUDED.config,updated_by=EXCLUDED.updated_by,
          updated_at=now(),version=notification_rules.version+1
        RETURNING *`,
      [tenantId, input.ruleKey, input.name, input.eventType, input.channel, resource, recipientRule,
        input.enabled ?? true, JSON.stringify(input.config ?? {}), actor.userId]);
      return rows[0];
    });
  }

  /** 入队可接收业务写事务的 EntityManager，使业务行和通知事件能够同事务提交。 */
  async enqueue(tenantId: string, input: NotificationOutboxInput, manager?: EntityManager): Promise<NotificationEnqueueResult> {
    this.requireTenant(tenantId);
    if (input.ruleId) this.requireText(input.ruleId, "ruleId", 64);
    this.requireText(input.eventType, "eventType", 128);
    this.requireText(input.channel, "channel", 64);
    this.requireText(input.dedupKey, "dedupKey", 255);
    return this.withManager(tenantId, manager, async (scoped) => {
      const inserted = await scoped.query(`
        INSERT INTO notification_outbox(
          tenant_id,notification_rule_id,event_type,channel,dedup_key,payload,created_by,updated_by
        ) VALUES($1,$2::uuid,$3,$4,$5,$6::jsonb,$7::uuid,$7::uuid)
        ON CONFLICT(tenant_id,dedup_key) DO NOTHING
        RETURNING *`,
      [tenantId, input.ruleId ?? null, input.eventType, input.channel, input.dedupKey, JSON.stringify(input.payload), input.createdBy ?? null]);
      if (inserted[0]) return { row: inserted[0], created: true };
      const existing = await scoped.query("SELECT * FROM notification_outbox WHERE tenant_id=$1 AND dedup_key=$2", [tenantId, input.dedupKey]);
      return { row: existing[0], created: false };
    });
  }

  /** 写入不解析接收人的领域事件；后续规则/Dispatcher 可在消费阶段完成路由。 */
  async enqueueEvent(tenantId: string, input: NotificationEventInput, manager?: EntityManager) {
    return this.enqueue(tenantId, {
      ruleId: input.ruleId ?? null, eventType: input.eventType, channel: input.channel ?? "UNASSIGNED",
      dedupKey: input.dedupKey, payload: input.payload, createdBy: input.createdBy
    }, manager);
  }

  /** A trusted internal producer submits one event and ordered text/image components; no webhook is accepted from callers. */
  async enqueueGroupEvent(tenantId: string, input: { eventType: string; dedupKey: string; components: NotificationGroupEventComponent[]; createdBy?: string | null }, manager?: EntityManager) {
    this.requireTenant(tenantId);
    const event = notificationEventDefinition(input.eventType);
    if (!event || event.defaultChannel !== "WECHAT_GROUP_WEBHOOK") throw new ConflictException("通知事件未注册群机器人渠道");
    this.requireText(input.dedupKey, "dedupKey", 255);
    if (!Array.isArray(input.components) || input.components.length < 1 || input.components.length > 3 || !["text", "markdown"].includes(input.components[0]?.type)) throw new ConflictException("日报组件顺序无效，必须先发送文字");
    const totalImageBytes = input.components.reduce((sum, component) => sum + (component.type === "image" ? Buffer.from(component.base64, "base64").length : 0), 0);
    if (totalImageBytes > 6 * 1024 * 1024) throw new ConflictException("日报图片总大小不能超过6MB");
    for (const component of input.components) {
      if (component.type === "image") {
        const bytes = Buffer.from(component.base64, "base64");
        if (!component.filename || component.filename.length > 255 || component.mimeType !== "image/png" || bytes.length < 8 || bytes.length > 4 * 1024 * 1024 || bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new ConflictException("设备日报只接受有效PNG图片（单张不超过4MB）");
      } else if (!component.content.trim() || Buffer.byteLength(component.content, "utf8") > 12000) throw new ConflictException("日报文字内容无效或超长");
    }
    return this.withManager(tenantId, manager, async scoped => {
      const [row] = await scoped.query(`INSERT INTO notification_outbox(tenant_id,event_type,channel,dedup_key,payload,created_by,updated_by)
        VALUES($1,$2,'WECHAT_GROUP_WEBHOOK',$3,'{}'::jsonb,$4::uuid,$4::uuid)
        ON CONFLICT(tenant_id,dedup_key) DO NOTHING RETURNING *`, [tenantId, input.eventType, input.dedupKey, input.createdBy ?? null]);
      if (!row) {
        const [existing] = await scoped.query("SELECT * FROM notification_outbox WHERE tenant_id=$1 AND dedup_key=$2", [tenantId, input.dedupKey]);
        return { row: existing, created: false };
      }
      for (let index = 0; index < input.components.length; index += 1) {
        const component = input.components[index];
        if (component.type === "image") {
          const bytes = Buffer.from(component.base64, "base64");
          await scoped.query(`INSERT INTO notification_event_components(tenant_id,notification_outbox_id,sequence,component_type,filename,mime_type,content,sha256)
            VALUES($1,$2::uuid,$3,'image',$4,'image/png',$5,$6)`, [tenantId, row.id, index + 1, component.filename, bytes, createHash("sha256").update(bytes).digest("hex")]);
        } else await scoped.query(`INSERT INTO notification_event_components(tenant_id,notification_outbox_id,sequence,component_type,content_text)
          VALUES($1,$2::uuid,$3,$4,$5)`, [tenantId, row.id, index + 1, component.type, component.content]);
      }
      return { row, created: true };
    });
  }

  /** 使用数据库行锁领取任务；锁超时的 PROCESSING 行可被后续 worker 恢复。 */
  async claim(tenantId: string, workerId: string, limit = 20, lockTimeoutSeconds = DEFAULT_LOCK_TIMEOUT_SECONDS) {
    this.requireTenant(tenantId); this.requireText(workerId, "workerId", 255);
    return this.withManager(tenantId, undefined, async (manager) => this.rowsOf(await manager.query(this.claimSql(), [tenantId, workerId, this.normalizeLimit(limit), this.normalizeTimeout(lockTimeoutSeconds)])));
  }

  /** Dispatcher 专用领取：规则匹配、接收人解析和 delivery attempt 创建均在 API 内完成。 */
  async claimForDispatcher(tenantId: string, workerId: string, limit = 10, lockTimeoutSeconds = DEFAULT_LOCK_TIMEOUT_SECONDS): Promise<NotificationClaim[]> {
    this.requireTenant(tenantId); this.requireText(workerId, "workerId", 255);
    return this.withManager(tenantId, undefined, async (manager) => {
      const rows = this.rowsOf(await manager.query(this.claimSql(), [tenantId, workerId, this.normalizeLimit(limit), this.normalizeTimeout(lockTimeoutSeconds)]));
      const claims: NotificationClaim[] = [];
      for (const outbox of rows as Array<Record<string, unknown>>) {
        // Retired legacy records remain readable; old assignments never become
        // live tasks again by re-enabling a notification rule or retrying a row.
        if(outbox.event_type==='workflow.abnormal.judgment_assigned'&&(await manager.query("SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('abnormal_responsibility_requests') AND tgname='tr_legacy_abnormal_readonly' AND tgenabled<>'D' LIMIT 1")).length){
          await this.quarantine(manager,tenantId,outbox,workerId,'LEGACY_ABNORMAL_COST_RETIRED','旧版异常费用流程已退役；历史数据仍可按原权限查看，请在新流程办理。');continue;
        }
        if (outbox.event_type === "notification.group_webhook.test") {
          const directClaims=await this.prepareDirectGroupWebhookTest(manager, tenantId, outbox);
          claims.push(...directClaims);
          if (!directClaims.length) await this.quarantine(manager, tenantId, outbox, workerId, "GROUP_WEBHOOK_TEST_TARGET_MISSING", "群机器人测试目标不可用");
          continue;
        }
        const eventDefinition = notificationEventDefinition(String(outbox.event_type ?? ""));
        if (!eventDefinition) {
          await this.quarantine(manager, tenantId, outbox, workerId, "UNREGISTERED_NOTIFICATION_EVENT", "通知事件未在 Notification Event Registry 注册");
          continue;
        }
        const rule = await this.resolveRule(manager, tenantId, outbox);
        if (rule && rule.resource !== eventDefinition.resourceCode) {
          await this.quarantine(manager, tenantId, outbox, workerId, "NOTIFICATION_EVENT_RESOURCE_MISMATCH", "通知规则资源与注册事件资源不一致");
          continue;
        }
        const recipientRule = String(rule?.recipient_rule ?? "");
        if (rule && !eventDefinition.allowedRecipientRules.includes(recipientRule)) {
          await this.quarantine(manager, tenantId, outbox, workerId, "UNSUPPORTED_RECIPIENT_RULE", "通知事件不允许使用该接收人规则");
          continue;
        }
        let payload = this.objectPayload(outbox.payload);
        const abnormalExpenseEvent = eventDefinition.resourceCode === "extra-logistics-expenses";
        const businessUsers = abnormalExpenseEvent&&rule ? await this.resolveRecipients(manager,tenantId,rule,eventDefinition,payload) : [];
        let testRoutingUsers: Array<Record<string,unknown>> | null = null;
        if (abnormalExpenseEvent) {
          const routed = await this.abnormalExpenseTestRoute(manager,tenantId,outbox,payload,workerId,businessUsers);
          if (routed === null) continue;
          if (routed) { payload=routed.payload;testRoutingUsers=routed.users; }
        }
        const groupFallback = rule ? this.renderContent(rule, eventDefinition, payload) : this.renderTemplate(eventDefinition.defaultTemplate, payload);
        const groupClaims = !testRoutingUsers && (eventDefinition.defaultChannel === "WECHAT_GROUP_WEBHOOK" || eventDefinition.allowGroupRoute === true)
          ? await this.prepareGroupWebhookClaims(manager, tenantId, outbox, groupFallback)
          : [];
        if (!rule && !groupClaims.length && !testRoutingUsers) {
          await this.quarantine(manager, tenantId, outbox, workerId, "NO_MATCHING_RULE", "没有匹配的启用通知规则或消息路由");
          continue;
        }
        if (rule && eventDefinition.eventType === "mps.order_allocation.batch_changed") {
          if (!this.allocationDelivery) throw new ConflictException("订单分配通知投递器未配置");
          await manager.query("SAVEPOINT allocation_delivery");
          try { claims.push(...await this.allocationDelivery.prepare(manager,tenantId,outbox,workerId)); }
          catch { await manager.query("ROLLBACK TO SAVEPOINT allocation_delivery"); await this.quarantine(manager,tenantId,outbox,workerId,"ALLOCATION_DELIVERY_PREPARATION_FAILED","订单分配通知快照或附件准备失败，请复核并重试"); }
          await manager.query("RELEASE SAVEPOINT allocation_delivery");
          continue;
        }
        const users = testRoutingUsers ?? (rule?(abnormalExpenseEvent?businessUsers:await this.resolveRecipients(manager,tenantId,rule,eventDefinition,payload)):[]);
        if(eventDefinition.eventType===EXTRA_LOGISTICS_EVENT&&(!users.length||users.some((user:Record<string,unknown>)=>user.enabled!==true||!String(user.wechatUserId??'').trim()))){
          await this.quarantine(manager,tenantId,outbox,workerId,'EXTRA_LOGISTICS_NOT_DELIVERABLE','异常单或任务状态已变化、接收人停用或未配置企业微信身份；请复核后在通知中心重试');continue;
        }
        if (rule && eventDefinition.eventType === "finance.monthly.daily_summary" && payload.financeReportFormat === 1) {
          await manager.query("SAVEPOINT finance_file_delivery");
          try {
            if (!this.financeFiles) throw new ConflictException("财务附件服务未配置");
            claims.push(...await this.financeFiles.prepare(manager, tenantId, outbox, workerId, users, value => this.renderContent(rule, eventDefinition, value)));
          } catch {
            await manager.query("ROLLBACK TO SAVEPOINT finance_file_delivery");
            await this.quarantine(manager, tenantId, outbox, workerId, "FINANCE_MONTHLY_ATTACHMENT_FAILED", "财务月度附件准备失败，请查看规则、接收人导出权限并重试");
          }
          await manager.query("RELEASE SAVEPOINT finance_file_delivery");
          continue;
        }
        if(eventDefinition.eventType==='workflow.abnormal.judgment_assigned'&&(!users.length||users.some((user:Record<string,unknown>)=>user.enabled!==true||!String(user.wechatUserId??'').trim()))){
          await this.quarantine(manager,tenantId,outbox,workerId,'ABNORMAL_JUDGE_NOT_DELIVERABLE','判定单已变更、判定人停用或未配置企业微信UserId；请复核后在通知中心重试');
          continue;
        }
        const deliveryRecipients = await this.prepareRecipientDeliveries(manager, tenantId, outbox, users);
        await manager.query(`
          UPDATE notification_outbox SET notification_rule_id=COALESCE($3::uuid,notification_rule_id),updated_at=now(),version=version+1
          WHERE tenant_id=$1 AND id=$2::uuid AND status='PROCESSING' AND locked_by=$4`, [tenantId, outbox.id, rule?.id ?? null, workerId]);
        if (!deliveryRecipients.length && !groupClaims.length) {
          await this.completeWithoutDelivery(manager, tenantId, outbox, workerId);
          continue;
        }
        if (deliveryRecipients.length && (rule || testRoutingUsers)) {
          const rendered=rule?this.renderContent(rule,eventDefinition,payload):this.renderTemplate(eventDefinition.defaultTemplate,payload);
          const content=testRoutingUsers?`【KDOS异常费用测试】本消息为测试阶段发送的消息。\n${rendered}\n原定业务接收人：${String(payload.testOriginalRecipient??"未指定")}\n当前流程节点：${String(payload.testStage??payload.stage??payload.kind??"异常费用流程")}\n测试批次/单据：${String(payload.testBatchLabel??"未生成批次")} / ${String(payload.documentNo??"待生成")}\n本消息为系统测试通知，不作为正式责任认定或经济处罚依据。`:rendered;
          claims.push({notificationId:String(outbox.id),messageType:"text",content,recipients:deliveryRecipients});
        }
        claims.push(...groupClaims);
      }
      return claims;
    });
  }

  async groupImageAttachment(tenantId: string, outboxId: string, componentId: string, workerId: string) {
    this.requireJobIdentity(tenantId, outboxId, workerId);
    return this.withManager(tenantId, undefined, async manager => {
      const [row] = await manager.query(`SELECT c.filename,c.mime_type,c.content FROM notification_event_components c
        JOIN notification_outbox o ON o.tenant_id=c.tenant_id AND o.id=c.notification_outbox_id
        JOIN notification_delivery_logs d ON d.tenant_id=o.tenant_id AND d.notification_outbox_id=o.id
          AND d.target_type='WECHAT_GROUP_WEBHOOK' AND d.status IN ('PENDING','PROCESSING')
        WHERE c.tenant_id=$1 AND o.id=$2::uuid AND c.id=$3::uuid AND c.component_type='image'
          AND o.status='PROCESSING' AND o.locked_by=$4`, [tenantId, outboxId, componentId, workerId]);
      if (!row) throw new ConflictException("群机器人图片不存在或投递租约已失效");
      return { filename: row.filename, mimeType: row.mime_type, content: row.content as Buffer };
    });
  }

  async markDeliverySuccess(tenantId: string, outboxId: string, workerId: string, result: NotificationDeliveryResult) {
    this.requireJobIdentity(tenantId, outboxId, workerId); this.requireText(result.deliveryId, "deliveryId", 64);
    return this.withManager(tenantId, undefined, async (manager) => {
      const rows = this.rowsOf(await manager.query(`
        UPDATE notification_delivery_logs AS delivery SET
          status='SENT',response_code=$5,response_json=NULL,error_message=NULL,
          errcode=$5,errmsg=$6,provider_message_id=$7,delivered_at=now()
        FROM notification_outbox AS outbox
        WHERE delivery.tenant_id=$1 AND delivery.notification_outbox_id=outbox.id
          AND outbox.tenant_id=$1 AND outbox.id=$2::uuid AND outbox.status='PROCESSING' AND outbox.locked_by=$3
          AND delivery.id=$4::uuid
          AND delivery.status IN ('PENDING','PROCESSING')
        RETURNING outbox.*`, [tenantId, outboxId, workerId, result.deliveryId, result.errcode ?? null, result.errmsg ?? null, result.providerMessageId ?? null]));
      if (!rows[0]) throw new ConflictException("通知投递不存在、已被其他 worker 处理或状态已变化");
      const payload=rows[0].event_type===EXTRA_LOGISTICS_EVENT?this.objectPayload(rows[0].payload):{};
      if(rows[0].event_type===EXTRA_LOGISTICS_EVENT&&payload.classified===true&&payload.kind==='ASSIGNED'){
        await manager.query(`UPDATE classified_tasks t SET
          test_delivered_at=CASE WHEN d.test_mode THEN COALESCE(t.test_delivered_at,batch.test_clock_at) ELSE t.test_delivered_at END,
          test_deadline=CASE WHEN d.test_mode THEN COALESCE(t.test_deadline,batch.test_clock_at+interval '120 hours') ELSE t.test_deadline END,
          delivered_at=CASE WHEN NOT d.test_mode THEN d.delivered_at ELSE t.delivered_at END,
          deadline=CASE WHEN NOT d.test_mode THEN d.delivered_at+interval '120 hours' ELSE t.deadline END,
          updated_at=now(),version=t.version+1 FROM notification_delivery_logs d
          JOIN notification_outbox o ON o.tenant_id=d.tenant_id AND o.id=d.notification_outbox_id
          JOIN classified_expenses root ON root.tenant_id=o.tenant_id AND root.id=(o.payload->>'expenseId')::uuid
          LEFT JOIN abnormal_expense_test_batches batch ON batch.tenant_id=root.tenant_id AND batch.id=root.test_batch_id
          WHERE d.tenant_id=$1 AND d.notification_outbox_id=$2 AND d.id=$3 AND d.status='SENT'
          AND t.tenant_id=d.tenant_id AND t.id=$4 AND t.revision=$5
          AND ((d.test_mode AND root.test_batch_id IS NOT NULL)
            OR (NOT d.test_mode AND root.test_batch_id IS NULL AND t.assignee_id=d.recipient_user_id))
          AND t.kind='FINAL' AND t.status='PROPOSED' AND (d.test_mode AND t.test_delivered_at IS NULL OR NOT d.test_mode AND t.delivered_at IS NULL)`,
          [tenantId,outboxId,result.deliveryId,payload.taskId,payload.contentVersion]);
      }
      return this.reconcileOutbox(manager, tenantId, outboxId, workerId);
    });
  }

  /** Must be called by the external sender immediately before every provider call. */
  async authorizeDelivery(tenantId:string,outboxId:string,workerId:string,deliveryId:string){
    this.requireJobIdentity(tenantId,outboxId,workerId);this.requireText(deliveryId,"deliveryId",64);
    return this.withManager(tenantId,undefined,async manager=>{
      const [row]=await manager.query(`SELECT o.event_type,o.payload,d.status,d.test_mode,d.actual_recipient_user_id,
          (d.actual_wechat_user_id=u.wechat_user_id AND d.wechat_user_id=u.wechat_user_id) AS identity_matches,
          u.display_name,u.wechat_user_id,u.enabled
        FROM notification_outbox o JOIN notification_delivery_logs d
          ON d.tenant_id=o.tenant_id AND d.notification_outbox_id=o.id
        LEFT JOIN users u ON u.tenant_id=d.tenant_id AND u.id=d.actual_recipient_user_id
        WHERE o.tenant_id=$1 AND o.id=$2::uuid AND o.status='PROCESSING' AND o.locked_by=$3
          AND d.id=$4::uuid AND d.status IN ('PENDING','PROCESSING') FOR UPDATE OF o,d`,[tenantId,outboxId,workerId,deliveryId]);
      if(!row)return {authorized:false,reason:"DELIVERY_NOT_ACTIVE"};
      const deny=async(reason:string)=>{
        await manager.query(`UPDATE notification_delivery_logs SET status='SKIPPED',errcode=$4,errmsg=$5,error_message=$5,delivered_at=now()
          WHERE tenant_id=$1 AND notification_outbox_id=$2::uuid AND id=$3::uuid AND status IN ('PENDING','PROCESSING')`,
          [tenantId,outboxId,deliveryId,reason,"测试路由复核拒绝发送"]);
        await this.reconcileOutbox(manager,tenantId,outboxId,workerId);
        return {authorized:false,reason};
      };
      const payload=this.objectPayload(row.payload);
      const eventDefinition=notificationEventDefinition(String(row.event_type));
      const abnormalExpenseEvent=eventDefinition?.resourceCode==="extra-logistics-expenses";
      if(!abnormalExpenseEvent)return {authorized:true};
      const routed=payload.abnormalExpenseTestRouting===true||row.test_mode===true;
      const enabled=process.env.KDOS_ABNORMAL_TEST_MODE_ENABLED==="true";
      if(routed&&!enabled)return deny("TEST_MODE_CLOSED");
      if(enabled){
        const expected=(process.env.KDOS_ABNORMAL_TEST_RECIPIENT_IDS??"").split(",").map(x=>x.trim()).filter(Boolean);
        const valid=expected.length===2&&new Set(expected).size===2&&expected.includes(String(row.actual_recipient_user_id??""))
          && row.test_mode===true&&row.identity_matches===true&&row.enabled===true&&["刘丽秋","崔玮杰"].includes(String(row.display_name??""))&&String(row.wechat_user_id??"").trim()!=="";
        if(!valid)return deny("TEST_RECIPIENT_NOT_AUTHORIZED");
      }else if(row.test_mode===true)return deny("TEST_MODE_CLOSED");
      return {authorized:true};
    });
  }

  private async abnormalExpenseTestRoute(manager:EntityManager,tenantId:string,outbox:Record<string,unknown>,payload:Record<string,unknown>,workerId:string,businessUsers:Array<Record<string,unknown>>){
    const marked=payload.testBatchId!=null||payload.abnormalExpenseTestRouting===true;
    const enabled=process.env.KDOS_ABNORMAL_TEST_MODE_ENABLED==="true";
    if(marked&&!enabled){await this.quarantine(manager,tenantId,outbox,workerId,"ABNORMAL_TEST_MODE_CLOSED","测试通知模式已关闭，测试消息不会回退到业务接收人");return null;}
    if(!enabled)return false;
    const ids=(process.env.KDOS_ABNORMAL_TEST_RECIPIENT_IDS??"").split(",").map(x=>x.trim()).filter(Boolean);
    if(ids.length!==2||new Set(ids).size!==2||ids.some(id=>!/^[0-9a-f-]{36}$/i.test(id))){
      await this.quarantine(manager,tenantId,outbox,workerId,"ABNORMAL_TEST_RECIPIENT_CONFIG_INVALID","测试通知白名单必须配置两名唯一人员");return null;
    }
    const users=await manager.query(`SELECT id "userId",COALESCE(NULLIF(display_name,''),username) "displayName",
      wechat_user_id "wechatUserId",enabled FROM users WHERE tenant_id=$1 AND id=ANY($2::uuid[]) ORDER BY id`,[tenantId,ids]) as Array<Record<string,unknown>>;
    const names=new Set(users.map(user=>String(user.displayName??"")));
    const wechatIds=users.map(user=>String(user.wechatUserId??"").trim());
    if(users.length!==2||users.some(user=>user.enabled!==true)||!names.has("刘丽秋")||!names.has("崔玮杰")
      ||new Set(wechatIds).size!==2||wechatIds.some(id=>!id||id.includes('|')||id==='@all')){
      await this.quarantine(manager,tenantId,outbox,workerId,"ABNORMAL_TEST_RECIPIENTS_INVALID","测试通知白名单人员或企业微信标识未通过精确校验");return null;
    }
    const businessRecipient=String(payload.recipientId??businessUsers[0]?.userId??"");
    const businessUser=businessRecipient?await manager.query("SELECT COALESCE(NULLIF(display_name,''),username) display_name FROM users WHERE tenant_id=$1 AND id=$2::uuid",[tenantId,businessRecipient]):[];
    const businessName=String(businessUser[0]?.display_name??businessRecipient??"未指定");
    const rootId=String(payload.expenseId??"");
    let batchCode=String(payload.testBatchId??"");
    if(rootId){const [root]=await manager.query(`SELECT root.test_batch_id,b.batch_code FROM classified_expenses root
        LEFT JOIN abnormal_expense_test_batches b ON b.tenant_id=root.tenant_id AND b.id=root.test_batch_id
        WHERE root.tenant_id=$1 AND root.id=$2::uuid`,[tenantId,rootId]);
      if(root?.test_batch_id)batchCode=String(root.batch_code??batchCode);
      if(root?.test_batch_id&&!enabled){await this.quarantine(manager,tenantId,outbox,workerId,"ABNORMAL_TEST_MODE_CLOSED","测试通知模式已关闭，测试消息不会回退到业务接收人");return null;}
    }
    const routedPayload={...payload,abnormalExpenseTestRouting:true,testOriginalRecipient:payload.classified===true&&payload.kind==='COMPLETED'&&payload.testBatchId&&Number.isSafeInteger(payload.mergedRecipients)
        ?`整单归档合并通知（原业务接收人共${payload.mergedRecipients}人）`:businessName,
      testStage:String(payload.stage??payload.kind??"异常费用流程"),testBatchLabel:batchCode||String(payload.documentNo??"未生成批次")};
    await manager.query(`UPDATE notification_outbox SET payload=payload||'{"abnormalExpenseTestRouting":true}'::jsonb,
      updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid AND status='PROCESSING' AND locked_by=$3`,[tenantId,outbox.id,workerId]);
    return {payload:routedPayload,users:users.map(user=>({...user,businessUserId:businessRecipient||String(user.userId),testMode:true}))};
  }

  async markDeliveryFailure(tenantId: string, outboxId: string, workerId: string, result: NotificationDeliveryResult) {
    this.requireJobIdentity(tenantId, outboxId, workerId); this.requireText(result.deliveryId, "deliveryId", 64);
    const error = String(result.errmsg ?? "企业微信投递失败").slice(0, MAX_ERROR_LENGTH);
    return this.withManager(tenantId, undefined, async (manager) => {
      const rows = this.rowsOf(await manager.query(`
        UPDATE notification_delivery_logs AS delivery SET
          status='RETRY_PENDING',response_code=$5,response_json=NULL,error_message=$6,
          errcode=$7,errmsg=$8,provider_message_id=$9
        FROM notification_outbox AS outbox
        WHERE delivery.tenant_id=$1 AND delivery.notification_outbox_id=outbox.id
          AND outbox.tenant_id=$1 AND outbox.id=$2::uuid AND outbox.status='PROCESSING' AND outbox.locked_by=$3
         AND delivery.id=$4::uuid
         AND delivery.status IN ('PENDING','PROCESSING')
        RETURNING outbox.*`, [tenantId, outboxId, workerId, result.deliveryId, result.errcode ?? null, error, result.errcode ?? null, result.errmsg ?? error, result.providerMessageId ?? null]));
      if (!rows[0]) throw new ConflictException("通知投递不存在、已被其他 worker 处理或状态已变化");
      return this.reconcileOutbox(manager, tenantId, outboxId, workerId);
    });
  }

  async markSent(tenantId: string, outboxId: string, workerId: string, response?: { code?: string; body?: unknown }) {
    this.requireJobIdentity(tenantId, outboxId, workerId); return this.finish(tenantId, outboxId, workerId, "SENT", response);
  }

  async markFailed(tenantId: string, outboxId: string, workerId: string, error: string, nextRetryAt?: Date | null) {
    this.requireJobIdentity(tenantId, outboxId, workerId); this.requireText(error, "error", MAX_ERROR_LENGTH);
    return this.withManager(tenantId, undefined, async (manager) => {
      const rows = this.rowsOf(await manager.query(`
        UPDATE notification_outbox SET status='FAILED',failed_at=now(),last_error=$4,
          next_retry_at=COALESCE($5::timestamptz,now()+LEAST(GREATEST(attempts,1),30)*interval '1 minute'),
          locked_at=NULL,locked_by=NULL,updated_at=now(),version=version+1
        WHERE tenant_id=$1 AND id=$2::uuid AND status='PROCESSING' AND locked_by=$3 RETURNING *`, [tenantId, outboxId, workerId, error.slice(0, MAX_ERROR_LENGTH), nextRetryAt ?? null]));
      const row = rows[0];
      if (!row) throw new ConflictException("通知任务不存在、已被其他 worker 处理或状态已变化");
      await this.insertDeliveryLog(manager, tenantId, row, "FAILED", { error: String(row.last_error ?? error) }); return row;
    });
  }

  private claimSql() {
    return `UPDATE notification_outbox AS outbox SET status='PROCESSING',attempts=outbox.attempts+1,next_retry_at=NULL,
      locked_at=now(),locked_by=$2,failed_at=NULL,updated_at=now(),version=outbox.version+1
      WHERE outbox.id IN (SELECT candidate.id FROM notification_outbox AS candidate
        WHERE candidate.tenant_id=$1 AND ((candidate.status='PENDING' AND (candidate.next_retry_at IS NULL OR candidate.next_retry_at<=now()))
          OR (candidate.status='FAILED' AND candidate.next_retry_at IS NOT NULL AND candidate.next_retry_at<=now())
          OR (candidate.status='PROCESSING' AND candidate.locked_at<=now()-($4 * interval '1 second')))
        ORDER BY candidate.created_at,candidate.id FOR UPDATE SKIP LOCKED LIMIT $3)
      RETURNING outbox.id AS id,outbox.tenant_id AS tenant_id,outbox.notification_rule_id AS notification_rule_id,
        outbox.event_type AS event_type,outbox.channel AS channel,outbox.dedup_key AS dedup_key,outbox.payload AS payload,
        outbox.status AS status,outbox.attempts AS attempts,outbox.next_retry_at AS next_retry_at,
        outbox.locked_at AS locked_at,outbox.locked_by AS locked_by,outbox.created_at AS created_at,outbox.version AS version`;
  }

  private async resolveRule(manager: EntityManager, tenantId: string, outbox: Record<string, unknown>): Promise<NotificationRuleRow | null> {
    const rows = outbox.notification_rule_id
      ? await manager.query("SELECT * FROM notification_rules WHERE tenant_id=$1 AND id=$2::uuid AND (enabled=true OR $3::boolean)", [tenantId, outbox.notification_rule_id, outbox.event_type === "mps.order_allocation.batch_changed" && (outbox.payload as Record<string,unknown>)?.deliveryMode === "TEST"])
      : await manager.query("SELECT * FROM notification_rules WHERE tenant_id=$1 AND event_type=$2 AND channel=$3 AND enabled=true ORDER BY updated_at DESC,id DESC LIMIT 1", [tenantId, outbox.event_type, outbox.channel]);
    return (rows ?? [])[0] ?? null;
  }

  private async prepareGroupWebhookClaims(manager: EntityManager, tenantId: string, outbox: Record<string, unknown>, fallbackText = ""): Promise<NotificationClaim[]> {
    const targets = (await manager.query(`WITH expanded AS (
        SELECT w.id,w.group_name,w.webhook_ciphertext FROM notification_routes r
        JOIN notification_route_targets t ON t.tenant_id=r.tenant_id AND t.route_id=r.id AND t.enabled=true AND t.target_type='WECHAT_GROUP_WEBHOOK'
        JOIN notification_group_webhooks w ON w.tenant_id=t.tenant_id AND w.id=t.target_id AND w.enabled=true
        WHERE r.tenant_id=$1 AND r.event_type=$2 AND r.enabled=true
        UNION ALL
        SELECT w.id,w.group_name,w.webhook_ciphertext FROM notification_routes r
        JOIN notification_route_targets t ON t.tenant_id=r.tenant_id AND t.route_id=r.id AND t.enabled=true AND t.target_type='RECIPIENT_GROUP'
        JOIN notification_recipient_groups g ON g.tenant_id=t.tenant_id AND g.id=t.target_id AND g.enabled=true
        JOIN notification_recipient_group_members m ON m.tenant_id=g.tenant_id AND m.recipient_group_id=g.id
        JOIN notification_group_webhooks w ON w.tenant_id=m.tenant_id AND w.id=m.target_id AND w.enabled=true
        WHERE r.tenant_id=$1 AND r.event_type=$2 AND r.enabled=true
      ) SELECT DISTINCT ON(id) id,group_name,webhook_ciphertext FROM expanded ORDER BY id,group_name`, [tenantId, outbox.event_type]) ?? []) as Array<Record<string, unknown>>;
    if (!targets.length) return [];
    const storedComponents = await manager.query(`SELECT id,sequence,component_type,content_text,filename FROM notification_event_components
      WHERE tenant_id=$1 AND notification_outbox_id=$2::uuid ORDER BY sequence,id`, [tenantId, outbox.id]) as Array<Record<string, unknown>>;
    const components = storedComponents.length ? storedComponents : fallbackText.trim()
      ? [{ sequence: 1, component_type: "text", content_text: fallbackText }]
      : [];
    if (!components.length) throw new ConflictException("群消息没有内容组件");
    const claims: NotificationClaim[] = [];
    for (const component of components) {
      // Delivery identity must distinguish two image components in the same event.
      const componentKey = `group_${String(component.component_type)}_${String(component.sequence)}`;
      const recipients: NotificationClaim["recipients"] = [];
      for (const target of targets) {
        const [previous] = await manager.query(`SELECT id,attempt,status FROM notification_delivery_logs
          WHERE tenant_id=$1 AND notification_outbox_id=$2::uuid AND target_type='WECHAT_GROUP_WEBHOOK' AND target_id=$3::uuid AND component=$4
          ORDER BY attempt DESC,id DESC LIMIT 1`, [tenantId, outbox.id, target.id, componentKey]);
        if (previous?.status === "SENT" || previous?.status === "SKIPPED") continue;
        const webhookUrl = decryptGroupWebhook(String(target.webhook_ciphertext));
        let delivery = previous;
        if (!delivery || !["PENDING", "PROCESSING"].includes(String(delivery.status))) {
          [delivery] = await manager.query(`INSERT INTO notification_delivery_logs(tenant_id,notification_outbox_id,attempt,status,component,target_type,target_id,target_name)
            VALUES($1,$2::uuid,$3,'PENDING',$4,'WECHAT_GROUP_WEBHOOK',$5::uuid,$6) RETURNING id,attempt,status`, [tenantId, outbox.id, Number(previous?.attempt ?? 0) + 1, componentKey, target.id, target.group_name]);
        }
        recipients.push({ deliveryId: String(delivery.id), userId: "", displayName: String(target.group_name), targetType: "WECHAT_GROUP_WEBHOOK", targetId: String(target.id), targetName: String(target.group_name), webhookUrl });
      }
      if (!recipients.length) continue;
      const messageType = (String(component.component_type) === "image" ? "group_image" : `group_${String(component.component_type)}`) as NotificationClaim["messageType"];
      claims.push({ notificationId: String(outbox.id), messageType, content: String(component.content_text ?? ""), recipients,
        ...(component.component_type === "image" ? { attachment: { id: String(component.id), filename: String(component.filename), mimeType: "image/png", downloadPath: `/internal/notifications/${outbox.id}/group-attachments/${component.id}` } } : {}) });
    }
    return claims;
  }

  /** One-time, audited recovery for legacy daily reports whose image deliveries shared one component key. */
  async recoverLegacyDailyReportImage(tenantId: string, outboxId: string) {
    this.requireTenant(tenantId);
    return this.withManager(tenantId, undefined, async manager => {
      const [outbox] = await manager.query("SELECT id,event_type,status FROM notification_outbox WHERE tenant_id=$1 AND id=$2::uuid FOR UPDATE", [tenantId, outboxId]);
      if (!outbox || outbox.event_type !== "equipment.daily_report" || outbox.status !== "SENT") throw new ConflictException("日报事件不处于可恢复状态");
      const components = await manager.query("SELECT sequence,component_type FROM notification_event_components WHERE tenant_id=$1 AND notification_outbox_id=$2::uuid ORDER BY sequence", [tenantId, outboxId]);
      if (components.length !== 3 || components[0].component_type !== "text" || components[1].component_type !== "image" || components[2].component_type !== "image") throw new ConflictException("日报组件结构不符合单张填报图恢复条件");
      const targets = await manager.query(`SELECT target_id FROM notification_delivery_logs WHERE tenant_id=$1 AND notification_outbox_id=$2::uuid AND component='group_text' AND status='SENT' ORDER BY target_id`, [tenantId, outboxId]);
      const legacyImages = await manager.query(`SELECT target_id FROM notification_delivery_logs WHERE tenant_id=$1 AND notification_outbox_id=$2::uuid AND component='group_image' AND status='SENT' ORDER BY target_id`, [tenantId, outboxId]);
      const targetIds = targets.map((row: Record<string, unknown>) => String(row.target_id));
      const imageTargetIds = legacyImages.map((row: Record<string, unknown>) => String(row.target_id));
      if (targetIds.length !== 4 || new Set(targetIds).size !== 4 || JSON.stringify(targetIds) !== JSON.stringify(imageTargetIds)) throw new ConflictException("已投递目标不符合四群单图恢复条件");
      const renamedText = this.rowsOf(await manager.query(`UPDATE notification_delivery_logs SET component='group_text_1'
        WHERE tenant_id=$1 AND notification_outbox_id=$2::uuid AND component='group_text' AND status='SENT' RETURNING id`, [tenantId, outboxId]));
      if (renamedText.length !== 4) throw new ConflictException("无法唯一识别已送达的日报文字");
      const renamed = this.rowsOf(await manager.query(`UPDATE notification_delivery_logs SET component='group_image_2'
        WHERE tenant_id=$1 AND notification_outbox_id=$2::uuid AND component='group_image' AND status='SENT' RETURNING id`, [tenantId, outboxId]));
      if (renamed.length !== 4) throw new ConflictException("无法唯一识别已送达的运行日报图片");
      const updated = this.rowsOf(await manager.query(`UPDATE notification_outbox SET status='PENDING',sent_at=NULL,next_retry_at=now(),failed_at=NULL,last_error=NULL,locked_at=NULL,locked_by=NULL,updated_at=now(),version=version+1
        WHERE tenant_id=$1 AND id=$2::uuid AND status='SENT' RETURNING id`, [tenantId, outboxId]));
      if (updated.length !== 1) throw new ConflictException("日报事件状态已变化，未执行恢复");
      await manager.query(`INSERT INTO audit_logs(actor_id,actor_name,resource,record_id,action,before_json,after_json,request_id,source,created_by,updated_by,tenant_id)
        VALUES(NULL,'KDOS notification recovery','notification_outbox',$1::text,'notification_group_event.image_recovery',
          $2::jsonb,$3::jsonb,$4,'api',NULL,'notification-recovery',$5)`, [outboxId, JSON.stringify({status:"SENT",legacyTextDeliveries:4,legacyImageDeliveries:4}), JSON.stringify({status:"PENDING",preservedTextSequence:1,preservedImageSequence:2,retryImageSequence:3,targetIds}), `image-recovery:${outboxId}`, tenantId]);
      return {outboxId,requeued:true,preservedTextDeliveries:renamedText.length,preservedImageDeliveries:renamed.length,retrySequence:Number(components[2].sequence)};
    });
  }

  private async prepareDirectGroupWebhookTest(manager: EntityManager, tenantId: string, outbox: Record<string, unknown>): Promise<NotificationClaim[]> {
    const payload = this.objectPayload(outbox.payload);
    const [target] = await manager.query("SELECT id,group_name,webhook_ciphertext FROM notification_group_webhooks WHERE tenant_id=$1 AND id=$2::uuid AND enabled=true", [tenantId, payload.groupWebhookId]);
    if (!target) return [];
    const [previous] = await manager.query(`SELECT id,attempt,status FROM notification_delivery_logs WHERE tenant_id=$1 AND notification_outbox_id=$2::uuid
      AND target_type='WECHAT_GROUP_WEBHOOK' AND target_id=$3::uuid AND component='test_text' ORDER BY attempt DESC,id DESC LIMIT 1`, [tenantId, outbox.id, target.id]);
    if (previous?.status === "SENT") return [];
    let delivery = previous;
    if (!delivery || !["PENDING", "PROCESSING"].includes(String(delivery.status))) {
      [delivery] = await manager.query(`INSERT INTO notification_delivery_logs(tenant_id,notification_outbox_id,attempt,status,component,target_type,target_id,target_name)
        VALUES($1,$2::uuid,$3,'PENDING','test_text','WECHAT_GROUP_WEBHOOK',$4::uuid,$5) RETURNING id,status`, [tenantId, outbox.id, Number(previous?.attempt ?? 0) + 1, target.id, target.group_name]);
    }
    return [{ notificationId: String(outbox.id), messageType: "group_text", content: String(payload.content ?? "【KDOS测试消息】企业微信群机器人连接正常。"), recipients: [{
      deliveryId: String(delivery.id), userId: "", displayName: String(target.group_name), targetType: "WECHAT_GROUP_WEBHOOK", targetId: String(target.id), targetName: String(target.group_name), webhookUrl: decryptGroupWebhook(String(target.webhook_ciphertext))
    }] }];
  }

  private async resolveRecipients(manager: EntityManager, tenantId: string, rule: NotificationRuleRow, eventDefinition: NotificationEventDefinition, payload: Record<string, unknown>) {
    const recipientRule = String(rule.recipient_rule ?? "");
    if (!eventDefinition.allowedRecipientRules.includes(recipientRule)) throw new ConflictException("通知事件不允许使用该接收人规则");
    if(recipientRule===EXTRA_LOGISTICS_RECIPIENT_RULE)return this.resolveExtraLogisticsRecipient(manager,tenantId,payload);
    if (recipientRule === ABNORMAL_JUDGE_RECIPIENT_RULE) {
      const judgmentId=this.requiredPayloadText(payload.judgmentId,'judgmentId');
      return manager.query(`SELECT u.id "userId",COALESCE(NULLIF(u.display_name,''),u.username) "displayName",u.wechat_user_id "wechatUserId",u.enabled "enabled"
        FROM abnormal_responsibility_judgments j JOIN abnormal_responsibility_requests r ON r.tenant_id=j.tenant_id AND r.id=j.request_id
        JOIN users u ON u.id=j.judge_user_id AND u.tenant_id=j.tenant_id
        WHERE j.tenant_id=$1 AND j.id=$2::uuid AND j.deleted_at IS NULL AND r.deleted_at IS NULL
          AND j.judgment_status='PENDING' AND j.judge_user_id::text=$3`,[tenantId,judgmentId,String(payload.judgeUserId??'')]);
    }
    if (recipientRule === EQUIPMENT_RESPONSIBLE_RECIPIENT_RULE) return this.resolveEquipmentResponsible(manager, tenantId, payload);
    if (recipientRule === FIXED_USERS_RECIPIENT_RULE) return this.resolveConfiguredRecipients(manager, this.recipientTargets(rule.config), tenantId);
    throw new ConflictException("通知接收人解析器未实现");
  }

  private async resolveExtraLogisticsRecipient(manager:EntityManager,tenantId:string,payload:Record<string,unknown>){
    const validId=(value:unknown)=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
    if(!validId(payload.expenseId)||!validId(payload.recipientId)||!Number.isInteger(payload.contentVersion)||Number(payload.contentVersion)<1||!(payload.classified===true&&payload.kind==='RESULT')&&!['ASSIGNED','RECONFIRM','AI_RETURNED','RETURNED','COMPLETED','CC','CONFIG_ERROR','RETRACTED'].includes(String(payload.kind)))return [];
    if(payload.classified===true){
      if(!validId(payload.taskId)||!Number.isInteger(payload.taskVersion))return [];
      return manager.query(`SELECT u.id "userId", COALESCE(NULLIF(u.display_name,''),u.username) "displayName",u.wechat_user_id "wechatUserId",u.enabled
        FROM classified_expenses e JOIN classified_tasks t ON t.tenant_id=e.tenant_id AND t.root_id=e.id AND t.revision=e.revision
        JOIN users u ON u.tenant_id=e.tenant_id AND u.id=$3::uuid AND u.enabled
        WHERE e.tenant_id=$1 AND e.id=$2::uuid AND e.revision=$4 AND t.id=$6 AND t.version=$7 AND (
          ($5='ASSIGNED' AND e.status='ACTIVE' AND t.status IN ('PENDING','PROPOSED','FAILED','MANUAL','REJUDGE','VERIFY_SOURCE') AND t.assignee_id=u.id)
          OR ($5='RECONFIRM' AND e.status='ACTIVE' AND t.kind='FINAL' AND t.status IN ('PROPOSED','APPEALING','REJECTED') AND t.assignee_id=u.id)
          OR ($5='RESULT' AND t.kind='APPEAL' AND t.status IN ('REJECTED','RESOLVED') AND t.payload->>'appellant'=u.id::text)
          OR ((($5='COMPLETED' AND e.status='ARCHIVED') OR ($5='RETRACTED' AND e.status IN ('RETURNED','WITHDRAWN','VOID'))) AND (e.initiator_id=u.id OR EXISTS(SELECT FROM classified_tasks related
            WHERE related.tenant_id=e.tenant_id AND related.root_id=e.id AND related.revision=e.revision AND related.assignee_id=u.id)))
          OR ($5='CONFIG_ERROR' AND t.status='CONFIG' AND EXISTS(SELECT FROM administrator_grants g WHERE g.tenant_id=e.tenant_id AND g.user_id=u.id AND (g.system_admin OR g.module_codes ? 'abnormal-expense')))
        )`,[tenantId,payload.expenseId,payload.recipientId,payload.contentVersion,payload.kind,payload.taskId,payload.taskVersion]);
    }
    return manager.query(`SELECT u.id "userId",COALESCE(NULLIF(u.display_name,''),u.username) "displayName",u.wechat_user_id "wechatUserId",u.enabled
      FROM extra_logistics_expenses e JOIN users u ON u.tenant_id=e.tenant_id AND u.id=$3::uuid
      WHERE e.tenant_id=$1 AND e.id=$2::uuid AND e.deleted_at IS NULL AND e.content_version=$4 AND (
        ($5 IN('ASSIGNED','RECONFIRM') AND e.status='APPROVING' AND EXISTS(SELECT 1 FROM extra_logistics_approval_tasks task WHERE task.tenant_id=e.tenant_id AND task.expense_id=e.id AND task.id=$6::uuid AND task.assignee_id=u.id AND task.workflow_instance_id=e.workflow_instance_id AND task.stage_key=e.current_stage AND task.content_version=e.content_version AND task.status='PENDING' AND task.due_at>now()))
        OR ($5='AI_RETURNED' AND e.status='AI_RETURNED' AND e.initiator_id=u.id)
        OR ($5='RETRACTED' AND e.status IN('WITHDRAWN','VOID') AND e.initiator_id=u.id)
        OR ($5='RETURNED' AND e.status='RETURNED' AND e.initiator_id=u.id)
        OR ($5='COMPLETED' AND e.status IN('ARCHIVED','PENDING_REVIEW') AND e.initiator_id=u.id)
        OR ($5='CC' AND e.status='ARCHIVED' AND COALESCE(e.workflow_definition_snapshot->'ccUserIds','[]'::jsonb) ? u.id::text)
        OR ($5='CONFIG_ERROR' AND e.status='CONFIG_ERROR' AND (EXISTS(SELECT 1 FROM administrator_grants grant_row WHERE grant_row.tenant_id=e.tenant_id AND grant_row.user_id=u.id AND (grant_row.system_admin OR grant_row.module_codes ? 'abnormal-expense')) OR EXISTS(SELECT 1 FROM abnormal_workflow_roles role_row WHERE role_row.tenant_id=e.tenant_id AND role_row.role_code='CONFIG_ADMIN' AND role_row.is_enabled AND role_row.deleted_at IS NULL AND role_row.user_ids ? u.id::text)))
      )`,[tenantId,payload.expenseId,payload.recipientId,payload.contentVersion,payload.kind,validId(payload.taskId)?payload.taskId:null]);
  }

  private async resolveEquipmentResponsible(manager: EntityManager, tenantId: string, payload: Record<string, unknown>) {
    const equipmentId = this.requiredPayloadText(payload.equipmentId, "equipmentId");
    return manager.query(`
      SELECT DISTINCT u.id "userId",COALESCE(NULLIF(u.display_name,''),u.username) "displayName",u.wechat_user_id "wechatUserId",u.enabled "enabled"
      FROM equipment_responsibles er JOIN users u ON u.id=er.user_id
      WHERE er.tenant_id=$1 AND er.equipment_id=$2::uuid
      ORDER BY u.id`, [tenantId, equipmentId]) as Promise<Array<Record<string, unknown>>>;
  }

  /**
   * 管理端只读校验，复用正式接收人解析；不入队、不创建投递记录。
   * 兼容目录中的组织/角色为共享对象，最终成员仍限定当前租户。
   */
  async previewConfiguredRecipients(manager: EntityManager, tenantId: string, targets: NotificationRecipientTarget[]) {
    const users = await this.resolveConfiguredRecipients(manager, targets, tenantId);
    return {
      total: users.length,
      deliverable: users.filter((user) => user.enabled === true && String(user.wechatUserId ?? "").trim()).length,
      disabled: users.filter((user) => user.enabled !== true).length,
      missingWechatId: users.filter((user) => user.enabled === true && !String(user.wechatUserId ?? "").trim()).length
    };
  }

  /**
   * 按角色授权页的动态语义解析组织、角色和员工：
   * - 组织按稳定 organizationUnitId 解析当前节点或完整子树；
   * - 角色包含直接角色成员和角色授权组织范围内的当前成员；
   * - 最终只返回去重后的 users.id，名称仅作为展示字段。
   */
  private async resolveConfiguredRecipients(manager: EntityManager, targets: NotificationRecipientTarget[], tenantId: string) {
    if (!targets.length) return [];
    const userIds = targets.filter((target) => target.type === "USER").map((target) => target.userId);
    const roleIds = targets.filter((target) => target.type === "ROLE").map((target) => target.roleId);
    const organizationTargets = targets.filter((target): target is Extract<NotificationRecipientTarget, { type: "ORGANIZATION" }> => target.type === "ORGANIZATION");
    if (!roleIds.length && !organizationTargets.length) {
      return manager.query(`SELECT u.id "userId",COALESCE(NULLIF(u.display_name,''),u.username) "displayName",u.wechat_user_id "wechatUserId",u.enabled "enabled"
        FROM users u WHERE u.id=ANY($1::uuid[]) AND u.tenant_id=$2 ORDER BY u.id`, [userIds, tenantId]) as Promise<Array<Record<string, unknown>>>;
    }
    const organizations = await manager.query("SELECT id,parent_id,name,enabled FROM organization_units WHERE enabled=true ORDER BY id") as Array<Record<string, unknown>>;
    const byId = new Map(organizations.map((unit) => [String(unit.id), unit]));
    const pathOf = (id: string) => {
      const path: string[] = []; const seen = new Set<string>(); let current = byId.get(id);
      while (current && !seen.has(String(current.id))) { seen.add(String(current.id)); path.unshift(String(current.name)); current = current.parent_id ? byId.get(String(current.parent_id)) : undefined; }
      return path;
    };
    const unitPaths = (unitIds: string[], includeDescendants: boolean) => unitIds.flatMap((unitId) => {
      const selectedPath = pathOf(unitId); if (!selectedPath.length) return [];
      return organizations.filter((unit) => {
        const candidatePath = pathOf(String(unit.id));
        return candidatePath.length === selectedPath.length && candidatePath.every((part, index) => part === selectedPath[index]) || includeDescendants && candidatePath.length > selectedPath.length && selectedPath.every((part, index) => part === candidatePath[index]);
      }).map((unit) => pathOf(String(unit.id)));
    });
    const explicitOrganizationPaths = organizationTargets.flatMap((target) => unitPaths([target.organizationUnitId], target.includeDescendants));
    const roleOrganizationRows = roleIds.length ? await manager.query("SELECT organization_unit_id FROM role_organization_scopes WHERE role_id=ANY($1::uuid[])", [roleIds]) as Array<{ organization_unit_id: string }> : [];
    const roleOrganizationPaths = unitPaths(roleOrganizationRows.map((row) => String(row.organization_unit_id)), true);
    const paths = [...new Map([...explicitOrganizationPaths, ...roleOrganizationPaths].map((path) => [path.join("\u001f"), path])).values()];
    const params: unknown[] = [userIds, roleIds, tenantId];
    const predicates = ["u.id=ANY($1::uuid[])", "EXISTS (SELECT 1 FROM user_roles direct_role WHERE direct_role.user_id=u.id AND direct_role.role_id=ANY($2::uuid[]))"];
    for (const path of paths) { params.push(JSON.stringify([path])); predicates.push(`u.department_paths @> $${params.length}::jsonb`); }
    return manager.query(`SELECT DISTINCT u.id "userId",COALESCE(NULLIF(u.display_name,''),u.username) "displayName",u.wechat_user_id "wechatUserId",u.enabled "enabled"
      FROM users u WHERE u.tenant_id=$3 AND (${predicates.join(" OR ")}) ORDER BY u.id`, params) as Promise<Array<Record<string, unknown>>>;
  }

  private recipientTargets(config: Record<string, unknown> | undefined): NotificationRecipientTarget[] {
    const configured = config?.recipientTargets;
    if (Array.isArray(configured)) return configured as NotificationRecipientTarget[];
    const legacy = config?.recipientUserIds;
    return Array.isArray(legacy) ? legacy.map((userId) => ({ type: "USER", userId: String(userId) })) : [];
  }

  private async prepareRecipientDeliveries(manager: EntityManager, tenantId: string, outbox: Record<string, unknown>, users: Array<Record<string, unknown>>) {
    // In an explicit test route, multiple allowlisted test users can stand in for
    // one business recipient. Delivery identity must still be unique per real
    // test destination or both inserts will claim the same component attempt.
    const recipientId = (user: Record<string, unknown>) => String(user.testMode === true ? user.userId : user.businessUserId ?? user.userId);
    const userIds = [...new Set(users.map(recipientId))];
    const existing = userIds.length ? await manager.query(`SELECT DISTINCT ON (recipient_user_id) id,recipient_user_id,attempt,status
      FROM notification_delivery_logs WHERE tenant_id=$1 AND notification_outbox_id=$2::uuid AND recipient_user_id=ANY($3::uuid[])
      ORDER BY recipient_user_id,attempt DESC,id DESC`, [tenantId, outbox.id, userIds]) : [];
    const latest = new Map((existing as Array<Record<string, unknown>>).map((row) => [String(row.recipient_user_id), row]));
    const result: Array<{ deliveryId: string; userId: string; displayName: string; wechatUserId: string }> = [];
    for (const user of users) {
      const userId = recipientId(user); const actualUserId=String(user.userId); const previous = latest.get(userId); const wechatUserId = String(user.wechatUserId ?? "").trim();
      if (user.enabled === false) {
        if (previous?.status !== "SKIPPED") await this.insertRecipientLog(manager, tenantId, outbox, userId, wechatUserId || null, Number(previous?.attempt ?? 0) + 1, "SKIPPED", "SKIPPED_DISABLED", "该用户当前处于禁用状态");
        continue;
      }
      if (!wechatUserId) {
        if (previous?.status !== "SKIPPED") await this.insertRecipientLog(manager, tenantId, outbox, userId, null, Number(previous?.attempt ?? 0) + 1, "SKIPPED", "SKIPPED_MISSING_WECHAT_ID", "接收人未配置企业微信 UserId");
        continue;
      }
      if (previous?.status === "SENT") continue;
      if (previous?.status === "PENDING" || previous?.status === "PROCESSING") {
        if(user.testMode===true){
          await manager.query(`UPDATE notification_delivery_logs SET wechat_user_id=$4,actual_recipient_user_id=$5::uuid,
            actual_wechat_user_id=$4,test_mode=true WHERE tenant_id=$1 AND id=$2::uuid AND notification_outbox_id=$3::uuid
            AND status IN ('PENDING','PROCESSING')`,[tenantId,previous.id,outbox.id,wechatUserId,actualUserId]);
        }else{
          await manager.query(`UPDATE notification_delivery_logs SET wechat_user_id=$4
            WHERE tenant_id=$1 AND id=$2::uuid AND notification_outbox_id=$3::uuid AND status IN ('PENDING','PROCESSING')`,
          [tenantId,previous.id,outbox.id,wechatUserId]);
        }
        result.push({ deliveryId: String(previous.id), userId, displayName: String(user.displayName ?? userId), wechatUserId });
        continue;
      }
      const row = await this.insertRecipientLog(manager, tenantId, outbox, userId, wechatUserId, Number(previous?.attempt ?? 0) + 1, "PENDING",undefined,undefined,actualUserId,user.testMode===true);
      result.push({ deliveryId: String(row.id), userId, displayName: String(user.displayName ?? userId), wechatUserId });
    }
    return result;
  }

  private async insertRecipientLog(manager: EntityManager, tenantId: string, outbox: Record<string, unknown>, userId: string | null, wechatUserId: string | null, attempt: number, status: "PENDING" | "SKIPPED", errcode?: string, errmsg?: string, actualUserId?:string, testMode=false) {
    const rows = testMode
      ? await manager.query(`INSERT INTO notification_delivery_logs(
          tenant_id,notification_outbox_id,recipient_user_id,wechat_user_id,actual_recipient_user_id,actual_wechat_user_id,test_mode,attempt,status,errcode,errmsg,error_message,delivered_at)
          VALUES($1,$2::uuid,$3::uuid,$4,$5::uuid,$6,true,$7,$8,$9,$10,$11,CASE WHEN $8::varchar='SKIPPED' THEN now() ELSE NULL END) RETURNING *`,
        [tenantId,outbox.id,userId,wechatUserId,actualUserId??userId,wechatUserId,Math.max(attempt,1),status,errcode??null,errmsg??null,errmsg??null])
      : await manager.query(`INSERT INTO notification_delivery_logs(
          tenant_id,notification_outbox_id,recipient_user_id,wechat_user_id,attempt,status,errcode,errmsg,error_message,delivered_at)
          VALUES($1,$2::uuid,$3::uuid,$4,$5,$6,$7,$8,$9,CASE WHEN $6::varchar='SKIPPED' THEN now() ELSE NULL END) RETURNING *`,
        [tenantId,outbox.id,userId,wechatUserId,Math.max(attempt,1),status,errcode??null,errmsg??null,errmsg??null]);
    return rows[0];
  }

  private async quarantine(manager: EntityManager, tenantId: string, outbox: Record<string, unknown>, workerId: string, code: string, message: string) {
    await manager.query(`UPDATE notification_outbox SET status='FAILED',failed_at=now(),next_retry_at=NULL,last_error=$4,
      locked_at=NULL,locked_by=NULL,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid AND status='PROCESSING' AND locked_by=$3`, [tenantId, outbox.id, workerId, code]);
    await this.insertRecipientLog(manager, tenantId, outbox, null, null, Number(outbox.attempts ?? 1), "SKIPPED", code, message);
  }

  private async completeWithoutDelivery(manager: EntityManager, tenantId: string, outbox: Record<string, unknown>, workerId: string) {
    await manager.query(`UPDATE notification_outbox SET status='SENT',sent_at=now(),next_retry_at=NULL,last_error=NULL,
      locked_at=NULL,locked_by=NULL,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid AND status='PROCESSING' AND locked_by=$3`, [tenantId, outbox.id, workerId]);
  }

  private async reconcileOutbox(manager: EntityManager, tenantId: string, outboxId: string, workerId: string) {
    const states = await manager.query("SELECT status,component,count(*)::int count FROM (SELECT DISTINCT ON (COALESCE(target_type,'USER'),COALESCE(target_id::text,recipient_user_id::text),component) status,component FROM notification_delivery_logs WHERE tenant_id=$1 AND notification_outbox_id=$2::uuid ORDER BY COALESCE(target_type,'USER'),COALESCE(target_id::text,recipient_user_id::text),component,attempt DESC,id DESC) latest GROUP BY status,component", [tenantId, outboxId]) as Array<{ status: string; component?: string; count: number }>;
    const hasActive = states.some((state) => ["PENDING", "PROCESSING"].includes(state.status) && state.count > 0);
    const hasRetry = states.some((state) => state.component !== "routing" && ["RETRY_PENDING", "FAILED"].includes(state.status) && state.count > 0);
    const hasRoutingError = states.some(state => state.component === "routing" && state.status === "FAILED");
    const status = hasActive ? "PROCESSING" : hasRetry || hasRoutingError ? "FAILED" : "SENT";
    const retryAt = status === "FAILED" && hasRetry ? "now()+LEAST(GREATEST(attempts,1),30)*interval '1 minute'" : "NULL";
    const rows = this.rowsOf(await manager.query(`UPDATE notification_outbox SET status=$4::varchar,failed_at=CASE WHEN $4::varchar='FAILED' THEN now() ELSE failed_at END,
      sent_at=CASE WHEN $4::varchar='SENT' THEN now() ELSE sent_at END,next_retry_at=${retryAt},
      locked_at=CASE WHEN $4::varchar='PROCESSING' THEN now() ELSE NULL END,locked_by=CASE WHEN $4::varchar='PROCESSING' THEN locked_by ELSE NULL END,
      last_error=CASE WHEN $4::varchar='FAILED' THEN COALESCE(last_error,'企业微信投递失败') ELSE NULL END,updated_at=now(),version=version+1
      WHERE tenant_id=$1 AND id=$2::uuid AND status='PROCESSING' AND locked_by=$3 RETURNING *`, [tenantId, outboxId, workerId, status]));
    if (!rows[0]) throw new ConflictException("通知任务不存在、已被其他 worker 处理或状态已变化"); return rows[0];
  }

  private async finish(tenantId: string, outboxId: string, workerId: string, status: "SENT", response?: { code?: string; body?: unknown }) {
    return this.withManager(tenantId, undefined, async (manager) => {
      const rows = this.rowsOf(await manager.query(`UPDATE notification_outbox SET status='SENT',sent_at=now(),next_retry_at=NULL,last_error=NULL,
        locked_at=NULL,locked_by=NULL,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid AND status='PROCESSING' AND locked_by=$3 RETURNING *`, [tenantId, outboxId, workerId]));
      const row = rows[0]; if (!row) throw new ConflictException("通知任务不存在、已被其他 worker 处理或状态已变化");
      await this.insertDeliveryLog(manager, tenantId, row, status, response); return row;
    });
  }

  private async insertDeliveryLog(manager: EntityManager, tenantId: string, outbox: Record<string, unknown>, status: "SENT" | "FAILED", response?: { code?: string; body?: unknown; error?: string }) {
    await manager.query(`INSERT INTO notification_delivery_logs(tenant_id,notification_outbox_id,attempt,status,response_code,response_json,error_message,delivered_at)
      VALUES($1,$2::uuid,$3,$4,$5,$6::jsonb,$7,CASE WHEN $4='SENT' THEN now() ELSE NULL END)`, [tenantId, outbox.id, outbox.attempts, status, response?.code ?? null, response?.body == null ? null : JSON.stringify(response.body), response?.error ?? null]);
  }

  private objectPayload(payload: unknown): Record<string, unknown> {
    const value = typeof payload === "string" ? JSON.parse(payload) : payload;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new ConflictException("通知 payload 无效"); return value as Record<string, unknown>;
  }
  private requiredPayloadText(value: unknown, name: string) { const text = String(value ?? "").trim(); if (!text) throw new ConflictException(`通知 payload 缺少 ${name}`); return text; }
  private renderContent(rule: NotificationRuleRow, eventDefinition: NotificationEventDefinition, payload: Record<string, unknown>) {
    const config = rule.config ?? {};
    const legacyFinanceText = eventDefinition.eventType === "finance.monthly.daily_summary" && config.messageType === "text";
    if (config.messageType != null && config.messageType !== eventDefinition.messageType && !legacyFinanceText) throw new ConflictException("当前 Dispatcher 只支持文本通知");
    const template = typeof config.template === "string" && config.template.trim() ? config.template : eventDefinition.defaultTemplate;
    return this.renderTemplate(template, payload);
  }
  private renderTemplate(template: string, payload: Record<string, unknown>) {
    return template.replace(/\{\{?([A-Za-z][A-Za-z0-9_]*)\}\}?/g, (_match, key: string) => String(payload[key] ?? "—"));
  }
  private async withManager<T>(tenantId: string, manager: EntityManager | undefined, work: (scoped: EntityManager) => Promise<T>) {
    if (manager) { await manager.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]); return work(manager); }
    return this.dataSource.transaction(async (scoped) => { await scoped.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]); return work(scoped); });
  }
  private rowsOf(result: unknown): Array<Record<string, unknown>> {
    if (Array.isArray(result) && Array.isArray(result[0]) && typeof result[1] === "number") return result[0] as Array<Record<string, unknown>>;
    return (result ?? []) as Array<Record<string, unknown>>;
  }
  private normalizeLimit(limit: number) { return Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 100) : 20; }
  private normalizeTimeout(timeout: number) { return Number.isInteger(timeout) ? Math.max(timeout, 1) : DEFAULT_LOCK_TIMEOUT_SECONDS; }
  private requireTenant(tenantId: string) { this.requireText(tenantId, "tenantId", 64); }
  private requireJobIdentity(tenantId: string, outboxId: string, workerId: string) { this.requireTenant(tenantId); this.requireText(outboxId, "outboxId", 64); this.requireText(workerId, "workerId", 255); }
  private requireText(value: string, name: string, maxLength: number) { if (!String(value ?? "").trim() || String(value).length > maxLength) throw new ConflictException(`${name} 无效`); }
}

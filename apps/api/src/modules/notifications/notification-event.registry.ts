import type { NotificationEventDefinition } from "./notification.types";

export const EQUIPMENT_RESPONSIBLE_RECIPIENT_RULE = "EQUIPMENT_RESPONSIBLE";
export const ORDER_ALLOCATION_DYNAMIC_RECIPIENT_RULE = "ORDER_ALLOCATION_DYNAMIC";
export const FIXED_USERS_RECIPIENT_RULE = "FIXED_USERS";
export const EXTRA_LOGISTICS_RECIPIENT_RULE = 'EXTRA_LOGISTICS_CURRENT_RECIPIENT';
export const EXTRA_LOGISTICS_RUNTIME_FAILURE_EVENT='abnormal.expense.runtime_failed';
export const EXTRA_LOGISTICS_RUNTIME_RECOVERED_EVENT='abnormal.expense.runtime_recovered';
export const EXTRA_LOGISTICS_EVENT = 'abnormal.expense.workflow_changed';

const EQUIPMENT_FAULT_TEMPLATE = "【设备故障提醒】\n\n事业部：{divisionName}\n设备编号：{equipmentCode}\n设备名称：{equipmentName}\n\n故障时间：{oldFaultMinutes}分钟 → {newFaultMinutes}分钟\n故障原因：{faultReason}\n\n填报人：{actorName}\n时间：{occurredAt}\n\n请及时处理。";
const SHIPPING_PLAN_KEY_FIELDS_CHANGED_TEMPLATE = "【出货计划变更】\n\n客户：{customerCode}\n订单：{orderNumber}\n品项：{itemCode} {itemName}\n事业部：{divisionName}\n\n变更内容：\n{changeSummary}\n\n修改人：{actorName}\n时间：{occurredAt}\n\n请相关人员确认后续计划。";
const ERP_SYNC_FAILED_TEMPLATE = "【KDOS ERP同步失败预警】\n\n数据源：{sourceName}\n同步任务：{syncTask}\n失败时间：{failedAt}\n失败阶段：{failedPhase}\n错误原因：{errorReason}\n最后成功同步：{lastSuccessfulAt}\n运行ID：{runId}\n当前状态：同步失败，待处理";
const ERP_ORDER_SYNC_FAILED_TEMPLATE = "【KDOS ERP同步失败预警】\n\n数据源：{sourceName}\n同步任务：{syncTask}\n失败时间：{failedAt}\n失败阶段：{failedPhase}\n错误原因：{errorReason}\n连续失败次数：{consecutiveFailureCount}\n最后成功同步：{lastSuccessfulAt}\n预计下次同步：{nextExpectedAt}\n运行ID：{runId}\n当前状态：同步失败，等待自动重试";
const ERP_SYNC_RECOVERED_TEMPLATE = "【KDOS ERP同步恢复通知】\n\n数据源：{sourceName}\n首次失败时间：{firstFailedAt}\n恢复时间：{recoveredAt}\n连续失败次数：{consecutiveFailureCount}\n读取记录：{recordsRead}\n新增记录：{recordsInserted}\n更新记录：{recordsUpdated}\n运行ID：{runId}\n当前状态：{sourceStatus}";

export const ABNORMAL_JUDGE_RECIPIENT_RULE = 'ABNORMAL_JUDGE';
const definitions = [
  { eventType: "wecom.organization.sync_issue", moduleCode: "system", resourceCode: "organization",
    label: "组织架构同步异常", conditionDescription: "企业微信通讯录同步失败或完整性核查存在待处理差异；同一运行只入队一次",
    defaultChannel: "WECHAT_WORK", messageType: "text", defaultTemplate: "【KDOS组织架构同步异常】\n运行编号：{runId}\n异常摘要：{errorReason}",
    allowedRecipientRules: [FIXED_USERS_RECIPIENT_RULE], templateVariables: [{key:"runId",label:"运行编号"},{key:"errorReason",label:"异常摘要（含冲突工号及人员）"}] },
  {eventType:EXTRA_LOGISTICS_RUNTIME_FAILURE_EVENT,moduleCode:'abnormal-expense',resourceCode:'extra-logistics-expenses',label:'额外运杂费运行故障',conditionDescription:'首次失败立即告警；相同根因累计次数，持续故障每60分钟汇总；应用与n8n同一次execution关联去重',defaultChannel:'WECHAT_WORK',messageType:'text',defaultTemplate:'【{alertTitle}】\n任务：{jobName}\n首次失败：{firstFailedAt}\n最近失败：{failedAt}\n累计失败：{failureCount}\n失败阶段：{failedPhase}\n错误代码：{errorCode}\n脱敏根因：{rootCause}\n最近运行ID：{runId}\n{link}',allowedRecipientRules:[FIXED_USERS_RECIPIENT_RULE],templateVariables:[{key:'alertTitle',label:'告警类型'},{key:'jobName',label:'任务名称'},{key:'firstFailedAt',label:'首次失败时间'},{key:'failedAt',label:'最近失败时间'},{key:'failureCount',label:'累计失败次数'},{key:'failedPhase',label:'失败阶段'},{key:'rootCause',label:'脱敏根因'},{key:'runId',label:'最近运行ID'},{key:'link',label:'管理入口'}]},
  {eventType:EXTRA_LOGISTICS_RUNTIME_RECOVERED_EVENT,moduleCode:'abnormal-expense',resourceCode:'extra-logistics-expenses',label:'额外运杂费运行恢复',conditionDescription:'仅在超时协调任务真实完成后，对本次所有未恢复故障周期发送一条恢复通知',defaultChannel:'WECHAT_WORK',messageType:'text',defaultTemplate:'【KDOS额外运杂费运行恢复】\n任务：{jobName}\n故障开始：{firstFailedAt}\n恢复时间：{recoveredAt}\n持续失败：{failureCount}\n恢复运行ID：{runId}\n本轮处理数量：{processedCount}\n{link}',allowedRecipientRules:[FIXED_USERS_RECIPIENT_RULE],templateVariables:[{key:'jobName',label:'任务名称'},{key:'firstFailedAt',label:'故障开始时间'},{key:'recoveredAt',label:'恢复时间'},{key:'failureCount',label:'持续失败次数'},{key:'runId',label:'恢复运行ID'},{key:'processedCount',label:'处理数量'},{key:'link',label:'管理入口'}]},
  {eventType:EXTRA_LOGISTICS_EVENT,moduleCode:'abnormal-expense',resourceCode:'extra-logistics-expenses',label:'额外运杂费流程通知',conditionDescription:'正式AI退回、有效节点任务、重新确认、人工退回、配置异常或完成归档同事务触发；投递时复核当前接收人和业务状态',defaultChannel:'WECHAT_WORK',messageType:'text',defaultTemplate:'【{title}】\n异常单号：{documentNo}\n阶段：{stage}\n截止时间：{dueAt}\n{message}\n{link}',allowedRecipientRules:[EXTRA_LOGISTICS_RECIPIENT_RULE],templateVariables:[{key:'title',label:'通知事项'},{key:'documentNo',label:'异常单号'},{key:'stage',label:'当前阶段'},{key:'dueAt',label:'审批截止时间'},{key:'message',label:'处理说明'},{key:'link',label:'获权详情链接'}]},
  { eventType:"erp.sync.failed",moduleCode:"data-operations",resourceCode:"erp-order-sync",label:"ERP同步失败预警",conditionDescription:"任一ERP同步运行或独立同步流失败后立即通知固定接收人，每个运行ID仅入队一次",defaultChannel:"WECHAT_WORK",messageType:"text",defaultTemplate:ERP_SYNC_FAILED_TEMPLATE,allowedRecipientRules:[FIXED_USERS_RECIPIENT_RULE],templateVariables:[{key:"sourceName",label:"ERP数据源"},{key:"syncTask",label:"同步任务"},{key:"failedAt",label:"失败时间"},{key:"failedPhase",label:"失败阶段"},{key:"errorReason",label:"错误原因"},{key:"lastSuccessfulAt",label:"最后成功同步时间"},{key:"runId",label:"运行ID"}] },
  { eventType:"erp.order_sync.failed",moduleCode:"data-operations",resourceCode:"erp-order-sync",label:"ERP订单同步失败预警",conditionDescription:"ERP订单staging失败后按source统计失败次数，每个运行ID仅入队一次",defaultChannel:"WECHAT_WORK",messageType:"text",defaultTemplate:ERP_ORDER_SYNC_FAILED_TEMPLATE,allowedRecipientRules:[FIXED_USERS_RECIPIENT_RULE],templateVariables:[{key:"sourceName",label:"ERP数据源"},{key:"syncTask",label:"同步任务"},{key:"failedAt",label:"失败时间"},{key:"failedPhase",label:"失败阶段"},{key:"errorReason",label:"错误原因"},{key:"consecutiveFailureCount",label:"连续失败次数"},{key:"lastSuccessfulAt",label:"最后成功同步时间"},{key:"nextExpectedAt",label:"预计下次同步时间"},{key:"runId",label:"运行ID"}] },
  { eventType:"erp.sync.recovered",moduleCode:"data-operations",resourceCode:"erp-order-sync",label:"ERP同步恢复通知",conditionDescription:"来源状态由FAILED转为ACTIVE且真实同步成功后每次故障周期只通知一次",defaultChannel:"WECHAT_WORK",messageType:"text",defaultTemplate:ERP_SYNC_RECOVERED_TEMPLATE,allowedRecipientRules:[FIXED_USERS_RECIPIENT_RULE],templateVariables:[{key:"sourceName",label:"ERP数据源"},{key:"firstFailedAt",label:"首次失败时间"},{key:"recoveredAt",label:"恢复时间"},{key:"consecutiveFailureCount",label:"连续失败次数"},{key:"recordsRead",label:"读取记录数"},{key:"recordsInserted",label:"新增记录数"},{key:"recordsUpdated",label:"更新记录数"},{key:"runId",label:"运行ID"},{key:"sourceStatus",label:"数据源状态"}] },
  { eventType:'workflow.abnormal.judgment_assigned',moduleCode:'workflow',resourceCode:'abnormal-responsibility-judgments',label:'异常责任判定人通知',conditionDescription:'异常单新增或实际字段变更后，按当前未完成关联子单的判定人通知待处理事项',defaultChannel:'WECHAT_WORK',messageType:'text',defaultTemplate:'【异常责任待判定】\n异常单号：{abnormal_no}\n异常类别：{category_name}\n客户：{customer_code}\n订单号：{order_no}\n判定部门：{department}\n请完成责任划分。\n{link}',allowedRecipientRules:[ABNORMAL_JUDGE_RECIPIENT_RULE],templateVariables:[{key:'abnormal_no',label:'异常单号'},{key:'category_name',label:'异常类别'},{key:'customer_code',label:'客户'},{key:'order_no',label:'订单号'},{key:'department',label:'判定部门'},{key:'link',label:'责任判定链接'}] },
  {
    eventType: "finance.monthly.daily_summary",
    moduleCode: "finance",
    resourceCode: "finance-e10-monthly",
    label: "财务月度数据每日汇总",
    conditionDescription: "每天08:30（上海时间）汇总当月有效订单；仅向已启用规则配置的接收人推送",
    defaultChannel: "WECHAT_WORK",
    messageType: "text_file",
    defaultTemplate: "【财务月度数据汇总】\n\n月份：{yearMonth}\n订单数：{orderCount}\n本月接单发生额：{orderTotal}元\n\n事业部分布：\n{departmentSummary}\n\n汇总时间：{occurredAt}\n最近数据读取：{lastReadAt}",
    allowedRecipientRules: [FIXED_USERS_RECIPIENT_RULE],
    templateVariables: [
      { key: "yearMonth", label: "汇总月份" },
      { key: "orderCount", label: "有效订单数" },
      { key: "orderTotal", label: "本月接单发生额（元）" },
      { key: "departmentSummary", label: "事业部分布" },
      { key: "occurredAt", label: "汇总时间" },
      { key: "lastReadAt", label: "最近数据读取时间" }
    ]
  },
  {
    eventType: "finance.daily_sync.failed", moduleCode: "finance", resourceCode: "finance-e10-monthly",
    label: "财务每日同步失败告警", conditionDescription: "财务每日同步完成有限重试后仍失败时，按上海业务日生成一次告警；不含订单及金额明细",
    defaultChannel: "WECHAT_WORK", messageType: "text",
    defaultTemplate: "【KDOS财务每日同步异常】\n业务日期：{businessDate}\n失败阶段：{failedPhase}\n执行次数：{attempts}/{maxAttempts}\n错误代码：{errorCode}\n来源汇总：{expectedCount}\n分页读取：{actualCount}\n最后完整成功：{lastSuccessfulAt}\n数据处理：{publishedState}\n日报处理：{summaryStatus}\n请信息化管理人员检查任务运行记录。",
    allowedRecipientRules: [FIXED_USERS_RECIPIENT_RULE],
    templateVariables: [
      {key:"businessDate",label:"业务日期"},{key:"failedPhase",label:"失败阶段"},{key:"attempts",label:"已执行次数"},
      {key:"maxAttempts",label:"最大尝试次数"},{key:"errorCode",label:"错误代码"},{key:"expectedCount",label:"来源汇总数量"},
      {key:"actualCount",label:"分页读取数量"},{key:"lastSuccessfulAt",label:"最后完整成功时间"},{key:"publishedState",label:"数据发布状态"},{key:"summaryStatus",label:"日报处理状态"}
    ]
  },
  { eventType: "mps.order_allocation.batch_changed", moduleCode: "planning", resourceCode: "mps-order-allocations", label: "订单分配新增/变更", conditionDescription: "订单分配实际新增或非金额业务字段变更时按操作批次触发", defaultChannel: "WECHAT_WORK", messageType: "text_file", defaultTemplate: "【PMC订单分配通知】", allowedRecipientRules: [ORDER_ALLOCATION_DYNAMIC_RECIPIENT_RULE], templateVariables: [{key:"actorName",label:"操作人"},{key:"occurredAt",label:"操作时间"},{key:"batchId",label:"操作批次"}] },
  {
    eventType: "equipment.status.fault_changed",
    moduleCode: "planning",
    resourceCode: "equipment-status-report",
    label: "设备故障变化",
    conditionDescription: "故障时长发生变化且新值大于0时触发；可同时投递到已配置的个人和群路由",
    defaultChannel: "WECHAT_WORK",
    allowGroupRoute: true,
    messageType: "text",
    defaultTemplate: EQUIPMENT_FAULT_TEMPLATE,
    allowedRecipientRules: [EQUIPMENT_RESPONSIBLE_RECIPIENT_RULE, FIXED_USERS_RECIPIENT_RULE],
    templateVariables: [
      { key: "equipmentId", label: "设备 ID" },
      { key: "equipmentCode", label: "设备编号" },
      { key: "equipmentName", label: "设备名称" },
      { key: "divisionId", label: "事业部 ID" },
      { key: "divisionName", label: "事业部" },
      { key: "oldFaultMinutes", label: "原故障时长" },
      { key: "newFaultMinutes", label: "新故障时长" },
      { key: "faultReason", label: "故障原因" },
      { key: "actorUserId", label: "填报人 ID" },
      { key: "actorName", label: "填报人" },
      { key: "occurredAt", label: "发生时间" }
    ]
  },
  {
    eventType: "equipment.daily_report",
    moduleCode: "planning",
    resourceCode: "equipment-dashboard",
    label: "设备管理日报",
    conditionDescription: "由设备日报任务生成文字和图片，再按启用路由发送至企业微信群",
    defaultChannel: "WECHAT_GROUP_WEBHOOK",
    messageType: "text",
    defaultTemplate: "{content}",
    allowedRecipientRules: [],
    templateVariables: []
  },
  {
    eventType: "mps.sync_exception.immediate",
    moduleCode: "planning",
    resourceCode: "mps-data-exceptions",
    label: "主计划同步异常即时提醒",
    conditionDescription: "新建或业务状态版本变化的、需要人工处理的主计划一致性异常；持续未解决时按异常版本去重",
    defaultChannel: "WECHAT_GROUP_WEBHOOK",
    messageType: "text",
    defaultTemplate: "{content}",
    allowedRecipientRules: [],
    templateVariables: []
  },
  {
    eventType: "mps.sync_exception.daily_summary",
    moduleCode: "planning",
    resourceCode: "mps-data-exceptions",
    label: "主计划同步异常工作日汇总",
    conditionDescription: "工作日08:35（Asia/Shanghai）推送当前未解决、当日新增和已解决主计划异常汇总",
    defaultChannel: "WECHAT_GROUP_WEBHOOK",
    messageType: "text",
    defaultTemplate: "{content}",
    allowedRecipientRules: [],
    templateVariables: []
  },
  {
    eventType: "shipping_plan.key_fields_changed",
    moduleCode: "planning",
    resourceCode: "mps-shipping-plans",
    label: "出货计划关键字段变化",
    conditionDescription: "已有出货计划的关键字段发生实际变化时触发",
    defaultChannel: "WECHAT_WORK",
    messageType: "text",
    defaultTemplate: SHIPPING_PLAN_KEY_FIELDS_CHANGED_TEMPLATE,
    allowedRecipientRules: [FIXED_USERS_RECIPIENT_RULE],
    templateVariables: [
      { key: "recordId", label: "记录 ID" },
      { key: "customerCode", label: "客户编码" },
      { key: "orderNumber", label: "订单编号" },
      { key: "itemCode", label: "品项编码" },
      { key: "itemName", label: "品项名称" },
      { key: "deliveryNumber", label: "交期编码" },
      { key: "divisionName", label: "承接事业部" },
      { key: "changeSummary", label: "变更内容" },
      { key: "actorName", label: "修改人" },
      { key: "occurredAt", label: "发生时间" }
    ]
  }
] as const satisfies readonly NotificationEventDefinition[];

const byEventType = new Map<string, NotificationEventDefinition>(
  definitions.map((definition) => [definition.eventType, definition])
);

export const notificationEventDefinitions = (): readonly NotificationEventDefinition[] => definitions;

export const notificationEventDefinition = (eventType: string): NotificationEventDefinition | undefined =>
  byEventType.get(eventType);

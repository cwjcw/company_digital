# E10 生产入库接入

运行实证入口：本地 `outputs/CODEX_PROGRESS.md` 及 `outputs/KDOS_E10_FINISHED_GOODS_INBOUND_ACCEPTANCE.md`。本文件记录稳定合同；启用时刻、发布SHA、真实计数和实际任务成功证明以受限验收报告为准。

Migration1796760300000仅扩展正式入库数量精度与租户/暂存复合追溯关系；E10事实由事务内投影能力标记及数据库trigger保护，旧手工/Excel路径不能伪造、覆盖或删除。原T+无追溯元数据记录保持原有行为。所有新水位/修改时间显式携带Asia/Shanghai偏移（+08:00），UTC回读先转换为源业务时区再比较SQL Server datetime2。

源表及字段：MO_RECEIPT(MO_RECEIPT_ID,DOC_ID,DOC_NO,DOC_DATE,TRANSACTION_DATE,ApproveStatus,CreateDate,LastModifiedDate)，MO_RECEIPT_D(MO_RECEIPT_D_ID,MO_RECEIPT_ID,MO_ID,ITEM_ID,BUSINESS_UNIT_ID,ACCEPTED_QTY,ACCEPTED_INVENTORY_QTY,ApproveStatus,CreateDate,LastModifiedDate)。DOC类别5A为生产入库，库存动作提供符号；TRANSACTION_LINE按SOURCE_ID_RTK='MO_RECEIPT.MO_RECEIPT_D'/SOURCE_ID_ROid核验实际库存数量。业务日期采用DOC_DATE，保留TRANSACTION_DATE证据，避免跨期日期混同。

审核状态复用既有统一E10状态合同（Y/N/V），并对入库真实库存流水独立交叉核对；本次不凭状态字面含义或仅Y就假定发生有效库存增加。

唯一订单归属：MO_RECEIPT_D.MO_ID → MO_DEMAND（DEMAND_DOC_RTK严格为SALES_ORDER_DOC.SALES_ORDER_DOC_D.SALES_ORDER_DOC_SD）→ SALES_ORDER_DOC_SD → SALES_ORDER_DOC_D → SALES_ORDER_DOC，必须同ITEM_ID、同业务单位、只有一个订单ID。多订单及缺证据不分配；同订单多行不展开入库事实。未知业务类别不进入确认数量。数量采用精确decimal且保留正负，不从库存总量/发货量推算。

同步与核对设计：复用e10-main原运行、批次、事件、finished-goods-inbound-v1投影；新增流独立初始化游标与成功标记，不重跑其他流；每30分钟原入口进行修改时间＋UUID增量、两分钟重叠，另外有界轮转重读至多2000条既有身份。子表CT未启用，头/流水CT仅1天保留，故不启用源库配置，也不依赖CT覆盖删除。轮转核对保留失效原始证据、通过原批次事务更新状态并发出变化事件；失败不推进对应核对游标。核对完整周期约ceil(暂存入库数/2000)×30分钟，监控最近一轮完成时间；离线超过窗口后保守保留数据，补跑受控核对。

历史覆盖：2026-01-01 00:00:00 Asia/Shanghai至本次初始化读取上界。较早订单保守标记覆盖不足，不猜历史零入库。原T+数据、稳定KDOS ID、主计划科加白名单、计划准入/分摊与报工不变；不新增消息推送。

回滚：已有E10事实时禁止仅关闭开关后直接部署旧BOM查询。先将本地受限.env的KDOS_E10_INBOUND_ENABLED设为false，通过现有受保护批次Application暂停E10入库发布（source_active=false，保留原始载荷/稳定身份并记录RELEASE_ROLLBACK原因，不伪造ERP删除），在新版本中排空这些失效事件并确认旧查询不再读取E10后，才部署此前应用版本（保留原三个采集/投影任务）。恢复发布须先完成受控完整来源核对及正式投影追平，再启用新增流；保留全部来源、事件、原始证据、正式身份、批次和游标；不回滚覆盖数据库、不重置消费者或其他流。发布前按runbook备份双数据库和uploads。敏感原始证据仅本地受限日志及正式数据库，禁止提交Git。

## 受控切换

Python调度直接读取工作区，新增流默认关闭（`KDOS_E10_INBOUND_ENABLED=false`），开发期间不让现有Timer调用尚未部署的API。完成测试、GitHub main同步、备份、严格迁移CLI与部署健康检查后，用现有E10采集锁手工执行 `sync.py inbound --source e10-main`；该入口只处理新增入库流，其他流不做初始化或重读。核对暂存/正式投影后在本地受限.env设`KDOS_E10_INBOUND_ENABLED=true`，原30分钟Timer自然接入。失败保留开关关闭、原任务继续，修复后按原游标重试；不新增Timer、cron、n8n或通知。

BOM完成发布门禁：已完成入库bootstrap及之后成功的inbound_detail运行，来源ACTIVE且当前无RUNNING，原正式入库消费者已启用且无E10待投影事件。记录本身还须通过正式投影与staging数量/来源/租户追溯一致、原有效状态及覆盖/订单链接校验。分页初始化/失败半批/负数待投影时保守在手，避免混合代次造成过早完成。既有T+与BOM Y/N等合同不变。

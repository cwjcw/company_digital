# 订单BOM明细：分配日等待与不可变初始状态（2026-11-25）

本合同替代旧明细展示/等待口径；三ERP匹配、有效条件、审核日期、多来源候选分析及另外两表布局保留。资源仍为rd-order-bom-report，支持read/export/print；仅`rdExpectedDate`开放获权人工编辑，无人工新增/导入/删除，内部追踪/历史为系统技术表，不适用业务删除标准。

## 数据关系与采集

追踪身份为(tenant_id,allocation_id)，复合外键关联mps_order_allocations(tenant_id,id)，不以订单/品号去重。Migration138建立状态、历史、租户采集边界；先锁分配表登记所有既有记录initial_capture_eligible=false，启用前新增仍属历史；ACTIVATE在同样锁下记录启用时间及历史数，此后INSERT才eligible=true。旧单修改/重新审核/改派永不改变资格，历史initial_bom_status永远NULL。

分配事件触发器只持久登记身份/首次分配日和pending，覆盖手工/API/Excel/同步，不计算BOM。新单有事业部时取创建瞬间上海日期；创建无事业部时取首次NULL→事业部实际发生日期，后续改派不改。历史用创建审计after_json.divisionId非空证明created_at，或首次审计NULL→有事业部时间；无可靠证据留空，不用updated_at/imported_at/order_date代替。日期证据保存在allocation_date_basis。

Application Command消费pending：复用MasterPlanSyncService现有60秒检查器（仅消费研发技术事件，不改计划规则或六项配置），现有E10增量/T+串行对账成功也触发处理；不新增调度器/工作流/消息。索引成功提交同事务将追踪标pending；失败保留pending和实际异常/尝试时间，下次重试。T+整批使用租户会话advisory gate，消费者用同key事务try-lock，双源中间不观察；开批先持久标两源RUNNING，进程中断后仍阻止负向确认；单事务一致读取三源active generation与状态，成功新快照后重算。任一SUCCESS且未过36小时来源的有效头即可确认Y；只有全部源SUCCESS且未过36小时、均无有效头才确认N。异常/未初始化/过期/RUNNING且无可靠有效头时保留可靠状态、锁值并登记原因。完整成功快照无头才可Y→N。

## 字段逐项设计（按展示顺序）

全部只读、不脱敏、不允许人工覆盖；隐藏不清空源数据，无条件必填/唯一输入校验/人工默认，无附件/子表/表单联动。每个字段独立read权限；筛选、排序、Excel及打印仍执行当前资源tenant/read∩export及原事业部/本人范围。重复值均允许，NULL与0区分。

|中文/英文key|所属表与关联/更新触发|类型/属性/默认/公式|权限/可见/提示/空值|
|---|---|---|---|
|承接事业部 divisionId|allocation.division_id→organization_units.id/name，实时查询|部门单选，只读，稳定UUID，无默认|read；空显示待匹配，无提示|
|订单号 orderNumber|allocation.order_number，实时|文本无格式，只读，原值|read；无提示|
|品号 itemCode|allocation.item_code→三源原码精确匹配，不trim/改大小写|文本无格式，只读，原值|read；无提示|
|品名 itemName|allocation.item_name，实时，不参与匹配|文本无格式，可空，只读|read；无提示|
|下单日期 orderDate|allocation.order_date，实时|日期YYYY-MM-DD，可空|read；不回推ERP历史|
|分配日期 allocationDate|state.allocation_date，首次实际事业部分配证据|日期YYYY-MM-DD，可空；永不随数量/交期/改派变化|read；缺可靠历史证据留空|
|客户交期 customerDueDate|allocation.expected_shipping_date，实时，保留原合同|日期YYYY-MM-DD，可空|read；不更改分配主表|
|下单时BOM状态 initialBomStatus|state.initial_bom_status，新单首次有效观察写一次|字典Y/N，可空；绿Y红N，历史空白|read；实际是首次分配报表同步观察，不回溯下单日；无编辑|
|BOM状态 bomStatus|state.current_bom_status，成功同步Application观察|字典Y/N，绿Y红N；无法核验保留旧可靠值|read；无其他字典值|
|BOM来源系统 bomSources|三源全部有效头来源集合，查询动态|文本E10/科加智能/凯南智能，注册顺序顿号连接，无有效头空|read；不自动仲裁来源|
|BOM审核日期 bomApprovalDate|所有有效BOM头原ERP审核时间中的最新可靠时间|日期YYYY-MM-DD；忽略空值、不可靠值及1900哨兵日期；均无可靠值时为空|read；多来源/多版本取最新审核时间；不用于等待计算|
|BOM等待天数 bomWaitingDays|state锁值或上海今日动态|数字0位；N=max(0,上海今日-分配日)，Y=locked_waiting_days；无可靠日/锁值空|read；支持数值筛选排序，0不等于空|

来源候选更新时间sourceModifiedTimes、同步状态sourceSyncStatus、来源说明bomSourceNote、当前等待天数currentWaitingDays从明细列/候选/筛选/排序/导出/打印目录移除；后台计算/源字段/冲突分析不删。两汇总保留sourceSyncStatus列。旧个人DISPLAY/PRINT配置按现行字段裁剪，非法过滤/排序字段返回400，不产生列或白屏。

## 订单BOM汇总新增字段（2026-11-26）

|中文/英文key|所属表与关联/更新触发|类型/属性/默认/公式|权限/可见/提示/空值|
|---|---|---|---|
|下单时BOM完成率 initialBomCompletionRate|订单BOM汇总视图；按既有事业部+订单号分组，组内品项按品号去重；来源为各明细initialBomStatus，无独立持久化或刷新触发|数字百分比，只读，精度2位小数；`初始Y去重品项数 / (初始Y去重品项数 + 初始N去重品项数) × 100`；只统计状态严格为Y/N的记录，NULL/空值不参与，避免将历史无可靠初始状态当作N；分母为0时返回NULL而非0%|read字段权限；仅订单BOM汇总可见，放在现有BOM完成率之后；服务端筛选/排序、Excel导出和打印沿用该视图字段权限；若旧个人DISPLAY配置从未记录过此字段，则默认显示；已明确记录为隐藏时保留用户选择；无人工编辑、默认值、脱敏、必填、唯一或跨表写入；NULL显示为横线/空白|

## 研发预计日期与完成率 Excel 格式（2026-12-01）

历史版本仅开放研发预计日期；当前字段集合及权限以文末2026-12-09合同增补为准。字段顺序紧跟下单日期，后接分配日期、客户交期；三个报表视图继续复用同一资源和表格。既有 `rd_allocation_bom_state` 作为存储表，使用其 `(tenant_id, allocation_id)` 主键及对 `mps_order_allocations(tenant_id,id)` 的复合外键；不得按订单号或品号关联。新字段仅由获权用户经研发预计日期编辑命令写入，自动分配事件、BOM观察、E10/T+索引同步及服务重启不得生成、回填或覆盖它。历史值为空，不运行回填。日期可空，采用 `YYYY-MM-DD`，默认NULL；清空通过明确提交空值完成。

|中文/英文key|所属表及关联/触发|类型/默认/格式/校验|权限/显隐/联动/提示|
|---|---|---|---|
|研发预计日期 rdExpectedDate|`rd_allocation_bom_state.rd_expected_date` → `(tenant_id,allocation_id)` → `mps_order_allocations(tenant_id,id)`；仅获权人工编辑命令维护，审计记录同事务写入；不从客户交期、评审交期、BOM审核日期或品号推导|日期 `YYYY-MM-DD`；可空，默认NULL；允许填写、修改、清空；拒绝非法日历日期；历史记录不回填|明细表 read 字段权限控制可见，update 字段权限和资源 update/记录数据范围同时控制编辑；无权人员只读；隐藏不清空；不脱敏、不参与公式、无附件/字典/选项/主子表/跨表联动；无值显示空白|

## 编辑入口修复（2026-12-01）

公共列表的行操作能力属于服务端控制的布尔元数据：本资源在 `TableFilterSource.rowCapabilityKeys` 显式登记 `canEditExpectedDate`，公共 `GET /table-filters/rows` 只保留已登记且类型为boolean的能力值。普通业务字段仍执行字段读取权限，客户端context/fieldKeys不能添加能力白名单。该标识不进入业务字段目录、候选、排序、打印及Excel。只有状态追踪记录存在且资源、字段、记录更新范围均通过时才为true；缺少追踪记录时为false，详情/保存继续拒绝不存在记录，不通过查询补建或修改业务数据。

编辑入口采用共享表格标准行级“编辑”操作列，仅在资源更新权限、该字段更新权限及当前分配记录更新数据范围均通过时显示。点击后先按分配记录ID重新读取服务端日期，成功后打开单字段标准表单弹窗；详情加载失败时不打开弹窗。提交携带重新读取的原日期作并发条件，在租户事务内校验记录范围、写日期与审计；null原值允许首次填写，缺少原值参数仍拒绝。其他明细字段保持只读。系统管理员、研发模块管理员按现有平台授权规则处理；普通用户不因本字段增加默认授权。

明细字段局部顺序：下单日期 `orderDate` → 研发预计日期 `rdExpectedDate` → 分配日期 `allocationDate` → 客户交期 `customerDueDate`。高级筛选按日期比较，服务端排序使用日期原值，显示/打印/Excel 日期格式为 `YYYY-MM-DD`。订单分配ID保持为详情唯一身份，不对外暴露为业务字段；同品号的不同分配记录分别保存。

订单BOM汇总及事业部BOM统计的 `completionRate` 仍使用既有0–100 API/计算值。公共 XLSX 导出仅对显式声明 Excel 百分比的字段写入比例数值并设置 `0.00%`；空值写为空白。该格式不改变API合同、计算公式、其他数值字段或报表筛选/排序口径。

## 状态机与历史

新单首次有效Y：initial=Y，锁0，记录真实检查完成时间/上海完成日期；首次N：initial=N，等待动态增长。初始采集异常保持空、pending起点与last_attempt/原因，恢复时记录真实检查时间和delay秒，不伪造分配时状态。initial一旦写入数据库守卫禁止覆盖。

N→Y锁上海确认日期-原始分配日，保存first_completed_at/date/days（只填一次）、latest_completed_at/date和locked_waiting_days及证据。持续Y不改任何完成时间/锁值；Y→N仅改当前状态，所有完成历史继续保留，页面用今日-原分配日；再次N→Y新增历史、更新latest/锁值，不覆盖first。历史表以状态version唯一且UUIDv7；全流程tenant事务advisory锁+行锁，重复/并发幂等。历史Y基线可保留旧唯一审核日期算出的可证明旧值并标LEGACY_ORDER_APPROVAL，不设上线日为完成日；无可靠值保留空。历史N以后转Y正常记录但initial永远空。

## 公共表格与统计

复用KdosDataTable、现有高级筛选/候选服务、字段排序/个人列宽/显示/PRINT偏好、服务端全匹配Excel。明细、订单汇总、事业部统计三个view均使用同一后端白名单resource的独立表内导出，导出上下文必须带view，并继承当前搜索、高级筛选、列筛选、排序、tenant、数据范围及字段read权限；授权判定为同resource的read∩export，后端再次校验。只读VIEW_ALL/ADD_VIEW_ALL预置组对本报表允许export，不改变其它resource的预置权限；无export仍隐藏按钮且API返回403。initial支持Y/N/is_empty；allocationDate、rdExpectedDate均支持日期筛选排序；日期和表头/数据全部居中。明细13业务列；保留系统列规范，无新管理页。来源异常保留原机制但无新增消息。

两汇总字段布局不变，去重仍按原订单/品号/事业部。平均仅当前Y且bomWaitingDays非NULL参与，禁止NULL→0，使用同一detail状态/锁值，不重复ERP计数。

## 验收与回滚

L3：隔离PG18覆盖迁移前有数据/NULL事业部/历史日期审计、边界及启用间隙、新单Y0/N→Y锁定/持续Y/Y→N/N→Y保留first、重复并发、多分配身份、租户RLS、故障/过期/批次锁、筛选排序/字段权限/Excel/PRINT目录。生产不造测试订单。仅白名单Migration138，备份后发布API/Web并ACTIVATE，记录边界/历史数、历史initial非空必须0，核验现有n8n；真实Chrome与构建/接口检查分别报告。回滚应用镜像、停本功能采集enabled，保留全部追踪/历史/源代次，down禁止删表；旧订单分配触发器仅技术登记不改主表值。


## 明细二级视图（2026-12-02，历史规则）

保留原明细/订单汇总/事业部统计三个一级标签，仅明细内部工具栏上方增加公共Segmented：全部（默认）、已完成、在手。共用资源`rd-order-bom-report`、字段13列/顺序及日期编辑组件，所有二级视图的DISPLAY/列宽/冻结等仍使用`rd-bom-detail`；不迁移/重置个人配置，无新增资源/表/迁移。

旧版服务端上下文`view=detail, detailView=all|completed|in-hand`曾按最终BOM状态划分；该完成条件由2026-12-09合同替换。非明细不接受非all的detailView，未知值400。先原准入/tenant/read∩export/数据范围，再最终状态预置限制，再用户搜索/FilterGroup（含OR），之后候选/排序/计数/分页。列表、候选、Excel及打印共用同一查询；全部导出仍受detailView限制。

切换二级视图重置临时查询及第一页，隔离数据缓存/选择；复用相同个人配置缓存。日期保存使同资源全部明细查询缓存失效；切换重新读取当前有效状态，不复制编辑接口/弹窗，不向生产订单写测试日期。两张汇总的上下文、个人配置及统计公式/百分比导出均保持原合同。

验证：API预置查询/状态反向变化、真实公共控制器→隔离PostgreSQL→候选/Excel/打印范围及权限交集；Chrome实际公共服务链路覆盖系统管理员、研发管理员、限定更新范围和只读用户。生产验收使用授权账号只读业务交互，临时个人字段/顺序/列宽设置必须恢复；真实订单Excel及任何凭据仅留本地忽略路径。具体运行结果在outputs/CODEX_PROGRESS.md及本任务报告。

## 批量维护及Excel更新（2026-12-02）

本节仅适用于“研发中心 → BOM报表 → 订单BOM明细”的全部/已完成/在手三个二级视图；继续共用资源`rd-order-bom-report`、个人表格配置`rd-bom-detail`。订单BOM是订单分配和BOM状态的派生投影；历史实现仅开放`rdExpectedDate`。当前`pmcRequiredDate`与它独立维护。不支持新增/删除，不修改ERP、订单分配、BOM匹配/状态/等待、汇总规则或同步任务。

记录选择沿用`KdosDataTable`最左固定复选框、稳定分配记录ID、跨页选择、清空及服务端总数`已选N/M`。全选仅选当前页。视图切换重置选择和临时筛选；普通导出使用唯一标准入口，有选择优先按所选ID导出，字段仍为当前可见且有读权限的业务列，不含ID/版本。更新模板使用独立的“下载导入模板”入口，不从普通导出拼装。

批量修改沿用公共选择工具栏和标准批量修改弹窗结构，只有显式进入编辑模式且具备资源`batch_update`、资源`update`、`rdExpectedDate`字段修改权限及有效所选记录时才可执行。一次只修改研发预计日期；日期采用`YYYY-MM-DD`，明确提供清空操作；空白输入不解释为清空。最多50000条，不自动拆批。每条重新校验tenant、读/更新/批量修改数据范围、业务记录有效状态及版本。部分业务校验失败按公共框架返回逐记录结果；成功项和失败项均写批次审计，成功项同时保留日期修改前后值。重复请求由稳定幂等键保护。

受控Excel仅开放更新已有数据：服务端按当前二级视图、筛选、搜索、租户及read∩update∩import∩batch_update数据范围查询，模板最大5000行并超限拒绝。可见合同列仅含正式记录ID（订单分配稳定ID）、服务端版本和研发预计日期；工作簿带隐藏服务端身份清单，并在短期租户/用户预览存储中登记行号、真实ID和版本，上传必须逐行匹配；篡改/重排ID或版本、复制其它模板身份、删除身份清单均拒绝。订单/品号等只读参考列不属于现行模板合同，因此不添加。ID、版本不可变更；不按订单号或品号匹配。缺ID/版本、伪造/重复ID、失效/越权/跨租户身份均拒绝；普通空白单元格不改变日期，合法日期设置日期，精确文本`【清空】`显式清空；无效日期拒绝。上传后仅解析、校验并预览，不自动写入；确认时重新检查权限、范围、状态、版本，并复用同一日期写入命令及事务审计。加密文件在任何解析前返回`该文件被加密,请解密后再导入.`。确认使用导入预览ID及幂等保护。

版本为`rdExpectedDate`专属正整数版本，初始为1，仅在研发预计日期实际发生变化时递增；BOM同步、订单分配变化、状态/等待采集不递增。单行编辑、网页批量和Excel更新均携带数据库读取的真实版本并使用同一核心日期命令，旧日期比较不再单独承担并发合同。模板下载仅要求相应read及更新模板授权，不因下载开放写入；网页批改及Excel确认分别重新检查各自要求的操作、字段权限和数据范围。三个二级视图共用权限，不创建新权限资源或扩大既有授权组。

本能力新增结构仅限日期专属版本列及租户/用户/资源受限的短期导入预览与幂等结果存储；不回填业务日期、不创建BOM记录。正式Migration、隔离PG全链路测试、GitHub/生产版本和Chrome人工交互结果记录于本任务验收报告。


## 生管要求日期与订单入库完成视图（2026-12-09，当前合同）

本节覆盖前文“仅研发预计日期可编辑”及“已完成/在手按BOM Y/N”的历史描述。研发预计日期、BOM Y/N及既有BOM等待、锁定、来源和汇总公式继续独立存在。

### 当前字段与日期维护

三个明细视图继续复用`rd-order-bom-report`资源及个人配置`rd-bom-detail`。明细字段顺序为下单日期 `orderDate` → 生管要求日期 `pmcRequiredDate` → 研发预计日期 `rdExpectedDate` → 分配日期 `allocationDate` → 客户交期 `customerDueDate`。全部采用日期 `YYYY-MM-DD`，不增加汇总字段。

|中文/英文key|所属表与关联/更新触发|类型、默认、格式、校验与公式|权限、显隐、联动与提示|
|---|---|---|---|
|生管要求日期 pmcRequiredDate|`rd_allocation_bom_state.pmc_required_date` → `(tenant_id,allocation_id)` → `mps_order_allocations(tenant_id,id)`；仅获权人工维护命令写入并在同一租户事务审计；自动分配、订单同步、BOM采集、ERP投影和重启不得覆盖|日期 `YYYY-MM-DD`；可空、默认NULL；允许填写/修改/显式清空；非法日历日期拒绝；历史不回填；无公式|独立字段read/update权限，并同时要求表级操作、tenant和记录数据范围；不硬编码人员或岗位；无权用户按read权限隐藏或只读；隐藏不清空；不脱敏、不与研发预计日期联动；无附件/字典/子表；空值显示空白|
|研发预计日期 rdExpectedDate|`rd_allocation_bom_state.rd_expected_date` → `(tenant_id,allocation_id)` → `mps_order_allocations(tenant_id,id)`；仅研发获权人工命令维护并审计；其他自动流程不得覆盖|日期 `YYYY-MM-DD`；可空、默认NULL；允许填写/修改/显式清空；非法日历日期拒绝；历史不回填；无公式|与生管要求日期独立read/update权限、独立行级能力和版本；不硬编码人员或岗位；无脱敏、联动、公式、附件/字典/子表；空值显示空白|

两个日期各有独立正整数版本：`pmc_required_date_version`、`rd_expected_date_version`。仅该字段实际变化时递增；另一日期、BOM状态及入库事实不递增。写入只更新各自列，行锁后比较各自版本，使不同人员维护不同日期可先后成功且不相互静默覆盖。每项写入独立重验表动作、字段权限、tenant、记录read/update/batch/import范围、有效状态和版本；审计仅记录实际字段前后值。

公共表格操作：单行编辑复用标准日期表单；进入顶部“编辑”后，可编辑单元格直接使用日期选择器；批量弹窗仅列出用户有修改权限且至少一条记录可编辑的日期字段，一次提交一个字段；逐行重新校验身份/范围/版本。普通导出继承read∩export，不含ID/版本等内部列。

更新模板不是普通导出。服务端按当前明细视图、筛选、搜索、tenant及read∩update∩import∩batch_update范围查询。参考列为品号、品名、BOM状态；其后只输出有read权限的日期列，其中仅有update权限的日期列可写；尾部为稳定记录ID、版本及隐藏模板身份清单。品号/品名/BOM状态只供参考。记录ID、版本不可更改；日期字段版本分别绑定各自日期列。空白表示不修改，精确`【清空】`表示清空，其他输入必须是有效日期。预览及确认均校验模板身份、detailView、字段权限、表动作、数据范围、字段专属版本及行状态；确认复用相同单字段写入命令、事务审计和幂等保护。禁止按品号或订单号批量匹配。加密检测须先于解析，提示原文为`该文件被加密,请解密后再导入.`。

逐资源布尔能力白名单分别登记`canEditPmcRequiredDate`和`canEditExpectedDate`。仅当记录、字段权限、表级动作和更新范围均通过才为true。公共行能力API不得过滤已登记能力，也不接受客户端扩展白名单；能力只用于UI提示，每个保存接口再次独立授权。

### 入库完成判定和三视图

三个明细视图继续使用服务端上下文`view=detail, detailView=all|completed|in-hand`，默认`all`。completed/in-hand不再读取BOM Y/N；BOM状态、颜色、同步、初始状态、等待/锁定、审核日期及汇总/事业部BOM公式保持不变。

报表分组身份至少为`(tenant_id, order_number, item_code)`；跨事业部分配属于同一个订单产品。有效需求只累计当前有效、未归档且符合原订单BOM准入记录的`allocated_quantity`，不能将每条分配行可能重复的完整`order_quantity`相加。需求必须大于0；相同品号的其他订单永不参与。

入库来源必须唯一解析为`(tenant_id, source_system, source_database, source_order_id)`，并精确关联订单号、品号及原始订单身份。先按原始订单身份+品号归集一次订单需求及入库，再将状态投影给其各条有效分配行；重复分配或跨事业部不得重复加量。相同可见订单号+品号若匹配多个未证明可合并的ERP身份、身份缺失、字段不一致或来源投影不完整，均标记未核实并留在在手。不得跨租户、账套、来源系统或原始订单ID求和。

T+正式入库事实沿用`erp_staging_raw_records`到`finished_goods_inbound`投影：仅`record_type=INBOUND_LINE`、`source_table=ST_RDRecord_b`、source active、未取消、`status_code=189`、稳定订单关联、唯一`source_key`且原始数量与投影数量相同的行可参与；保留原始数量正负号，退货/红字依源系统符号抵减。科加智能和凯南智能分别按账套/source_order_id隔离。不得复制仅限事业四部、科加账套的进度SQL。

E10既有order-sync适配器未实现`INBOUND_LINE`流，E10客户导入也不导入入库movement（当前`movements`为空）；因此现有代码没有能按原始订单身份证明的E10入库链。仅凭E10订单号+品号的入库投影属于未核实事实，不得据此判已完成。本需求不新建ERP抓取/同步任务；只有既有受控来源提供可核验身份和有效状态后才纳入。生产验收应报告E10覆盖或未核实状态，不把“没有证据”解释为“入库为零”。

`all`保留原订单BOM准入且不限制入库状态。`completed`要求当前有效需求>0、订单身份唯一核实、当前有效净入库数量≥需求且无缺失/异常关联。`in-hand`是全部记录的补集，包含未入库、部分入库、退货后不足、需求变更后不足及任意需求/入库未核实情况。同一快照每条有效分配仅归属一个视图，且`all=completed+in-hand`。

列表、候选值、count、快速搜索、高级/表头筛选（含OR）、排序、分页、选中记录、普通导出、更新模板、导入预览及打印都先应用服务端视图谓词，再应用用户条件；清空筛选或使用OR不得绕过。入库、退货和数量变化后实时重算并自动切换视图。未核实来源保留在手及现有诊断证据，不新增消息推送；不新增业务列、不改变BOM完成率统计。

### 验收与回退边界

隔离PG覆盖两日期各自read/write、首次填写/修改/清空/重填、单字段权限、双字段并发、审计、批量/单行/Excel模板、模板篡改、加密拒绝和幂等；视图覆盖需求0/部分/恰好/超额、退货抵减、账套身份隔离、同订单多行/跨事业部分配、重复/歧义订单身份、订单数量变化、未稳定关联、无效/撤销/重复流水、E10未核实来源、OR绕过、候选/导出/打印一致及`all=completed+in-hand`。不得令BOM/ERP同步互相写入两个日期。

赖泽州的研发中心模块管理员权限只通过正式管理员授权接口授予既有启用用户，保留其他合法授权且不授予系统管理员或其他模块权限；迁移、发布和线上验收遵守runbook及本任务进度记录的白名单步骤。

# KDOS engineering rules

- KDOS 开发、测试、排障和发布命令保存的日志统一放在本项目 `outputs/logs/YYYY-MM-DD/<task-slug>/<YYYYMMDDTHHMMSS+0800>-<step>-<attempt>.log`，日期/时间使用 Asia/Shanghai；执行前创建任务目录，并在进度文件记录路径。禁止将日志散落在 `/data/work/`、`/data/automation/`、仓库根目录或任意临时工作目录。运行服务继续使用已有 Docker/systemd 日志设施；留存、归档和敏感信息规则见 `docs/operations/LOGGING.md`。日志和本地归档不得提交 Git。
- KDOS 正式开发工作区固定为 `/data/automation/code/work/PMC/knweb`。日常功能开发、Bug 修复和小范围优化默认直接在 `main` 开发；只有大规模重构、高风险变更或确有并行隔离需要时才使用临时功能分支。未经用户明确授权，不新建分支或 Worktree。分支整合、GitHub 同步及保全要求遵守 `.agents/skills/kdos-form-platform/SKILL.md` 第 1.1 节；该规则适用于所有 KDOS 开发任务。
- 新建或调整 KDOS 业务表单页面布局时，读取 `.agents/skills/form-layout-design/SKILL.md`；目录即项目 Skill 入口，按其 description 自动识别适用任务。字段、权限和业务规则仍遵守 `kdos-form-platform` 与业务 `docskill`。
- 新建或修改业务表格行级编辑、新增/查看/编辑弹窗及主子表回填保存时，读取 `.agents/skills/form-modal-edit/SKILL.md`；目录即项目 Skill 入口，按其 description 自动识别适用任务。业务权限、状态和数据生命周期仍遵守 `kdos-form-platform` 与业务 `docskill`。
- 涉及订单分配、集团/月度/基础/周计划、主计划生命周期、计划生成/同步、工序任务、报工系统（含待报工）或相关故障排查时，读取 `.agents/skills/kdos-master-plan-system/SKILL.md` 及其中链接的主计划业务规范；目录即项目 Skill 入口，按其 description 自动识别适用任务。主计划业务准入、来源关系、自动同步和验收遵守该 Skill 与对应 `docskill`；基础计划是周计划直接来源，历史来源核实不是生成准入条件，未经用户确认不得恢复已取消的限制；通用权限/审计继续遵守 `kdos-form-platform`，涉及调度时同时遵守 `kdos-task-orchestration` 和任务台账。
- 新增或修改由业务字段变化、任务指派/改派触发的通知（包括企业微信通知）时，读取 `.agents/skills/business-change-notification/SKILL.md`；目录即项目 Skill 入口，按其 description 自动识别适用任务。通知字段、状态范围、收件人及业务文案仍以对应业务 `docskill` 为准；字段与权限规则继续遵守 `kdos-form-platform` 和既有业务 Skill。

- Controllers cannot access databases; they call Application or Query Services.
- Domain code cannot depend on NestJS controllers.
- Business modules cannot depend directly on Drizzle or external ERP clients.
- Planning cannot read T+ SQL; external systems use Integration Adapters and Canonical Models.
- Web, Excel, T+, system jobs and future AI writes all use Application Commands.
- 当需求的完整实现确实需要 API 调整时，可以直接新增、修改或删除路由、请求/响应契约及对外行为，无需另行征得用户授权；仍须控制在需求范围内，说明影响，更新调用方、文档和测试，并完成权限、安全、审计与部署验证。不得为与需求无关的改动随意调整 API。
- 对会影响运行效果的代码、前端、API、数据库结构或配置改动，本地完成不等于交付完成：相关验证通过后必须备份、迁移并部署到当前运行环境，再执行健康检查和面向用户的线上效果核验，让用户可以直接看到结果。除非用户明确要求暂不部署，或外部依赖/权限阻塞；发生阻塞时必须说明未上线范围、原因和恢复条件，不得把“代码已完成”表述为“已交付”。
- AI tools cannot access SQL/Drizzle and phase-one AI tools are read-only.
- Every Planning core table has `tenant_id`; repository transactions set tenant context for RLS.
- Frontend button/column hiding is not authorization; backend permissions and field access are mandatory.
- Every critical write records Audit; collaborative entities use optimistic `version`.
- `PUBLISHED` and `LOCKED` transitions must pass the Planning state machine.
- Quantity and money calculations use exact decimal arithmetic and PostgreSQL `numeric`.
- External writes and event consumers must be idempotent.
- 所有表格文件导入必须在解析内容前调用统一的加密文件检测；检测到加密容器时停止导入并原样提示“该文件被加密,请解密后再导入.”，不得将其混同为文件损坏、模板错误或服务端异常。
- WebSocket events contain only invalidation metadata, never complete sensitive rows.
- Use UUIDv7 business IDs; identity-provider subjects belong in `iam.identities`.
- Keep `four_department_tracker` read-only/retained until the user authorizes retirement.
- Never commit `.env`, credentials, tokens, T+ snapshots, database files, or uploaded business images.
- **KDOS 管理员认证与 Chrome 验收：** 需要调用管理员 API 或进行已授权的 Chrome 登录态/页面验收时，优先通过项目现有环境加载机制读取 `.env` 中已配置的 `ADMIN_USERNAME` 与 `ADMIN_INITIAL_PASSWORD`，并调用正式登录接口获取会话；不要重复要求用户提供已配置的凭据。环境变量存在不代表登录或权限有效，必须实际验证登录结果、当前身份及所需管理员权限。不得在终端、日志、报告、聊天、临时明文文件、命令行参数或 Git 中输出、复制、提交或泄露用户名、密码、Token、Cookie、Secret；不得修改密码、绕过正式认证、通过直接数据库修改取得管理员权限。任务结束时通过正式注销接口撤销 Refresh Token，并清除进程内临时认证状态。管理员身份不扩大当前用户明确授权的业务操作范围。
- 完成用户已授权的开发任务后，Codex 必须自行完成安全的 GitHub 同步闭环：检查工作区改动与敏感文件、运行相关验证、仅提交本任务文件、执行 git commit 与 git push 到项目已配置且允许的 GitHub 分支，记录 commit SHA/远程分支与推送结果；无需用户手动同步。禁止强制推送、绕过分支保护、覆盖他人修改或提交真实ERP/财务数据。若远程推送受权限或网络限制，准确说明未同步，不能将本地 commit 等同于已推送。
- SQL Server、企业微信和通讯录导出统一使用 `/data/automation/code/work/basci/basic_code` 的 `MSSQLDatabase`、`WeChatPusher` 和 `export_contacts`；密钥只保存在该工具包自己的 `.env`，不得复制到本项目。
- `WeChatPusher()` 使用计划中心默认自建应用；指定业务应用时使用 `WeChatPusher(app="...")`。群机器人只能显式调用 `send_robot_*()`，不得作为自建应用消息的自动回退。
- Do not introduce Kafka, Kubernetes, microservices, extra databases, or infrastructure without a proven requirement.
- Preserve AG Grid Community, the migration tests, and exactly one canonical set of 10 standard processes (cutting 下料, machining 机加, bending 折弯, spotWelding 点焊, welding 焊接, woodworking 木作, grinding 研磨, blank 毛坯, surfaceTreatment 表面处理, packaging 包装; 毛坯 sits between 研磨 and 表面处理). The registry lives in `@tracker/shared`; every dropdown, cycle field, reverse schedule, report and master-plan display derives from it.
- The retired legacy Planning module (97-field / 93-field monthly-plan columns, 14 legacy process definitions such as drawingBom, metalMain, woodMain, frontParts, woodwork, painting, acrylic, bakingPlating, rearPackingParts, assemblyPacking) must not be reintroduced as a formal business contract. Keep only historical migrations and retained read-only data.

See `ARCHITECTURE.md`, `SECURITY.md`, `docs/runbook.md`, and `docs/integration-guide.md` before changing a boundary.

## KDOS 页面导航设计

- 一个业务对象只提供一套主要导航；同一分类或目录不得同时在左侧树与右侧浏览区重复展示。
- 优先使用清晰的面包屑、单一主内容区和必要操作栏；不重复放置同一能力的按钮、菜单或筛选器。操作表单中的位置选择器可以保留。
- 页面居中、宽度受控、适当留白；普通员工界面简洁，管理操作按已有权限显示。
- 删除冗余 UI 必须保留实际业务能力、历史数据和原有链接，不改变授权边界。未来新增模块及页面改造均遵守这些原则。

## KDOS Dashboard 单表导出

- 所有正式 Dashboard 明细/汇总表（包括KdosDataTable）默认提供本表独立的服务端Excel导出；按钮位于该表Card/Toolbar，仅导出该表全部匹配记录，继承顶部及表内条件，禁止用前端当前dataSource/当前页生成文件。
- 同一Dashboard统一使用自己的read/export资源和字段权限，范围必须为read∩export并保持tenant隔离。无export权限隐藏按钮且后端403；tableKey采用后端白名单；英文xlsx文件名，输出业务显示值，禁止UUID和内部技术字段。
- KPI、Chart、环图和趋势图不提供Excel按钮。确因安全、敏感或临时查询结果需要豁免的表必须在对应合同/文档说明，不应等待用户逐表追加导出要求。

## KDOS 自动化任务调度治理（强制）

- 当需求涉及定时任务、E10/T+同步、n8n、systemd Timer/Service、cron、业务异步、通知、备份、脚本运行或运行时排障时，必须先阅读 `.agents/skills/kdos-task-orchestration/SKILL.md` 和 `docs/operations/TASK_REGISTRY.md`。
- 基础设施/灾备/常驻服务使用 systemd 或 Docker；业务定时及跨系统编排默认由 n8n 统一调度；事务性/高频事件消费由已有 KDOS Application/Worker/持久消费者承担。例外必须明确登记原因。
- 新建任务默认一个权威的自动调度入口；新建或确有必要迁移前检查生产 systemd（含 user）、cron、n8n 及应用内调度。**用户已确认现有任务不按业务重复任务处理，现有运行任务均维持原状，不强制迁移、不擅自停用或合并；即使不同调度器共享代码，也应在台账客观记录但不得自动整改。**不得仅凭仓库存在 unit 或脚本推断它已启用。
- 增改停任务时同步更新任务台账；仅有代码或 README 更改不等于生产迁移。必须提供执行证明、幂等/防并发、失败告警、补偿和回滚，并保护凭据及既有数据。

- 涉及同一重要定时任务连续生产故障、自动恢复预算、异步运行生命周期、真实入口端到端验收或调度SQL契约时，必须同时读取 `.agents/skills/scheduled-task-reliability/SKILL.md`。该Skill补充 `kdos-task-orchestration` 的生产排障与验收要求，不自动授权改动其他已运行任务。

## KDOS 业务表格删除标准

- 新增、修改或补齐**业务可维护表格**的删除入口、接口、权限或批量删除时，先阅读 `.agents/skills/table-delete-standard/SKILL.md` 并执行其检查清单。
- 适用业务可维护表；不适用于 ERP/E10/T+ 源系统只读表、审计日志、系统内部技术表和纯统计报表；业务状态禁止删除的记录遵循原有状态机和撤销/冲销逻辑。
- 删除操作使用已有 `delete` 表动作权限，无有效权限的用户**不可见**删除按钮，后端仍必须重新校验并返回 `403`；保持租户/数据范围/审计约束。
- 复用 `KdosDataTable.deleteAction`、既有权限体系及 Application Service，避免重复实现；如新增资源，先登记 `tableResourceRegistry`。

- 新增或修改业务可维护表格时也应读取上述 Skill 核对适用范围；支持用户显式调用 `$table-delete-standard`。加载 Skill 不自动授权全项目改造、真实删除、用户授权变更或无关测试。
- 与现有 Skill 协同：标准业务表遵守 `kdos-form-platform` 的“勾选行＋顶部工具栏删除”规则，表内不另设删除入口；验证按 `kdos-form-validation` 的实际影响分级执行，不默认运行全部测试层级。现有归档、不可删除资源和历史留存规则继续有效。
- KDOS 日常、全量及发布前测试统一使用 `scripts/verify.sh`（`pnpm verify:quick|verify:full|verify:release`）；测试范围、隔离 PostgreSQL 前提、skip 原因及发布门禁见 `docs/operations/TESTING.md`。测试必须遵守当前业务合同和字段权限；失败需按真实根因分类，不得为绿灯降低权限、删除断言或改成 skip。
- 正式发布遵循 `docs/runbook.md` 和 `scripts/deploy.sh` 现有门禁。验证通过后正常提交并同步 GitHub `main`，再按门禁备份、迁移、部署和线上验收；不得绕过门禁、force push、覆盖其他任务修改或提交未完成代码。若经授权使用临时功能分支且任务包含生产部署，测试通过后必须合并到 `main` 并完成正式部署与验收，不能只交付分支。分支/发布检查须确认部署目标不会回退生产已有提交。`outputs/`、`outpus/` 和顶层 `test/` 中不需要同步的本地产物应保留在本地，不纳入 Git 推送。

## 额外运杂费AI判责

涉及额外运杂费AI判责、信息完整性、无SOP技能判断、历史责任双指标和结构化模型输出时，读取 [.agents/skills/extra-logistics-expense-judgment/SKILL.md](.agents/skills/extra-logistics-expense-judgment/SKILL.md)。该Skill不授予直接数据库访问、审批写入或经济处罚权限；运行状态、密钥和真实模型验收单列报告。

## 全局部门审批人
审批流程涉及部门、中心负责人、主管、经理、领导等组织审批角色或维护权限审批人时，先读 .agents/skills/department-approval-resolver/SKILL.md。通过公共解析服务读取权限审批人，失效待配置。明确人员节点和既有任务快照独立保留。

# KDOS 验证基线

KDOS 标准验证入口为仓库根目录 `scripts/verify.sh`，包装命令为 `pnpm verify:quick`、`pnpm verify:full` 和 `pnpm verify:release`。验证使用 Node.js 24+ 与仓库锁定的 pnpm 11.20.0；脚本会拒绝不符合版本要求的环境。

## 日常定向验证

按变更面指定测试文件，路径相对于对应模块：

```bash
pnpm verify:quick web src/modules/example/ExamplePage.spec.tsx
pnpm verify:quick api src/modules/example/example.service.spec.ts
pnpm verify:quick contracts src/example.spec.ts
pnpm verify:quick tplus tplus-reader.test.mjs
pnpm verify:quick erp-python data-operations/tplus/test_kejia_bom_reader.py
```

Web/API/Contracts quick 会运行目标文件 lint、目标测试及该模块 typecheck；T+与 Python quick 运行指定离线测试。快速入口不会启动全量套件、数据库、ERP、企业微信或定时任务。

## 全量本地验证

```bash
pnpm verify:full
```

脚本按顺序运行全 workspace lint、typecheck、Contracts 测试、API Jest、Web Vitest、T+ Node 测试、E10/T+/订单同步 Python 单元测试、具备专用隔离实例的 PostgreSQL 集成测试、workspace build 和 `git diff --check`。顺序执行以避免 API/Web 并行测试抢占资源。Vitest 固定最多2个worker；当前机器上默认32个worker会造成CPU竞争和大量偶发超时。

全量 API 单元测试显式移除数据库/外部服务测试开关，因此不会继承开发机的连接环境。`verify.sh` 仅对能核实容器 `network=none`、PostgreSQL 数据目录为 tmpfs、无端口发布且 Unix socket 精确绑定到仓库测试目录的实例启用同步可靠性和基础计划测试。默认容器名是 `kdos-mps-due-rollup-test`，可用 `KDOS_TEST_POSTGRES_CONTAINER` 覆盖；覆盖后仍必须通过同样的隔离校验。测试使用合成数据库/Schema，不读取生产数据库。

当前有四组 MPS 迁移阶段套件明确保留为 skip，脚本不会隐式全选所有带 socket 标记的测试：`master-plan.demand-links.postgres.spec.ts` 仍在未安装 demand-link schema 时调用当前同步 SQL（缺少 `monthly_plan_id`），并含过期的 BLOCKED/SUCCESS 状态断言；`master-plan.demand-quantity.postgres.spec.ts` 在缺少 Migration120 的阶段调用当前周计划同步，导致周计划夹具不存在，且依赖迁移的合成企业微信收件人；`master-plan.review-application.postgres.spec.ts` 的阶段夹具使用已被独立化迁移取代的评审交期列及旧创建请求字段；`master-plan.monthly-base.postgres.spec.ts` 的两个“缺少默认工序”断言仍要求创建周计划并写入异常，而当前专用 PG 执行没有得到该旧阶段预期。它们不是零失败覆盖；恢复条件是将每套件重写为当前迁移链的独立合成数据库，并按现行业务合同更新阶段断言。其余 8 个 reliability 套件由全量脚本真实执行，最近一次定向结果为 147/147 通过。

全量 API 默认结果中的25个 skip 按 suite 核对如下：8个由上述专用 reliability runner 实际启用并通过；4个旧 MPS 阶段套件保持 skip；其余13个因缺少其专用隔离服务或安全连接开关保持 skip：

| 套件 | 当前跳过原因 |
|---|---|
| `supervision.delete.postgres.spec.ts` | 缺少专用 `KDOS_SUPERVISION_DELETE_TEST_SOCKET` 挂载。 |
| `master-plan.shipping-window.postgres.spec.ts`、`master-plan.allocation-division-transfer.postgres.spec.ts`、`master-plan.dashboard-gaps.postgres.spec.ts`、`master-plan.order-progress.postgres.spec.ts`、`supervision.task-creation.postgres.spec.ts` | 依赖通用 `KDOS_POSTGRES_INTEGRATION=true`；全量脚本主动清除此开关，避免测试继承默认 `DATABASE_URL` 或连入生产数据库。 |
| `abnormal-cost.postgres.spec.ts` | 需要 `/tmp/kdos-abnormal-pg` 专用 Unix socket，当前没有对应隔离实例。 |
| `logistics.postgres.spec.ts` | 需要监听本机 15439 的专用物流测试 PostgreSQL，当前未启动/核验。 |
| `plm-progress.postgres.spec.ts` | 缺少独立 `PLM_TEST_SOCKET`。 |
| `rd-allocation-bom.postgres.spec.ts`、`tplus-bom-sync.postgres.spec.ts`、`rd-bom-master-index-sync.postgres.spec.ts` | 缺少共用的隔离 `RD_BOM_INDEX_TEST_SOCKET`。 |
| `equipment-register-edit.postgres.spec.ts` | 缺少专用 `/test/equipment-register-dashboard-fix/pg_socket` 挂载。 |

只有上述8个通过的 PG suites 计入本轮147项通过。25个 API skip 中剩余17个（4个旧 MPS 阶段套件、13个缺失专用隔离服务的套件）恢复前，须建立或核验各自具名、网络隔离的测试服务，或按当前迁移链修复旧 MPS fixture；不得设置泛化连接开关让测试沿用默认数据库配置。

ERP Python 单测默认使用 `/data/automation/code/work/basci/basic_code/.venv/bin/python`，以匹配共享 SQL Server 适配器的 `pytds` 依赖；可通过 `KDOS_PYTHON` 显式指定等价测试解释器。测试仅使用合成输入与 Mock，不读取共享 `.env`，也不连接 ERP。

其他 PostgreSQL 套件不会因“全量”而连到默认 `DATABASE_URL`。例如需通用 `KDOS_POSTGRES_INTEGRATION=true`、异常成本、监督任务删除、设备登记、PLM/RD BOM、物流本地库等独立服务/Socket 的测试，在本机没有对应且经过隔离核验的测试实例时保持 skip。不得为了消除 skip 连接生产库；应先建立有明确网络隔离、专属数据目录和测试数据库的环境，再逐套件启用。ERP/Python 测试只使用合成输入和 Mock，不连 T+ 或 E10。

测试失败要先保留错误和可复现证据，再区分产品缺陷、业务规则过期、权限夹具、测试环境、并发与异步问题。不得删除有价值的测试、降低权限、把失败改为 skip、取消断言，或仅靠全局延长超时掩盖错误。局部超时需要由单测实测耗时证明，并保持全局超时不变。字段夹具应明确列出该测试实际读取的字段权限。

修复过期断言须引用现行业务 Skill/合同或已有生产行为；修复公共组件需补充同类模块回归。最终报告分别记录定向与全量结果、通过/失败/skip 数量及 skip 原因；定向测试通过不能表述为全量通过。

## 发布前验证

```bash
pnpm verify:release
```

发布入口会先执行既有 `release-guard.sh branch`，要求当前分支为 `main`；检查工作区干净；fetch `github/main` 并要求与本地 main SHA 完全一致；然后运行全量验证并执行 `scripts/deploy.sh preflight`，验证生产部署目标不会回退当前生产提交。它只做发布前验证和预检，不提交、推送或部署。部署仍由已批准的项目部署流程执行；不得绕过现有备份、Migration、生产版本祖先和健康/版本核验。

## 覆盖范围与例外

全量入口不包括 Playwright 浏览器 E2E、真实 ERP 连接、正式企业微信通知，也不自动运行未配置隔离服务的 PostgreSQL 集成套件。按变更风险需要浏览器验收时，使用 `pnpm test:e2e` 并确认浏览器指向本地/专用测试环境。增加或迁移任务、外部服务和测试基础设施前，遵守 `kdos-task-orchestration` 与任务台账；本基线不添加 CI、定时任务或自动生产部署。

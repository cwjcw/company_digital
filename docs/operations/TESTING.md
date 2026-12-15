# KDOS 验证基线

KDOS 标准验证入口为仓库根目录 `scripts/verify.sh`，包装命令为 `pnpm verify:quick`、`pnpm verify:full` 和 `pnpm verify:release`。验证使用 Node.js 24+ 与仓库锁定的 pnpm 11.20.0；脚本会拒绝不符合版本要求的环境。

需要保存验证输出时，按 [日志规范](LOGGING.md) 写入本项目 `outputs/logs/YYYY-MM-DD/<task-slug>/`，记录命令、退出码和结果；不得将日志写到 `/data/work/` 根目录。重定向或 `tee` 必须保留原验证命令的失败状态。

## 日常定向验证

按变更面指定测试文件，路径相对于对应模块：

```bash
pnpm verify:quick web src/modules/example/ExamplePage.spec.tsx
pnpm verify:quick api src/modules/example/example.service.spec.ts
pnpm verify:quick contracts src/example.spec.ts
pnpm verify:quick tplus tplus-reader.test.mjs
pnpm verify:quick erp-python data-operations/tplus/test_kejia_bom_reader.py
pnpm verify:quick wecom-python automation/wecom_sync/test_wecom_snapshot.py
```

Web/API/Contracts quick 会运行目标文件 lint、目标测试及该模块 typecheck；T+与 Python quick 运行指定离线测试。快速入口不会启动全量套件、数据库、ERP、企业微信或定时任务。

## 全量本地验证

```bash
pnpm verify:full
```

脚本按顺序运行全 workspace lint、typecheck、Contracts 测试、API Jest、Web Vitest、T+ Node 测试、E10/T+/订单同步 Python 单元测试、25个 PostgreSQL 集成套件、workspace build 和 `git diff --check`。顺序执行以避免 API/Web 并行测试抢占资源。Vitest 固定最多2个worker；当前机器上默认32个worker会造成CPU竞争和大量偶发超时。

全量 API 常规测试显式移除数据库/外部服务测试开关，因此不会继承开发机的连接环境。之后 `verify.sh` 先对默认容器 `kdos-mps-due-rollup-test`（可用 `KDOS_TEST_POSTGRES_CONTAINER` 覆盖）核验 `network=none`、PostgreSQL 数据目录为 tmpfs、无端口发布及精确挂载到仓库 `test/` 目录的 Unix socket；在连接健康检查通过后，幂等创建 MPS 同步可靠性测试共用的合成数据库 `mps_sync_1a_test`（只在该隔离容器内），再实际运行原有8个套件。随后启动一次性 PostgreSQL 18 容器执行其余17套，使用 `network=none`、tmpfs 数据目录、无发布端口和临时专用 socket。月度基础计划夹具使用单独临时 socket，并在容器和测试进程中使用相同的 `/test/monthly_base_generation/pg_socket` 后缀；不会复用已有容器的 socket。物流测试需要 TCP 时，宿主只在 `127.0.0.1:25440` 运行 socket 到 Unix socket 的转发器；不开放局域网或外网访问。临时容器、转发进程和本次创建的临时 socket 目录由脚本退出清理。容器镜像须已在本机可用；不能启动或健康检查失败时全量验证失败，不会将套件静默记为通过。测试使用合成数据库/Schema，不读取生产数据库。

四组曾因迁移夹具或过时断言而跳过的 MPS 套件现已纳入扩展阶段：夹具按正式 Migration 链初始化；测试仍验证各自迁移/历史目的，并依据当前主计划合同核对行为。评审交期套件运行至 Migration 124，验证旧关联退役、独立日期及手工编辑审计。其余13套原先缺专用服务的套件也由同一扩展阶段运行。原有8个 reliability 套件保持原测试文件和专用 PostgreSQL 实例，不重复纳入扩展阶段。全量 API 常规测试仍会显示25个条件跳过；这25个在后续隔离集成阶段各运行一次，不将常规阶段的 skip 计为通过。

原25个条件跳过套件与其专用隔离阶段的关系如下。扩展阶段清单和环境变量定义于 `scripts/run-extended-postgres-integration.sh`；启动前使用 `scripts/prepare-postgres-integration.mjs` 从正式 TypeORM Migration 建立 MPS 合成库，并建立本地物流测试库。两脚本只连接本轮临时 PG18；`DATABASE_URL` 被明确 unset，ERP/企业微信测试收件人均为合成值。

| 套件 | 隔离执行方式 |
|---|---|
| 8个原 reliability 套件 | `kdos-mps-due-rollup-test` 容器；`network=none`、tmpfs、专用挂载 socket。 |
| 4个原 MPS 迁移阶段套件 | 一次性 PG18 容器中的 Migration/合成夹具；覆盖 demand links、demand quantity、review application、monthly base。 |
| 13个原缺隔离服务套件 | 同一一次性 PG18 实例；专用 socket、仓库测试目录 socket，或仅绑定 `127.0.0.1:25440` 的本地物流代理。 |

25个套件在集成阶段按8+17分组各执行一次。扩展 runner 保存临时 Jest JSON 结果并核实17个具名 suite 均为 `passed`；只要套件缺失或整套被 skip，runner 就失败。综合报告须分别保留常规 API 测试的条件 skip 数和 PostgreSQL 集成阶段的实际 suite/case 结果，避免重复统计。扩展环境没有启动成功、suite 未被 Jest 发现或出现失败时，`verify:full` 均以非零状态结束。

2026-12-01 Node.js 24 / pnpm 11.20.0 全量基线：lint 与 typecheck 通过；Contracts 13 文件/55 测试通过；API 175 suites/1541 测试通过，25 个 PG suites 在常规阶段条件跳过并在后续集成阶段执行；Web 79 文件/643 测试通过；ERP Node 3、Python 73 测试通过；PG 集成原有8 suites/147项及扩展17 suites/218项全部通过；workspace build 与 `git diff --check` 通过。集成阶段共25 suites、365项通过；不与 API 常规阶段的372条 skip 用例相加统计。

ERP Python 单测默认使用 `/data/automation/code/work/basci/basic_code/.venv/bin/python`，以匹配共享 SQL Server 适配器的 `pytds` 依赖；可通过 `KDOS_PYTHON` 显式指定等价测试解释器。测试仅使用合成输入与 Mock，不读取共享 `.env`，也不连接 ERP。

其他 PostgreSQL 套件不会因“全量”而连到默认 `DATABASE_URL`。日常定向命令可继续只运行目标代码测试，不强制启动 PG18 集成环境。ERP/Python 测试只使用合成输入和 Mock，不连 T+ 或 E10。

测试失败要先保留错误和可复现证据，再区分产品缺陷、业务规则过期、权限夹具、测试环境、并发与异步问题。不得删除有价值的测试、降低权限、把失败改为 skip、取消断言，或仅靠全局延长超时掩盖错误。局部超时需要由单测实测耗时证明，并保持全局超时不变。字段夹具应明确列出该测试实际读取的字段权限。

修复过期断言须引用现行业务 Skill/合同或已有生产行为；修复公共组件需补充同类模块回归。最终报告分别记录定向与全量结果、通过/失败/skip 数量及 skip 原因；定向测试通过不能表述为全量通过。

## 发布前验证

```bash
pnpm verify:release
```

发布入口会先执行既有 `release-guard.sh branch`，要求当前分支为 `main`；检查工作区干净；fetch `github/main` 并要求与本地 main SHA 完全一致；然后运行全量验证并执行 `scripts/deploy.sh preflight`，验证生产部署目标不会回退当前生产提交。它只做发布前验证和预检，不提交、推送或部署。部署仍由已批准的项目部署流程执行；不得绕过现有备份、Migration、生产版本祖先和健康/版本核验。

## 覆盖范围与例外

全量入口不包括 Playwright 浏览器 E2E、真实 ERP 连接、正式企业微信通知，也不自动运行未配置隔离服务的 PostgreSQL 集成套件。按变更风险需要浏览器验收时，使用 `pnpm test:e2e` 并确认浏览器指向本地/专用测试环境。增加或迁移任务、外部服务和测试基础设施前，遵守 `kdos-task-orchestration` 与任务台账；本基线不添加 CI、定时任务或自动生产部署。

## 2026-12-08 异常费用V5.1隔离覆盖补充

当前扩展runner增加历史责任与异常费用基础/主单/AI持久任务/审批两套真实PG测试，扩展清单19套、合计8+19=27套；保留上述历史25套基线。新增套件常规API阶段移除`ABNORMAL_V51_TEST_PG_SOCKET`后按环境跳过，独立集成阶段必须实际运行并计为passed，不能把skip算通过。新socket置于仓库`test/abnormal-v51/i-<本轮唯一ID>/pg_socket`，仅挂载同一network=none、tmpfs、无发布端口的本轮PG18容器，结束删除本轮socket及容器；不连接生产。扩展runner代理日志和Jest JSON留在`outputs/logs/<上海日期>/postgres-integration/`，不提交Git。

2026-12-08扩展runner真实执行19套/312项全部通过（含完整迁移链）；原8套及全部full/release仍待完整V5.1验证阶段，扩展通过不等于发布验收。


### V5.1销货投影续接（2026-12-08，待完整发布验证）

新增`sales-delivery-sync.postgres.spec.ts`使用同一隔离Unix socket，覆盖源身份、精度/退货、变更幂等、失败与重现、账号隔离、中断重放、健康状态、真实公共API/Excel权限交集、非owner视图RLS/跨tenant外键、历史订单范围及实际编译CLI身份。扩展Runner登记由19套增为20套，并强制发现/实际执行；历史19套312项通过的记录仍保留，不宣称新增后的20套已整体验证。

本阶段独立通过：foundation68项、销货13项（Asia/Shanghai运行）、协议4项、Python5项、资源7项、原staging仓库7项/Application6项/正式投影6项、系统身份6项及主计划同步39项；主单UI4项/销货表3项/选择器2项与相关typecheck。实际编译CLI用隔离PG的新增用例、后续安全裁剪/完整回归以进度文件最新日志为准。Python销货测试已纳入verify:full。


2026-12-08 V5.1阶段增量：扩展20套/341项实际通过（前一模块阶段），新增超时/AI只读授权后foundation77项及API typecheck通过、授权4项通过；随后20套扩展回归执行中。完整全量/发布仍待剩余功能完成，不能将这些定向结果视作生产上线。CLI测试以最后一行JSON为正式结构化协议（保留dotenv库的非业务提示），独立实际Node进程均使用隔离socket/schema，不访问生产。


2026-12-08 V5.1发布候选全量验证通过：lint/typecheck、Contracts15文件61项、API197套1665项、Web90文件711项、ERP Node3项/Python82项、隔离PG原8套147项及扩展20套352项、workspace build、diff检查。常规API28套505项条件skip，均在后续隔离PG的8+20套实际执行，共28套499项，不把skip加为通过。实际编译V5.1六项白名单迁移首次6项/重复0项通过；含旧只读保护及调度失败回调事务/并发去重。独立Chrome12场景通过，全部合成HTTP，不向生产写测试单或发测试业务通知。发布preflight、生产迁移与上线结果另按运行证据登记，不由本段推断。验证入口仍为verify.sh，新增n8n离线4项已纳入full。


2026-12-09 E10入库扩展：新增`e10-inbound.postgres.spec.ts`使用原ABNORMAL_V51_TEST_PG_SOCKET隔离实例、唯一schema，真实执行staging/event/正式投影、精度/租户复合外键、重放/撤销/失效/恢复及三账套隔离。扩展runner登记由20增为21套，强制发现且实际通过；额外Python测试由原order-sync的test*.py自动纳入full，不读取ERP/.env。最新执行结果以任务日志为准，登记测试不表示已通过或已上线。

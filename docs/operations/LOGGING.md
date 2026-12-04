# KDOS 日志存放与留存规范

## 开发、测试与人工操作日志

唯一正式开发工作区为 `/data/automation/code/work/PMC/knweb`。Codex 和人工命令需要持久保存 stdout/stderr 时，统一使用该工作区下的：

```text
outputs/logs/YYYY-MM-DD/<task-slug>/<YYYYMMDDTHHMMSS+0800>-<step>-<attempt>.log
```

日期和时间使用 `Asia/Shanghai`。任务名和步骤名使用含义明确的英文短名，重试使用 `01`、`02` 等编号。每次执行创建新文件，不覆盖原日志；在当前任务进度文件记录日志目录、命令、退出码和测试结论。禁止写入 `/data/work/`、`/data/automation/`、仓库根目录或随意选择的其他目录。一次性不需要保留的输出可以直接显示在终端。

在仓库根目录执行，例如：

```bash
task_log_dir="$PWD/outputs/logs/$(TZ=Asia/Shanghai date +%F)/form-validation"
mkdir -p "$task_log_dir"
chmod 700 "$task_log_dir"
run_stamp="$(TZ=Asia/Shanghai date +%Y%m%dT%H%M%S%z)"
log_file="$task_log_dir/$run_stamp-verify-full-01.log"
# noclobber 防止同名文件被覆盖；if 分支兼容调用方的 set -e。
if (set -C; pnpm verify:full > "$log_file" 2>&1); then
  verify_status=0
else
  verify_status=$?
fi
printf 'exit_code=%s log=%s\n' "$verify_status" "$log_file"
```

上例记录日志和退出码；用于自动化门禁时，最后须以 `exit "$verify_status"` 传播结果。需要实时输出时可用 `tee`，同时使用 `set -o pipefail` 或读取 `PIPESTATUS` 保留验证命令的退出码，不能将 `tee` 成功当成测试通过。

截图、Excel、测试 JSON 报告等相关证据可放同一任务目录；数据库备份、上传业务文件、正式审计和同步游标仍使用各自已有专用存储。

## 运行服务日志

- Docker Compose 服务继续由 Docker 日志设施收集，使用 `docker compose logs` 查看。
- systemd Service/Timer 继续使用 journal，按具体 unit 用 `journalctl` 查看。
- 已有文件日志和 n8n 执行记录继续按对应任务台账、运行配置和既定留存维护，不在本次规则中统一迁移或修改轮转。
- 从运行设施导出用于人工排障的副本，也放入本项目上述任务目录。

新增长期文件日志时，必须先在任务台账登记固定绝对路径、运行身份、轮转/空间限制、保留周期和负责人，再通过既有上线流程实施；不得默认回退到当前工作目录。禁止因整理文件而重启、停用或合并现有任务。

## 留存与清理

- 普通开发成功日志：任务结束后保留30天，再作为人工清理候选。
- 失败、故障及迁移探查日志：问题解决后保留90天；未解决问题及其依赖证据继续保留。
- 最终发布验收日志及摘要：保留至少180天；备份、业务审计和合规留存执行各自更长规则。
- 这些周期是清理候选标准，不代表已配置自动删除。清理前检查未完成任务、进度文件引用和运行依赖，列明具体范围，在用户已授权范围内执行。不得使用宽泛通配符清理 `/data/work/` 或其他共享目录。
- 归档应保留原文件名、原路径、大小、时间和 SHA-256 清单，并记录恢复方式。未知来源或仍在写入的文件先调查，不直接移动。

## 安全与 Git

任务目录使用仅当前运行身份可访问的权限。日志只记录必要诊断，不输出密码、Token、完整环境变量、凭据文件或真实ERP/财务明细；分享前脱敏。`outputs/`、`logs/` 和 `*.log` 已由 `.gitignore` 忽略；原始日志、清单及本机验收报告不进入 Git，仅同步规范和不含敏感数据的摘要。

## 2026-12-04 历史归档

`/data/work/` 根目录的58个 `kdos-*.log`（合计1,814,623字节）是2026-12-01的测试、重试和迁移探查输出。它们有历史排障价值，不是 KDOS 正常运行的输入。仓库和本地进度文档未检索到这些具体路径的引用；当前用户可读进程未发现打开句柄，其他身份进程未能完整核查。

本批文件完整归档至 `outputs/logs/legacy-data-work/2026-12-01/`，这是保留原始来源日期的历史例外；新日志使用前述标准目录。清单为该目录的 `MANIFEST.json`，本地核查报告为 `outputs/KDOS_LOG_AUDIT_20261204.md`。本次不安装清理任务，不修改生产日志、调度或应用。

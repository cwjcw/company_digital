# 企业微信通讯录同步

定时运维命令通过 `main.py` 启动，使用 `basic_code` 自己的虚拟环境和 `.env`：

```bash
/data/automation/code/work/basci/basic_code/.venv/bin/python automation/wecom_sync/main.py provision
/data/automation/code/work/basci/basic_code/.venv/bin/python automation/wecom_sync/main.py dry-run --source /data/work/DataBase/Contacts_wechat.xlsx
/data/automation/code/work/basci/basic_code/.venv/bin/python automation/wecom_sync/main.py sync
```

- `provision`：生成只具备通讯录同步权限的 API Key，写入被 Git 忽略的 `data/contact-sync/api-key`。
- `backup`：只备份同步涉及的本地人员、通讯录和组织数据。
- `dry-run`：生成差异摘要但不修改数据。
- `sync`：先备份，再发起共享的正式同步运行并等待结果。备份保留 3 天。手工“立即同步”调用同一运行服务。

API 容器使用只读挂载的 `basic_code` 采集，先对比两组部门和人员接口，再提交部门拓扑、归属及人数。`KDOS_WECOM_EXCLUDED_DEPARTMENT_ROOT_IDS` 是集成配置中的逗号分隔企业微信部门 ID 根列表，默认值为 `65`；过滤按 ID 递归应用于全部后代，不依赖名称，不把排除分支人员计入正式冲突检测。原始采集数和同步范围数分别留在审计指标。非排除范围内未返回的部门或人员保留历史记录，仅明确收到停用状态才停用用户并撤销刷新令牌。工号异常使运行显示“同步完成，有异常待核实”，保存涉及人员明细并通过现有消息中心预警规则告知运维。详见 [组织架构表](../../docskill/系统管理/组织架构/组织架构表.md)。

身份维护只接受本仓库固定清单中已确认的 10005 与 10022 两项，通过系统管理接口先查看计划，再提交确认语句执行。操作会校验 UUID、企业微信身份、工号、姓名、启用状态和唯一占用；任何前置条件变化时整笔回滚。10005旧用户保留为禁用的历史行，清除有效绑定与工号、撤销其 API Key 和会话；不删除或改写业务/审批/审计引用，不迁移权限。10022保留 KDOS UUID，更换企业微信身份并撤销既有会话/API Key。变更存档于 `wecom_identity_change_history` 和系统审计。此维护入口只在明确授权的运行窗口调用；当前代码提交不表示生产已迁移或已执行。

企业微信根部门“厦门凯南展示制品有限公司”或“凯南展示制品有限公司”在规范化快照和 KDOS 服务端统一显示为“凯南”，稳定部门 ID 保持不变。

当前主机使用用户级 systemd timer（`Jerry` 已启用 linger，因此无需登录也会随系统启动）：

```bash
systemctl --user status kdos-wecom-contact-sync.timer
systemctl --user list-timers kdos-wecom-contact-sync.timer --all
journalctl --user -u kdos-wecom-contact-sync.service
```

定时器会在开机后触发一次，并在 Asia/Shanghai 时区每天 03:00 执行。仓库同时保留 `systemd/` 下的系统级 unit 模板，具备 sudo 权限时可改为系统级安装。

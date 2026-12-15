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

API 容器使用只读挂载的 `basic_code` 采集，先对比两组部门和人员接口，再提交部门拓扑、归属及人数。正式快照包含可见的“其他”及其子部门，新增账号沿用原范围。未返回的部门或人员保留历史记录，仅明确收到停用状态才停用用户并撤销刷新令牌。运行失败及待核查差异写入运行记录，使用现有消息中心预警规则。详见 [组织架构表](../../docskill/系统管理/组织架构/组织架构表.md)。

企业微信根部门“厦门凯南展示制品有限公司”或“凯南展示制品有限公司”在规范化快照和 KDOS 服务端统一显示为“凯南”，稳定部门 ID 保持不变。

当前主机使用用户级 systemd timer（`Jerry` 已启用 linger，因此无需登录也会随系统启动）：

```bash
systemctl --user status kdos-wecom-contact-sync.timer
systemctl --user list-timers kdos-wecom-contact-sync.timer --all
journalctl --user -u kdos-wecom-contact-sync.service
```

定时器会在开机后触发一次，并在 Asia/Shanghai 时区每天 03:00 执行。仓库同时保留 `systemd/` 下的系统级 unit 模板，具备 sudo 权限时可改为系统级安装。

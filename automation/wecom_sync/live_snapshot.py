"""Read-only WeCom adapter used by both the scheduled and on-demand KDOS run."""
import hashlib
import json
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory

import requests

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
try:
    from basic_code import WeChatPusher, export_contacts
except ModuleNotFoundError as error:
    if error.name != "basic_code":
        raise
    sys.path.insert(0, os.getenv("RD_BASIC_CODE_ROOT", "/opt/kdos/basic_code"))
    from wechat import WeChatPusher, export_contacts

if __package__ in {None, ""}:
    from wecom_snapshot import parse_snapshot
else:
    from .wecom_snapshot import parse_snapshot


class SnapshotError(RuntimeError):
    pass


class DirectoryReader(WeChatPusher):
    def __init__(self):
        # The API container receives basic_code's .env values through Compose
        # env_file. Do not reopen that mode-600 file as the unprivileged node user.
        # Host scheduled jobs leave this unset and retain basic_code's normal loader.
        super().__init__(env_path=os.getenv("KDOS_WECOM_ENV_PATH") or None)
        self.debug = False
        self.topology = None
        self.members = {}

    def endpoint(self, path, contact=False, **params):
        try:
            token = self._get_contact_access_token() if contact else self._get_access_token()
        except Exception:
            raise SnapshotError(f"企业微信 {path} 请求失败") from None
        for attempt in range(3):
            try:
                response = requests.get(f"https://qyapi.weixin.qq.com/cgi-bin/{path}",
                                        params={"access_token": token, **params}, timeout=self.timeout)
                response.raise_for_status()
                data = response.json()
                break
            except (requests.RequestException, ValueError):
                if attempt == 2:
                    raise SnapshotError(f"企业微信 {path} 请求失败") from None
                time.sleep(attempt + 1)
        if data.get("errcode") != 0:
            code = data.get("errcode")
            raise SnapshotError(f"企业微信 {path} 返回错误码 {code if type(code) is int else '未知'}")
        return data

    def get_departments(self):
        if self.topology is None:
            raw = self.endpoint("department/list").get("department", [])
            independent = self.endpoint("department/simplelist", contact=True).get("department_id", [])
            self.topology = validated_topology(raw, independent)
        return {department_id: " / ".join(row["path"]) for department_id, row in self.topology.items()}

    def get_contacts(self, include_detail=True, **kwargs):
        try:
            contacts = super().get_contacts(include_detail=False, **kwargs)
        except Exception as error:
            code = re.search(r"""['"]errcode['"]:\s*(\d+)""", str(error))
            suffix = f"（错误码 {code.group(1)}）" if code else ""
            raise SnapshotError(f"企业微信成员分页或详情读取失败{suffix}") from None
        self.members = member_pairs(contacts)
        independent = member_pairs(self.endpoint("user/simplelist", department_id=1, fetch_child=1).get("userlist", []))
        if not self.members or self.members != independent:
            raise SnapshotError("企业微信两组成员接口的可见人员或部门归属不一致")
        if not include_detail:
            return contacts
        # The shared list reader owns list_id paging. Fetch detail with bounded parallelism
        # and retry individual transient HTTP failures without repeating the full directory.
        def with_details(contact):
            detail = self.endpoint("user/get", userid=contact["userid"])
            return {**{key: value for key, value in detail.items() if key not in {"errcode", "errmsg"}}, **contact}

        executor = ThreadPoolExecutor(max_workers=6)
        try:
            return list(executor.map(with_details, contacts))
        finally:
            executor.shutdown(cancel_futures=True)


def member_pairs(contacts):
    memberships = {}
    for user in contacts:
        memberships.setdefault(str(user["userid"]), set()).update(str(dept) for dept in user.get("department", []))
    return memberships


def validated_topology(raw, independent):
    def by_id(rows):
        values = {str(row["id"]): row for row in rows}
        if len(values) != len(rows):
            raise SnapshotError("企业微信返回重复部门 ID")
        return values

    rows = by_id(raw)
    parents = {i: str(row["parentid"]) for i, row in rows.items()}
    if not rows or parents.get("1") != "0" or parents != {i: str(row["parentid"]) for i, row in by_id(independent).items()}:
        raise SnapshotError("企业微信两组部门接口的可见拓扑不一致或缺少集团根节点")
    from_paths = {}
    ordered = sorted(rows.items(), key=lambda entry: (-int(entry[1].get("order") or 0), int(entry[0])))
    for rank, (external_id, row) in enumerate(ordered):
        cursor, visited, path = external_id, set(), []
        while cursor != "0":
            if cursor in visited or cursor not in rows:
                raise SnapshotError(f"部门 {external_id} 的上级缺失或存在循环")
            visited.add(cursor)
            path.append(rows[cursor]["name"])
            cursor = parents[cursor]
        if "1" not in visited:
            raise SnapshotError(f"部门 {external_id} 无法追溯至集团根节点")
        from_paths[external_id] = {
            "externalId": external_id, "name": row["name"], "parentExternalId": parents[external_id] if external_id != "1" else None,
            "path": path[::-1], "sortOrder": rank, "leaderExternalIds": row.get("department_leader", []),
        }
    sibling_keys = {(row["parentExternalId"], row["name"]) for row in from_paths.values()}
    if len(sibling_keys) != len(from_paths):
        raise SnapshotError("企业微信返回同一上级下的重名部门")
    return from_paths


def read_live_snapshot():
    pusher = DirectoryReader()
    pusher.get_departments()
    with TemporaryDirectory(prefix="kdos-wecom-") as directory:
        workbook = export_contacts(Path(directory) / "contacts.xlsx", pusher=pusher)
        payload = parse_snapshot(workbook, topology=pusher.topology)
    expected = {person: ids for person, ids in pusher.members.items() if ids}
    received = {person["wechatUserId"]: set(person["departmentExternalIds"]) for person in payload["contacts"]}
    if expected != received:
        raise SnapshotError("人员归属导出与通讯录接口不一致")
    payload["capturedAt"] = datetime.now().astimezone().isoformat()
    payload["sourceHash"] = hashlib.sha256(json.dumps([payload["departments"], payload["contacts"]], ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    payload["verifiedCoverage"] = True
    return payload


if __name__ == "__main__":
    try:
        print(json.dumps(read_live_snapshot(), ensure_ascii=False))
    except SnapshotError as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
    except Exception:
        print("企业微信快照读取或解析失败", file=sys.stderr)
        sys.exit(1)

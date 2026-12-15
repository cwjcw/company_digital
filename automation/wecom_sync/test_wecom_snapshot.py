import unittest
from unittest.mock import Mock, patch

from automation.wecom_sync.wecom_snapshot import _normalize_organization_path


class OrganizationDisplayNormalizationTests(unittest.TestCase):
    def test_company_root_is_shortened_without_changing_children(self) -> None:
        self.assertEqual(
            _normalize_organization_path(["厦门凯南展示制品有限公司", "事业四部", "生产部"]),
            ["凯南", "事业四部", "生产部"],
        )

    def test_alternate_company_name_is_also_shortened(self) -> None:
        self.assertEqual(_normalize_organization_path(["凯南展示制品有限公司"]), ["凯南"])


class VerifiedDepartmentTopologyTests(unittest.TestCase):
    def test_reader_uses_injected_environment_when_container_path_is_configured(self):
        import os
        from automation.wecom_sync.live_snapshot import DirectoryReader
        from wechat import WeChatPusher

        with patch.dict(os.environ, {"KDOS_WECOM_ENV_PATH": "/dev/null"}):
            with patch.object(WeChatPusher, "__init__", autospec=True) as initialize:
                DirectoryReader()

        initialize.assert_called_once()
        self.assertEqual(initialize.call_args.kwargs["env_path"], "/dev/null")

    def test_host_reader_keeps_the_shared_package_default_loader(self):
        import os
        from automation.wecom_sync.live_snapshot import DirectoryReader
        from wechat import WeChatPusher

        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("KDOS_WECOM_ENV_PATH", None)
            with patch.object(WeChatPusher, "__init__", autospec=True) as initialize:
                DirectoryReader()

        initialize.assert_called_once()
        self.assertIsNone(initialize.call_args.kwargs["env_path"])

    def test_root_is_identity_based_and_parent_edges_are_unchanged(self):
        from automation.wecom_sync.live_snapshot import validated_topology

        raw = [
            {"id": 1, "name": "合成公司", "parentid": 0},
            {"id": 316, "name": "IT / Operations", "parentid": 1},
            {"id": 317, "name": "IT / Operations", "parentid": 316},
        ]
        result = validated_topology(raw, list(reversed(raw)))
        self.assertIsNone(result["1"]["parentExternalId"])
        self.assertEqual(result["317"]["parentExternalId"], "316")
        self.assertEqual(result["317"]["path"], ["合成公司", "IT / Operations", "IT / Operations"])

    def test_detail_read_retries_transient_network_failure(self):
        from automation.wecom_sync.live_snapshot import DirectoryReader
        from requests import ConnectionError

        reader = DirectoryReader.__new__(DirectoryReader)
        reader.timeout = 1
        response = Mock()
        response.json.return_value = {"errcode": 0, "name": "测试成员"}
        with patch.object(reader, "_get_access_token", return_value="synthetic") as token, \
             patch("automation.wecom_sync.live_snapshot.requests.get", side_effect=[ConnectionError(), response]) as request, \
             patch("automation.wecom_sync.live_snapshot.time.sleep"):
            self.assertEqual(reader.endpoint("user/get", userid="fixture")["name"], "测试成员")
            self.assertEqual(request.call_count, 2)
            token.assert_called_once()

    def test_scope_reduction_missing_parent_and_cycles_fail(self):
        from automation.wecom_sync.live_snapshot import SnapshotError, validated_topology

        root = {"id": 1, "name": "合成公司", "parentid": 0}
        cycle = [{"id": 2, "name": "左", "parentid": 3}, {"id": 3, "name": "右", "parentid": 2}]
        missing = [{"id": 2, "name": "左", "parentid": 777}]
        for departments, secondary in [
            ([root, *cycle], [root, *cycle]),
            ([root, *missing], [root, *missing]),
            ([root, *missing], [root]),
            ([root, root], [root]),
        ]:
            with self.subTest(departments=departments, secondary=secondary):
                with self.assertRaises(SnapshotError):
                    validated_topology(departments, secondary)


if __name__ == "__main__":
    unittest.main()

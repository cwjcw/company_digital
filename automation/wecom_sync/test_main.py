import tempfile
import unittest
from pathlib import Path
from unittest.mock import DEFAULT, patch

from automation.wecom_sync import main


class VerifiedLiveDryRunTests(unittest.TestCase):
    def test_live_dry_run_uses_the_same_verified_snapshot_as_production(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            data = root / "data"
            backup = root / "backups"
            backup.mkdir()
            lock = root / "sync.lock"
            payload = {
                "verifiedCoverage": True,
                "departments": [{"externalId": "1"}, {"externalId": "65"}],
                "contacts": [{"wechatUserId": "source-user", "departmentExternalIds": ["1"]}],
            }

            class FakeApi:
                def __init__(self, *_args):
                    self.received = None

                def sync(self, incoming, dry_run=False):
                    self.received = (incoming, dry_run)
                    return {"dryRun": dry_run, "incomingContacts": len(incoming["contacts"])}

            client = FakeApi()
            with patch.multiple(
                main,
                DATA_DIR=data,
                BACKUP_DIR=backup,
                LOCK_FILE=lock,
                ContactSyncApi=DEFAULT,
                backup_local_state=DEFAULT,
                read_live_snapshot=DEFAULT,
            ) as mocks:
                mocks["ContactSyncApi"].return_value = client
                mocks["backup_local_state"].return_value = (backup, [])
                mocks["read_live_snapshot"].return_value = payload
                result = main.run_sync(dry_run=True, source=None)

            self.assertEqual(client.received, (payload, True))
            self.assertTrue(result["result"]["dryRun"])
            self.assertEqual(result["source"], "wecom-verified-live-snapshot")
            self.assertTrue((backup / "normalized-payload.json").exists())


if __name__ == "__main__":
    unittest.main()

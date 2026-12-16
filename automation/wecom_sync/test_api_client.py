import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from automation.wecom_sync.api_client import ContactSyncApi


class ContactSyncApiLiveRunTests(unittest.TestCase):
    def create_client(self):
        credential = tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", delete=False)
        credential.write("test-key")
        credential.close()
        self.addCleanup(Path(credential.name).unlink, missing_ok=True)
        return ContactSyncApi("http://example.invalid", Path(credential.name))

    def test_live_run_returns_succeeded_with_warnings_as_terminal_result(self):
        client = self.create_client()
        result = {
            "status": "SUCCEEDED_WITH_WARNINGS",
            "metrics": {"employeeNumberConflicts": 0, "organizationRetained": 1},
        }
        with patch.object(client, "_request", side_effect=[{"id": "run-1"}, result]):
            self.assertEqual(client.live_run(), result)

    def test_live_run_still_raises_for_failed_run(self):
        client = self.create_client()
        with patch.object(client, "_request", side_effect=[
            {"id": "run-2"},
            {"status": "FAILED", "errorMessage": "synthetic failure"},
        ]):
            with self.assertRaisesRegex(RuntimeError, "run-2.*synthetic failure"):
                client.live_run()


if __name__ == "__main__":
    unittest.main()

import importlib.util
import logging
import os
import tempfile
import unittest
from pathlib import Path


APP_PATH = Path(__file__).resolve().parents[1] / "desktop" / "app.py"


class DesktopWorkspaceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.temp_dir = tempfile.TemporaryDirectory()
        os.environ["LOCALAPPDATA"] = cls.temp_dir.name
        spec = importlib.util.spec_from_file_location("hengce_desktop_app", APP_PATH)
        assert spec and spec.loader
        cls.app = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.app)
        cls.app.init_db()

    @classmethod
    def tearDownClass(cls) -> None:
        logging.shutdown()
        cls.temp_dir.cleanup()

    def test_workspace_actions_are_persisted(self) -> None:
        workspace = self.app.workspace_payload()
        self.assertEqual(len(workspace["watchlist"]), 3)

        result = self.app.exclude_watchlist_item("300308")
        self.assertTrue(result["excluded"])
        self.assertFalse(
            any(item["code"] == "300308" for item in self.app.workspace_payload()["watchlist"])
        )

        review = self.app.save_review(
            {
                "date": "2026-08-27",
                "name": "测试股票",
                "state": "S2",
                "result": 3.2,
                "drawdown": -1.1,
                "hold": 2,
                "reason": "—",
                "note": "按计划执行",
            }
        )
        self.assertGreater(review["id"], 0)
        saved_review = self.app.workspace_payload()["reviews"][0]
        self.assertEqual(saved_review["note"], "按计划执行")

        backtest = self.app.save_backtest(
            {
                "params": {"stopLoss": 6, "holdDays": 5},
                "metrics": {"annualized": 18.5, "drawdown": 9.2, "winRate": 58.1},
            }
        )
        self.assertTrue(backtest["saved"])
        self.assertEqual(self.app.workspace_payload()["backtest"]["params"]["stopLoss"], 6)

        report = self.app.generate_today_report()
        self.assertIn("T+1 观察池", report["markdown"])
        self.assertIn("测试股票", report["markdown"])


if __name__ == "__main__":
    unittest.main()

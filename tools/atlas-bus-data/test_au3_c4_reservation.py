from __future__ import annotations

import copy
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from au3_c4_replacement import BRANCH, REPOSITORY
from test_au3_c4_replacement import (
    AUTH, REPO_ID, integration_jobs, original_artifact, original_jobs, original_run,
    previous_c4_jobs, previous_c4_run,
)

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "tools/atlas-bus-data/create_au3_c4_reservation.py"


class ReservationCommandTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="au3-c4-reservation-")
        self.root = Path(self.temp.name)
        self.output = self.root / "reservation.json"
        self.event_path = self.root / "event.json"
        self.sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
        self.parent = subprocess.check_output(["git", "rev-parse", "HEAD^"], cwd=ROOT, text=True).strip()
        self.message = "[AU-3-C4-RESERVATION-INTEGRATION] bounded rehearsal"
        self.write_event(self.message)
        self.env = {
            "PATH": os.environ.get("PATH", ""),
            "SYSTEMROOT": os.environ.get("SYSTEMROOT", ""),
            "GITHUB_EVENT_PATH": str(self.event_path),
            "GITHUB_RUN_ID": "46679999999",
            "GITHUB_RUN_ATTEMPT": "1",
            "GITHUB_SHA": self.sha,
            "GITHUB_REF_NAME": BRANCH,
            "GITHUB_REPOSITORY": REPOSITORY,
            "EXPECTED_REPOSITORY_ID": str(REPO_ID),
        }

    def tearDown(self):
        self.temp.cleanup()

    def write_event(self, message: str, *, before: str | None = None):
        self.event_path.write_text(json.dumps({
            "before": self.parent if before is None else before,
            "repository": {"full_name": REPOSITORY},
            "head_commit": {"id": self.sha, "message": message},
        }), encoding="utf-8")

    def run_script(self, mode: str, env: dict[str, str] | None = None):
        return subprocess.run(
            [sys.executable, str(SCRIPT), "--mode", mode, "--output", str(self.output),
             "--evidence-root", str(self.root), "--manifest", str(self.root / "manifest.json")],
            cwd=ROOT, env=env or self.env, text=True, capture_output=True, check=False,
        )

    def test_actual_workflow_environment_creates_non_consuming_rehearsal(self):
        result = self.run_script("rehearsal")
        self.assertEqual(result.returncode, 0, result.stderr)
        payload = json.loads(self.output.read_text(encoding="utf-8"))
        self.assertEqual(payload["runId"], self.env["GITHUB_RUN_ID"])
        self.assertEqual(payload["commitSha"], self.sha)
        self.assertFalse(payload["nationalReplayAuthorized"])
        self.assertFalse(payload["consumesAuthorization"])

    def test_actual_workflow_environment_rejects_missing_push_parent(self):
        self.write_event(self.message, before="")
        result = self.run_script("rehearsal")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("before commit SHA", result.stderr)
        self.assertFalse(self.output.exists())

    def test_actual_national_creation_command_validates_then_records_one_use(self):
        manifest = copy.deepcopy(AUTH)
        manifest["expectedParentSha"] = self.parent
        manifest["integrationCommitSha"] = self.parent
        manifest["integrationRunId"] = "77777"
        manifest_path = self.root / "manifest.json"
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        self.write_event("[AU-3-C4-FRIDAY-REPLAY-APPROVED] [AU-3-C4-CONTROLLED-REPLAY]",
                         before=self.parent)
        self.env["GITHUB_EVENT_PATH"] = str(self.event_path)
        current_parent_run = {"id": 77777, "head_sha": self.parent, "head_branch": BRANCH,
                              "status": "completed", "conclusion": "success", "run_attempt": 1,
                              "repository": {"full_name": REPOSITORY, "id": REPO_ID}}
        evidence = {
            "c4-integration-run.json": current_parent_run,
            "c4-integration-jobs.json": {"jobs": integration_jobs()},
            "c4-original-run.json": original_run(),
            "c4-original-jobs.json": {"jobs": original_jobs()},
            "c4-original-reservation.json": original_artifact(),
            "c4-previous-c4-run.json": previous_c4_run(),
            "c4-previous-c4-jobs.json": {"jobs": previous_c4_jobs()},
            "c4-previous-c4-artifacts.json": {"artifacts": [{"name": "atlas-au3-c3-b0-rehearsal"}]},
        }
        for name, value in evidence.items():
            (self.root / name).write_text(json.dumps(value), encoding="utf-8")
        result = self.run_script("national")
        self.assertEqual(result.returncode, 0, result.stderr)
        payload = json.loads(self.output.read_text(encoding="utf-8"))
        self.assertEqual(payload["state"], "CONSUMED_SINGLE_USE")
        self.assertTrue(payload["nationalReplayAuthorized"])
        self.assertEqual(payload["replacementCommitSha"], self.sha)


if __name__ == "__main__":
    unittest.main()

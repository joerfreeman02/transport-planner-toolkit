from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path
from unittest.mock import patch

from source_snapshot import REGIONS, _entry, build_manifest, write_manifest

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/atlas-bus-beta-candidate.yml"
SNAPSHOT_CLI = ROOT / "tools/atlas-bus-data/source_snapshot.py"


def inline_python(step_name: str) -> str:
    workflow = WORKFLOW.read_text(encoding="utf-8")
    marker = f"      - name: {step_name}\n"
    start = workflow.index(marker)
    end = workflow.find("\n      - name: ", start + len(marker))
    block = workflow[start:] if end < 0 else workflow[start:end]
    match = re.search(r"(?m)^ {10}python - <<'PY'\r?\n(?P<script>.*?)^ {10}PY\s*$", block, re.DOTALL)
    if not match:
        raise AssertionError(f"Expected inline Python heredoc in workflow step {step_name!r}.")
    return textwrap.dedent(match.group("script"))


class CandidateWorkflowRuntimeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="atlas-candidate-inline-runtime-")
        self.root = Path(self.temp.name)
        self.pythonpath = str(ROOT / "tools/atlas-bus-data")
        self.env = {**os.environ, "PYTHONPATH": self.pythonpath}

    def tearDown(self):
        self.temp.cleanup()

    def run_python(self, script: str, *, cwd: Path, env: dict[str, str]):
        return subprocess.run([sys.executable, "-"], input=script, text=True, cwd=cwd,
                              env={**self.env, **env}, capture_output=True, check=False)

    def test_candidate_job_declares_absolute_repository_module_path(self):
        workflow = WORKFLOW.read_text(encoding="utf-8")
        self.assertIn("PYTHONPATH: ${{ github.workspace }}/tools/atlas-bus-data", workflow)

    def test_primary_snapshot_cli_and_actual_inline_validator_run_with_candidate_environment(self):
        source = self.root / "source-build"
        (source / "sources/bods").mkdir(parents=True)
        (source / "sources/naptan.xml").write_text("<NaPTAN fixture />", encoding="utf-8")
        (source / "sources/nptg.xml").write_text("<NPTG fixture />", encoding="utf-8")
        for region in REGIONS:
            (source / "sources/bods" / f"{region}.zip").write_bytes(f"bounded-{region}".encode())
        with patch.dict(os.environ, {
            "GITHUB_WORKFLOW": "ATLAS candidate workflow fixture",
            "GITHUB_RUN_ID": "45980750752",
            "GITHUB_SHA": "a" * 40,
            "GITHUB_REPOSITORY": "joerfreeman02/transport-planner-toolkit",
            "GITHUB_REF": "refs/heads/codex/atlas-auto-updater-au3-c3-20261130",
            "GITHUB_REF_NAME": "codex/atlas-auto-updater-au3-c3-20261130",
            "GITHUB_EVENT_NAME": "workflow_dispatch",
        }, clear=False):
            entries = [
                _entry(source, "sources/naptan.xml", identity="naptan-fixture", fmt="xml", region=None,
                       acquired_at="2026-12-04T00:00:00Z", remote_metadata={}, acquisition="fixture"),
                _entry(source, "sources/nptg.xml", identity="nptg-fixture", fmt="xml", region=None,
                       acquired_at="2026-12-04T00:00:00Z", remote_metadata={}, acquisition="fixture"),
            ]
            entries.extend(_entry(source, f"sources/bods/{region}.zip", identity=f"bods-{region}", fmt="gtfs-zip",
                                  region=region, acquired_at="2026-12-04T00:00:00Z", remote_metadata={}, acquisition="fixture")
                           for region in REGIONS)
            write_manifest(source, build_manifest(source, source_entries=entries))

        verified = subprocess.run(
            [sys.executable, str(SNAPSHOT_CLI), "--verify", str(source), "--expected-source-count", "11"],
            cwd=ROOT, env=self.env, text=True, capture_output=True, check=False,
        )
        self.assertEqual(verified.returncode, 0, verified.stderr)
        restored = self.root / "source-snapshot"
        marked = subprocess.run(
            [sys.executable, str(SNAPSHOT_CLI), "--mark-frozen-reuse", str(source), "--source-run-id",
             "45980750752", "--output", str(restored)],
            cwd=ROOT, env=self.env, text=True, capture_output=True, check=False,
        )
        self.assertEqual(marked.returncode, 0, marked.stderr)

        primary_env = {
            "PRIMARY_RUN": "45980750752", "PRIMARY_RUN_INPUT": "45980750752",
            "GITHUB_REPOSITORY": "joerfreeman02/transport-planner-toolkit", "GITHUB_SHA": "a" * 40,
        }
        result = self.run_python(
            inline_python("Verify explicit primary snapshot or acquire fresh eleven-source snapshot"),
            cwd=self.root, env=primary_env,
        )
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_actual_source_provenance_inline_generator_imports_and_normalizes_helper(self):
        (self.root / "source-snapshot").mkdir()
        runner_temp = self.root / "runner-temp" / "tnds-quarantined-snapshot"
        runner_temp.mkdir(parents=True)
        candidate_status = self.root / "candidate-site/atlas/data/status"
        candidate_status.mkdir(parents=True)
        (self.root / "source-snapshot/manifest.json").write_text(json.dumps({
            "snapshotId": "primary-fixture",
            "producer": {"runId": "45980750752", "workflow": "ATLAS reference source", "repositoryCommitSha": "b" * 40, "ref": "refs/heads/source"},
        }), encoding="utf-8")
        (runner_temp / "manifest.json").write_text(json.dumps({
            "snapshotId": "tnds-fixture",
            "producer": {"runId": "45980750752", "workflow": "ATLAS TNDS source", "repository": "joerfreeman02/transport-planner-toolkit", "repositoryCommitSha": "c" * 40, "ref": "refs/heads/source"},
        }), encoding="utf-8")
        env = {
            "PRIMARY_RUN": "45980750752", "PRIMARY_ID": "15189771956", "PRIMARY_DIGEST": "sha256:" + "0c" * 32,
            "TNDS_RUN": "45980750752", "TNDS_ID": "15191935225", "TNDS_DIGEST": "sha256:" + "20" * 32,
            "GITHUB_REPOSITORY": "joerfreeman02/transport-planner-toolkit", "GITHUB_WORKFLOW": "ATLAS candidate fixture",
            "RUNNER_TEMP": str(self.root / "runner-temp"),
        }
        result = self.run_python(
            inline_python("Bind raw artifact identities to the built candidate"), cwd=self.root, env=env,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        provenance = json.loads((candidate_status / "review-source-provenance.json").read_text(encoding="utf-8"))
        self.assertEqual(provenance["primary"]["artifactDigest"], "sha256:" + "0c" * 32)
        self.assertEqual(provenance["tnds"]["artifactDigest"], "sha256:" + "20" * 32)
        self.assertEqual(provenance["primary"]["artifactName"], "atlas-reference-source-snapshot-45980750752")
        self.assertEqual(provenance["tnds"]["artifactName"], "atlas-tnds-quarantined-45980750752")


if __name__ == "__main__":
    unittest.main()

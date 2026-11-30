#!/usr/bin/env python3
"""Create or restore a small hosted B0 -> NPTG -> B recovery rehearsal."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from au3_c1_checkpoints import create_checkpoint, verify_checkpoint
from test_au3_c1_checkpoints import AU3C1CheckpointTests, producer as fixture_producer


def write_json(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, sort_keys=True) + "\n", encoding="utf-8")


def create(root: Path, commit: str, run_id: str, attempt: str, workflow: str, workflow_id: str, ref: str) -> None:
    fixture = AU3C1CheckpointTests()
    candidate = fixture.make_national_candidate(root)
    shutil.rmtree(candidate / "atlas/data/nptg")
    status_path = candidate / "atlas/data/status/manifest.json"
    status = json.loads(status_path.read_text(encoding="utf-8"))
    status.update({"repositoryCommit": commit, "workflowRun": run_id})
    write_json(status_path, status)
    release = json.loads((candidate / "atlas/config/atlas-release.json").read_text(encoding="utf-8"))
    bus_path = candidate / "atlas/data/bus/manifest.json"
    tnds_path = candidate / "atlas/data/bus-tnds/manifest.json"
    validation = {"candidateIdentity": {
        "repositoryCommit": commit, "workflowRun": run_id, "candidateGeneratedAt": status["candidateGeneratedAt"],
        "release": release,
        "busManifestSha256": hashlib.sha256(bus_path.read_bytes()).hexdigest(),
        "tndsManifestSha256": hashlib.sha256(tnds_path.read_bytes()).hexdigest(),
        "statusManifestSha256": hashlib.sha256(status_path.read_bytes()).hexdigest(),
    }}
    write_json(candidate / "structural-validation.json", validation)
    metadata = fixture.national_metadata(candidate)
    metadata.update({
        "stage": "B0_PRE_NPTG", "state": "INCOMPLETE_FOR_PUBLICATION_REVIEW_ONLY",
        "producer": {**fixture_producer(), "runId": run_id, "runAttempt": attempt, "commitSha": commit,
                     "workflow": workflow, "workflowId": workflow_id, "ref": ref},
        "completeness": {"state": "PRE_NPTG_MATERIALISATION", "preparedBus": True, "preparedTnds": True,
                         "embeddedNptgLocalitySidecars": True, "independentNptgManifest": False},
    })
    metadata["compatibility"].update({"applicationCommit": commit, "release": release})
    metadata_path = root / "metadata.json"
    write_json(metadata_path, metadata)
    b0root = root / "content"
    shutil.copytree(candidate, b0root)
    create_checkpoint(b0root, root / "checkpoint-manifest.json", metadata)
    verify_checkpoint(b0root, root / "checkpoint-manifest.json", expected_stage="B0_PRE_NPTG", expected_run_id=run_id, expected_commit_sha=commit)


def promote_to_b(root: Path, run_id: str, commit: str) -> None:
    content = root / "content"
    checkpoint = json.loads((root / "checkpoint-manifest.json").read_text(encoding="utf-8"))
    metadata = json.loads((root / "metadata.json").read_text(encoding="utf-8"))
    metadata.update({"stage": "B_NATIONAL_PREPARED", "state": "COMPLETE_NATIONAL_PREPARED_REVIEW_ONLY",
                     "completeness": {"state": "COMPLETE", "bodsRegions": 9, "tndsRegions": 8,
                                      "independentNptgManifest": True}})
    metadata["producer"] = checkpoint["producer"]
    created = create_checkpoint(content, root / "b-checkpoint-manifest.json", metadata)
    verify_checkpoint(content, root / "b-checkpoint-manifest.json", expected_stage="B_NATIONAL_PREPARED", expected_run_id=run_id, expected_commit_sha=commit)
    print(json.dumps({"b0Fingerprint": checkpoint["fingerprintSha256"], "bFingerprint": created["fingerprintSha256"],
                      "producerRunId": run_id, "commitSha": commit, "eligibility": created["eligibility"]}, sort_keys=True))


if __name__ == "__main__":
    operation = sys.argv[1]
    artifact_root = Path(sys.argv[2]).resolve()
    if operation == "create":
        create(artifact_root, os.environ["GITHUB_SHA"], os.environ["GITHUB_RUN_ID"], os.environ["GITHUB_RUN_ATTEMPT"],
               os.environ["GITHUB_WORKFLOW"], os.environ["GITHUB_WORKFLOW_ID"], os.environ["GITHUB_REF"])
    elif operation == "promote":
        promote_to_b(artifact_root, os.environ["GITHUB_RUN_ID"], os.environ["GITHUB_SHA"])
    else:
        raise SystemExit("Expected create or promote operation.")

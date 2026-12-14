#!/usr/bin/env python3
"""Restore a retained qualification candidate only after exact tree verification."""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
from pathlib import Path

COMMIT = re.compile(r"^[a-f0-9]{40}$")


def tree_identity(root: Path) -> dict:
    files = sorted(item for item in root.rglob("*") if item.is_file())
    digest = hashlib.sha256()
    total = 0
    for item in files:
        relative = item.relative_to(root).as_posix()
        payload = item.read_bytes()
        file_hash = hashlib.sha256(payload).hexdigest()
        total += len(payload)
        digest.update(f"{relative}:{file_hash}\n".encode("utf-8"))
    if not files:
        raise ValueError(f"Candidate data tree is empty: {root}.")
    return {"fileCount": len(files), "bytes": total, "sha256": digest.hexdigest()}


def file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def restore(site_root: Path, checkpoint_path: Path, output_root: Path, application_commit_sha: str) -> dict:
    site = site_root.resolve()
    checkpoint = json.loads(checkpoint_path.read_text(encoding="utf-8"))
    identity = checkpoint.get("identity") or {}
    if (checkpoint.get("schema") != "atlas-main-production-qualification-checkpoint-v1"
            or checkpoint.get("state") != "technically-qualified"
            or checkpoint.get("publicationAuthority") != "not-authorized"):
        raise ValueError("Qualification checkpoint is unsupported or claims publication authority.")
    if (not COMMIT.fullmatch(application_commit_sha)
            or identity.get("applicationCommitSha") != application_commit_sha
            or identity.get("ref") != "refs/heads/main"
            or identity.get("runAttempt") != "1"):
        raise ValueError("Qualification checkpoint application or producer identity does not match the requested restore.")
    expected = (checkpoint.get("candidate") or {}).get("completeData")
    actual = tree_identity(site / "atlas/data")
    if actual != expected:
        raise ValueError("Qualification checkpoint candidate data tree differs from the retained source tree.")
    candidate = checkpoint["candidate"]
    for name, relative in (("bus", "atlas/data/bus"), ("tnds", "atlas/data/bus-tnds"), ("nptg", "atlas/data/nptg")):
        if tree_identity(site / relative) != candidate.get(name):
            raise ValueError(f"Qualification checkpoint {name} subtree identity is inconsistent with the complete data tree.")
    release_source = site / "atlas/config/atlas-release.json"
    if (file_sha256(release_source) != candidate.get("releaseConfigSha256")
            or json.loads(release_source.read_text(encoding="utf-8")) != identity.get("release")):
        raise ValueError("Qualification checkpoint release identity does not match the retained application data configuration.")
    output = output_root.resolve()
    if output.exists():
        raise ValueError(f"Qualification restore destination already exists; refusing to overwrite: {output}")
    data_target = output / "atlas" / "data"
    data_target.parent.mkdir(parents=True, exist_ok=False)
    shutil.copytree(site / "atlas/data", data_target)
    release_target = output / "atlas/config/atlas-release.json"
    release_target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(release_source, release_target)
    restored = tree_identity(data_target)
    if restored != expected:
        raise ValueError("Restored qualification candidate failed exact data-tree identity verification.")
    return {"schema": "atlas-restored-qualification-candidate-v1", "state": "passed",
            "applicationCommitSha": application_commit_sha, "candidateRunId": identity.get("runId"),
            "candidateCommitSha": identity.get("commitSha"), "candidateData": restored,
            "releaseConfigSha256": file_sha256(release_target),
            "restoredRoot": str(output)}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--site-root", type=Path, required=True)
    parser.add_argument("--checkpoint", type=Path, required=True)
    parser.add_argument("--output-root", type=Path, required=True)
    parser.add_argument("--application-commit-sha", required=True)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    report = restore(args.site_root, args.checkpoint, args.output_root, args.application_commit_sha.lower())
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, sort_keys=True, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({key: report[key] for key in ("schema", "state", "applicationCommitSha", "candidateRunId", "candidateCommitSha")}, sort_keys=True))


if __name__ == "__main__":
    main()

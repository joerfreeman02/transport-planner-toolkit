#!/usr/bin/env python3
"""Save a durable B0 from an already structurally validated review candidate."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
from pathlib import Path

from artifact_identity import normalize_sha256
from au3_c1_checkpoints import create_checkpoint, verify_checkpoint


def json_file(path: Path) -> dict:
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise ValueError(f"Expected a JSON object in {path}.")
    return value


def link_tree(source: Path, target: Path) -> tuple[int, int, int]:
    """Hard-link immutable prepared payloads on the same runner volume; copy only when linking is unsupported."""
    target.mkdir(parents=True, exist_ok=True)
    linked = copied = byte_count = 0
    for entry in sorted(source.rglob("*")):
        relative = entry.relative_to(source)
        destination = target / relative
        if entry.is_symlink():
            raise ValueError(f"Prepared checkpoint source contains a symlink: {relative}")
        if entry.is_dir():
            destination.mkdir(parents=True, exist_ok=True)
            continue
        destination.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.link(entry, destination)
            linked += 1
        except OSError:
            shutil.copy2(entry, destination)
            copied += 1
        byte_count += entry.stat().st_size
    return linked, copied, byte_count


def create_b0(candidate_site: Path, output_root: Path, run: dict) -> dict:
    status_path = candidate_site / "atlas/data/status/manifest.json"
    bus_path = candidate_site / "atlas/data/bus/manifest.json"
    tnds_path = candidate_site / "atlas/data/bus-tnds/manifest.json"
    release_path = candidate_site / "atlas/config/atlas-release.json"
    validation_path = Path(os.environ["STRUCTURAL_VALIDATION_REPORT"])
    status, release = json_file(status_path), json_file(release_path)
    if (run.get("head_sha") != os.environ["GITHUB_SHA"] or str(run.get("id")) != os.environ["GITHUB_RUN_ID"]
            or str(run.get("run_attempt")) != os.environ["GITHUB_RUN_ATTEMPT"]):
        raise ValueError("B0 producer run, attempt or commit does not match the current workflow execution.")
    if (status.get("repositoryCommit") != os.environ["GITHUB_SHA"]
            or str(status.get("workflowRun")) != os.environ["GITHUB_RUN_ID"]
            or status.get("reviewOnly") is not True or status.get("diagnosticOnly") is not True
            or any(status.get(key) is not False for key in ("plannerEligible", "publicationEligible", "productionEligible"))):
        raise ValueError("B0 input candidate identity or review-only eligibility state is unsafe.")
    source_validity = []
    for name in ("naptan", "bods", "tnds", "nptg"):
        item = (status.get("sources") or {}).get(name)
        if not isinstance(item, dict) or not item.get("sourceHash"):
            raise ValueError(f"B0 source identity/retrieval evidence is missing: {name}.")
        source_validity.append({"name": name, "identity": item.get("identity") or item.get("source"),
                                "outcome": item.get("outcome"), "retrievedAt": item.get("retrievedAt") or item.get("checkedAt"),
                                "checkedAt": item.get("checkedAt"), "validFrom": item.get("validFrom"),
                                "validTo": item.get("validTo"), "sourceHash": item.get("sourceHash")})
    root = output_root.resolve()
    content = root / "content"
    if root.exists():
        raise FileExistsError(f"B0 output already exists; refusing to overwrite: {root}")
    for relative in ("atlas/config/atlas-release.json", "atlas/data/status", "atlas/data/bus", "atlas/data/bus-tnds"):
        source = candidate_site / relative
        target = content / relative
        if source.is_dir():
            link_tree(source, target)
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
    shutil.copy2(validation_path, content / "structural-validation.json")
    primary_run = os.environ["PRIMARY_RUN"]
    tnds_run = os.environ["TNDS_RUN"]
    metadata = {
        "stage": "B0_PRE_NPTG", "state": "INCOMPLETE_FOR_PUBLICATION_REVIEW_ONLY",
        "producer": {"repository": os.environ["GITHUB_REPOSITORY"], "workflow": run.get("name"),
                     "workflowId": str(run.get("workflow_id")), "runId": str(run.get("id")),
                     "runAttempt": str(run.get("run_attempt")), "commitSha": run.get("head_sha"),
                     "ref": os.environ["GITHUB_REF"], "event": run.get("event")},
        "inputArtifacts": [
            {"name": "primary-source", "artifactId": os.environ["PRIMARY_ID"], "artifactDigest": normalize_sha256(os.environ["PRIMARY_DIGEST"], field="Primary source artifact digest"), "producerRunId": primary_run},
            {"name": "tnds-source", "artifactId": os.environ["TNDS_ID"], "artifactDigest": normalize_sha256(os.environ["TNDS_DIGEST"], field="TNDS source artifact digest"), "producerRunId": tnds_run},
        ],
        "sourceValidity": source_validity, "assessmentDate": str(status.get("candidateGeneratedAt", ""))[:10],
        "preparationSchema": "v2", "structuralValidationSha256": hashlib.sha256(validation_path.read_bytes()).hexdigest(),
        "compatibility": {"applicationCommit": os.environ["GITHUB_SHA"], "release": release, "preparationSchema": "v2"},
        "completeness": {"state": "PRE_NPTG_MATERIALISATION", "preparedBus": True, "preparedTnds": True,
                         "embeddedNptgLocalitySidecars": True, "independentNptgManifest": False,
                         "plannerEligible": False, "publicationEligible": False, "productionEligible": False},
        "application": release,
        "eligibility": {"plannerEligible": False, "publicationEligible": False, "productionEligible": False},
    }
    manifest_path = root / "checkpoint-manifest.json"
    metadata_path = root / "metadata.json"
    metadata_path.write_text(json.dumps(metadata, sort_keys=True, indent=2) + "\n", encoding="utf-8")
    created = create_checkpoint(content, manifest_path, metadata)
    verify_checkpoint(content, manifest_path, expected_stage="B0_PRE_NPTG", expected_run_id=os.environ["GITHUB_RUN_ID"], expected_commit_sha=os.environ["GITHUB_SHA"])
    print(json.dumps({"stage": created["stage"], "state": created["state"], "producerRunId": created["producer"]["runId"],
                      "commitSha": created["producer"]["commitSha"], "fileCount": len(created["contentFiles"]),
                      "contentBytes": created["contentBytes"], "eligibility": created["eligibility"]}, sort_keys=True))
    return created


if __name__ == "__main__":
    run = json_file(Path(os.environ["RUN_METADATA_PATH"]))
    create_b0(Path(os.environ["CANDIDATE_SITE"]), Path(os.environ["B0_OUTPUT_ROOT"]), run)

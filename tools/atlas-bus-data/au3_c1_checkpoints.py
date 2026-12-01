#!/usr/bin/env python3
"""Create and verify immutable review-only AU-3-C1 preparation checkpoints."""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
from pathlib import Path

from artifact_identity import normalize_sha256

CHECKPOINT_SCHEMA = "atlas-au3-c1-checkpoint-v1"
SHA256 = re.compile(r"^[a-f0-9]{64}$", re.IGNORECASE)
COMMIT = re.compile(r"^[a-f0-9]{40}$", re.IGNORECASE)
REGIONS = {"EA", "EM", "NE", "NW", "SE", "SW", "WM", "Y"}
BODS_REGIONS = {"east_anglia", "east_midlands", "london", "north_east", "north_west", "south_east", "south_west", "west_midlands", "yorkshire"}


def read_json(path: Path) -> dict:
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise ValueError(f"Expected a JSON object in {path}.")
    return value


def canonical_sha256(value: object) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")).hexdigest()


def file_inventory(root: Path) -> list[dict]:
    if not root.is_dir():
        raise ValueError(f"Checkpoint content root does not exist: {root}")
    files = []
    for path in sorted(root.rglob("*"), key=lambda value: value.relative_to(root).as_posix()):
        if path.is_symlink():
            raise ValueError(f"Checkpoint content contains a symbolic link: {path.relative_to(root)}")
        if path.is_file():
            payload = path.read_bytes()
            files.append({"path": path.relative_to(root).as_posix(), "bytes": len(payload), "sha256": hashlib.sha256(payload).hexdigest()})
    if not files:
        raise ValueError("Checkpoint content is empty.")
    return files


def validate_metadata(metadata: dict) -> None:
    producer = metadata.get("producer") or {}
    if producer.get("repository") != "joerfreeman02/transport-planner-toolkit":
        raise ValueError("Checkpoint producer repository identity is missing or unexpected.")
    if not producer.get("workflow") or not producer.get("workflowId"):
        raise ValueError("Checkpoint producer workflow identity is missing.")
    if not str(producer.get("runId", "")).isdigit() or not str(producer.get("runAttempt", "")).isdigit():
        raise ValueError("Checkpoint producer run/attempt identity is invalid.")
    if not COMMIT.fullmatch(str(producer.get("commitSha", ""))):
        raise ValueError("Checkpoint producer commit SHA is invalid.")
    if not producer.get("ref") or not producer.get("event"):
        raise ValueError("Checkpoint producer ref/event identity is missing.")
    if metadata.get("stage") not in {"B0_PRE_NPTG", "B_NATIONAL_PREPARED", "C_IBUS_SOURCE_REVIEW"}:
        raise ValueError("Unsupported AU-3-C1 checkpoint stage.")
    if metadata.get("assessmentDate"):
        assessment_date = dt.date.fromisoformat(metadata["assessmentDate"])
        for source in metadata.get("sourceValidity", []):
            valid_from, valid_to = source.get("validFrom"), source.get("validTo")
            if valid_from and assessment_date < dt.date.fromisoformat(valid_from[:10]):
                raise ValueError(f"Assessment date precedes source validity for {source.get('name')}.")
            if valid_to and assessment_date >= dt.date.fromisoformat(valid_to[:10]):
                raise ValueError(f"Assessment date is outside source validity for {source.get('name')}.")
    for artifact in metadata.get("inputArtifacts", []):
        try:
            normalize_sha256(artifact.get("artifactDigest"), field="Checkpoint input artifact digest")
        except ValueError as error:
            raise ValueError("Checkpoint input artifact identity is incomplete or malformed.") from error
        if (not str(artifact.get("artifactId", "")).isdigit()
                or not str(artifact.get("producerRunId", "")).isdigit()
                or not artifact.get("name")):
            raise ValueError("Checkpoint input artifact identity is incomplete or malformed.")
    eligibility = metadata.get("eligibility") or {}
    if any(eligibility.get(key) is not False for key in ("plannerEligible", "publicationEligible", "productionEligible")):
        raise ValueError("Every AU-3-C1 checkpoint must remain ineligible for planner, publication and production.")


def validate_stage_content(stage: str, content_root: Path, metadata: dict) -> None:
    if stage in {"B0_PRE_NPTG", "B_NATIONAL_PREPARED"}:
        release = read_json(content_root / "atlas/config/atlas-release.json")
        status = read_json(content_root / "atlas/data/status/manifest.json")
        bus = read_json(content_root / "atlas/data/bus/manifest.json")
        tnds = read_json(content_root / "atlas/data/bus-tnds/manifest.json")
        validation_path = content_root / "structural-validation.json"
        expected_release = metadata.get("application") or {}
        producer = metadata["producer"]
        if release != expected_release:
            raise ValueError("Prepared checkpoint app release identity differs from its exact input app metadata.")
        if (status.get("schema") != "atlas-bus-refresh-status-v1" or status.get("status") != "validated"
                or status.get("validation") != "passed" or status.get("reviewOnly") is not True
                or status.get("diagnosticOnly") is not True or status.get("repositoryCommit") != producer["commitSha"]
                or str(status.get("workflowRun")) != str(producer["runId"])
                or any(status.get(key) is not False for key in ("plannerEligible", "publicationEligible", "productionEligible"))):
            raise ValueError("Prepared national candidate identity or review-only ineligibility does not match its producer.")
        bods_regions = {str(row.get("region")) for row in bus.get("sources", {}).get("bods", {}).get("regions", []) if isinstance(row, dict)}
        prepared = status.get("preparedCounts") or {}
        if (bods_regions != BODS_REGIONS or int(prepared.get("bodsRegionCount", 0) or 0) != 9
                or int(prepared.get("bodsServiceCount", 0) or 0) < 1):
            raise ValueError("Prepared Bus checkpoint does not prove all nine BODS regions and services.")
        if set(map(str, tnds.get("regions", []))) != REGIONS:
            raise ValueError("Prepared TNDS checkpoint does not prove all eight national regions.")
        if not metadata.get("preparationSchema") or not metadata.get("structuralValidationSha256"):
            raise ValueError("Prepared checkpoint compatibility or structural-validation evidence is missing.")
        if (not validation_path.is_file()
                or hashlib.sha256(validation_path.read_bytes()).hexdigest() != metadata.get("structuralValidationSha256")):
            raise ValueError("Prepared checkpoint structural-validation report is missing or its SHA-256 differs.")
        validation = read_json(validation_path)
        expected_identity = {
            "repositoryCommit": producer["commitSha"], "workflowRun": str(producer["runId"]),
            "candidateGeneratedAt": status.get("candidateGeneratedAt"), "release": release,
            "busManifestSha256": hashlib.sha256((content_root / "atlas/data/bus/manifest.json").read_bytes()).hexdigest(),
            "tndsManifestSha256": hashlib.sha256((content_root / "atlas/data/bus-tnds/manifest.json").read_bytes()).hexdigest(),
            "statusManifestSha256": hashlib.sha256((content_root / "atlas/data/status/manifest.json").read_bytes()).hexdigest(),
        }
        if validation.get("candidateIdentity") != expected_identity:
            raise ValueError("Prepared checkpoint validation report is not bound to the exact candidate manifests and producer identity.")
        compatibility = metadata.get("compatibility") or {}
        if compatibility.get("applicationCommit") != producer["commitSha"] or compatibility.get("release") != release:
            raise ValueError("Prepared checkpoint application compatibility identity differs from its exact producer and release.")
        if not metadata.get("sourceValidity") or not metadata.get("inputArtifacts"):
            raise ValueError("Prepared checkpoint source retrieval/validity or raw input artifact lineage is missing.")
        if stage == "B0_PRE_NPTG":
            if metadata.get("state") != "INCOMPLETE_FOR_PUBLICATION_REVIEW_ONLY" or (metadata.get("completeness") or {}).get("state") != "PRE_NPTG_MATERIALISATION":
                raise ValueError("B0 must be explicitly identified as incomplete before NPTG materialisation.")
            if (content_root / "atlas/data/nptg/manifest.json").exists():
                raise ValueError("B0 must be captured before independent NPTG materialisation.")
            source = bus.get("sources", {}).get("nptg", {})
            aliases = [source.get(key) for key in ("sha256", "sourceHash") if source.get(key) is not None]
            status_hash = status.get("sources", {}).get("nptg", {}).get("sourceHash")
            if (not aliases or not SHA256.fullmatch(str(status_hash or ""))
                    or any(not SHA256.fullmatch(str(value)) or str(value).lower() != status_hash.lower() for value in aliases)):
                raise ValueError("B0 embedded NPTG source identity disagrees with refresh status.")
            locality_shards = bus.get("localityShards")
            shard_hashes = bus.get("localityShardHashes")
            if not isinstance(locality_shards, dict) or not locality_shards or not isinstance(shard_hashes, dict) or set(locality_shards) != set(shard_hashes):
                raise ValueError("B0 prepared Bus manifest is missing locality shard paths or builder hashes.")
            for key, relative in locality_shards.items():
                parts = relative.split("/") if isinstance(relative, str) else []
                if (not key or not isinstance(relative, str) or not relative.startswith("localities/")
                        or any(not part or part in {".", ".."} or part.startswith(".") for part in parts) or "\\" in relative):
                    raise ValueError(f"B0 locality sidecar path is unsafe: {relative!r}")
                shard_path = content_root / "atlas/data/bus" / Path(*parts)
                if (not shard_path.is_file() or not SHA256.fullmatch(str(shard_hashes[key]))
                        or hashlib.sha256(shard_path.read_bytes()).hexdigest() != shard_hashes[key]):
                    raise ValueError(f"B0 embedded NPTG locality sidecar failed its builder hash: {key}")
            return
        nptg_path = content_root / "atlas/data/nptg/manifest.json"
        nptg = read_json(nptg_path)
        bus_sources = bus.get("sources", {}).get("nptg", {})
        bus_hashes = [bus_sources.get(key) for key in ("sha256", "sourceHash") if bus_sources.get(key) is not None]
        nptg_source = nptg.get("source", {})
        independent_hash = nptg_source.get("sourceHash", nptg_source.get("sha256"))
        independent_aliases = [nptg_source.get(key) for key in ("sha256", "sourceHash") if nptg_source.get(key) is not None]
        status_hash = status.get("sources", {}).get("nptg", {}).get("sourceHash")
        if (nptg.get("schema") != "atlas-prepared-nptg-v1" or not SHA256.fullmatch(str(independent_hash or ""))
                or any(not SHA256.fullmatch(str(value)) or str(value).lower() != independent_hash.lower() for value in independent_aliases)
                or not bus_hashes or any(not SHA256.fullmatch(str(value)) or str(value).lower() != independent_hash.lower() for value in bus_hashes)
                or not SHA256.fullmatch(str(status_hash or "")) or status_hash.lower() != independent_hash.lower()):
            raise ValueError("B checkpoint independent NPTG source identity disagrees with Bus or refresh-status provenance.")
        locality_shards = nptg.get("localityShards")
        descriptors = nptg.get("shards")
        if not isinstance(locality_shards, dict) or not locality_shards or not isinstance(descriptors, dict) or set(locality_shards) != set(descriptors):
            raise ValueError("B checkpoint independent NPTG manifest has missing or extra locality shard descriptors.")
        for key, relative in locality_shards.items():
            parts = relative.split("/") if isinstance(relative, str) else []
            if (not key or not isinstance(relative, str) or not relative.startswith("localities/")
                    or any(not part or part in {".", ".."} or part.startswith(".") for part in parts) or "\\" in relative):
                raise ValueError(f"B checkpoint NPTG shard path is unsafe: {relative!r}")
            descriptor = descriptors[key]
            shard_path = content_root / "atlas/data/nptg" / Path(*parts)
            if (descriptor.get("path") != relative or not shard_path.is_file()
                    or shard_path.stat().st_size != int(descriptor.get("bytes", -1))
                    or hashlib.sha256(shard_path.read_bytes()).hexdigest() != descriptor.get("sha256")):
                raise ValueError(f"B checkpoint NPTG shard fails independent manifest verification: {key}")
    elif stage == "C_IBUS_SOURCE_REVIEW":
        report = read_json(content_root / "source-quality-review.json")
        if report.get("runtimeUse") != "NONE_REVIEW_ONLY" or any(report.get(key) is not False for key in ("plannerEligible", "publicationEligible", "productionEligible")):
            raise ValueError("iBus source-quality evidence is not explicitly review-only and ineligible.")
        if report.get("sourceContractResult") not in {"COMPLETE", "INCOMPLETE_UNRESOLVED_PATTERN_EVIDENCE"}:
            raise ValueError("iBus source-quality evidence has no recognized completeness state.")
        if not report.get("baseVersion") or not report.get("validFrom") or not report.get("validTo"):
            raise ValueError("iBus source-quality evidence is missing official version validity.")
        source_objects = metadata.get("sourceObjects")
        if not isinstance(source_objects, dict) or not source_objects:
            raise ValueError("iBus checkpoint is missing raw source object identities.")
        for key, source in source_objects.items():
            parts = key.split("/")
            if not key or key.startswith("/") or any(part in {"", ".", ".."} for part in parts):
                raise ValueError(f"iBus source object key is not a safe relative path: {key!r}")
            raw_path = content_root / "raw" / Path(*parts)
            if (not isinstance(source, dict) or not SHA256.fullmatch(str(source.get("sha256", "")))
                    or not raw_path.is_file() or hashlib.sha256(raw_path.read_bytes()).hexdigest() != source["sha256"]
                    or raw_path.stat().st_size != int(source.get("bytes", -1))):
                raise ValueError(f"Raw iBus source object is missing or differs from its official source hash/size: {key}")
        if report.get("sourceObjects") != source_objects:
            raise ValueError("iBus review report source-object identities differ from checkpoint metadata.")


def create_checkpoint(content_root: Path, manifest_path: Path, metadata: dict) -> dict:
    validate_metadata(metadata)
    validate_stage_content(metadata["stage"], content_root, metadata)
    files = file_inventory(content_root)
    core = {
        "schema": CHECKPOINT_SCHEMA,
        "stage": metadata["stage"],
        "state": metadata.get("state"),
        "producer": metadata["producer"],
        "inputs": metadata.get("inputArtifacts", []),
        "sources": metadata.get("sourceObjects", metadata.get("sourceValidity", [])),
        "sourceValidity": metadata.get("sourceValidity", []),
        "assessmentDate": metadata.get("assessmentDate"),
        "preparationSchema": metadata.get("preparationSchema"),
        "structuralValidationSha256": metadata.get("structuralValidationSha256"),
        "compatibility": metadata.get("compatibility"),
        "completeness": metadata.get("completeness"),
        "application": metadata.get("application"),
        "eligibility": metadata["eligibility"],
        "contentFiles": files,
        "contentBytes": sum(item["bytes"] for item in files),
    }
    if not core["state"] or not core["completeness"]:
        raise ValueError("Checkpoint completeness state is missing.")
    result = {**core, "fingerprintSha256": canonical_sha256(core)}
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(result, ensure_ascii=False, sort_keys=True, indent=2) + "\n", encoding="utf-8")
    return result


def verify_checkpoint(content_root: Path, manifest_path: Path, *, expected_stage: str, expected_run_id: str, expected_commit_sha: str) -> dict:
    manifest = read_json(manifest_path)
    if manifest.get("schema") != CHECKPOINT_SCHEMA or manifest.get("stage") != expected_stage:
        raise ValueError("Checkpoint schema/stage mismatch.")
    producer = manifest.get("producer") or {}
    if str(producer.get("runId")) != str(expected_run_id):
        raise ValueError("Checkpoint producer run mismatch.")
    if producer.get("commitSha") != expected_commit_sha:
        raise ValueError("Checkpoint producer commit mismatch.")
    metadata = {
        "stage": manifest["stage"], "state": manifest.get("state"), "producer": producer,
        "inputArtifacts": manifest.get("inputs", []), "sourceObjects": manifest.get("sources", []),
        "sourceValidity": manifest.get("sourceValidity", []), "assessmentDate": manifest.get("assessmentDate"),
        "preparationSchema": manifest.get("preparationSchema"), "compatibility": manifest.get("compatibility"),
        "structuralValidationSha256": manifest.get("structuralValidationSha256"),
        "completeness": manifest.get("completeness"), "application": manifest.get("application"),
        "eligibility": manifest.get("eligibility"),
    }
    validate_metadata(metadata)
    files = file_inventory(content_root)
    if files != manifest.get("contentFiles"):
        raise ValueError("Checkpoint content file set or SHA-256 differs from the saved manifest.")
    core = {key: value for key, value in manifest.items() if key != "fingerprintSha256"}
    if canonical_sha256(core) != manifest.get("fingerprintSha256"):
        raise ValueError("Checkpoint manifest fingerprint mismatch.")
    validate_stage_content(expected_stage, content_root, metadata)
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="operation", required=True)
    create = sub.add_parser("create")
    create.add_argument("--content-root", type=Path, required=True)
    create.add_argument("--metadata", type=Path, required=True)
    create.add_argument("--manifest", type=Path, required=True)
    verify = sub.add_parser("verify")
    verify.add_argument("--content-root", type=Path, required=True)
    verify.add_argument("--manifest", type=Path, required=True)
    verify.add_argument("--stage", required=True, choices=("B0_PRE_NPTG", "B_NATIONAL_PREPARED", "C_IBUS_SOURCE_REVIEW"))
    verify.add_argument("--expected-run-id", required=True)
    verify.add_argument("--expected-commit-sha", required=True)
    args = parser.parse_args()
    if args.operation == "create":
        result = create_checkpoint(args.content_root, args.manifest, read_json(args.metadata))
    else:
        result = verify_checkpoint(args.content_root, args.manifest, expected_stage=args.stage,
                                   expected_run_id=args.expected_run_id, expected_commit_sha=args.expected_commit_sha)
    print(json.dumps({"schema": result["schema"], "stage": result["stage"], "state": result["state"],
                      "producerRunId": result["producer"]["runId"], "commitSha": result["producer"]["commitSha"],
                      "fingerprintSha256": result["fingerprintSha256"], "contentFileCount": len(result["contentFiles"]),
                      "contentBytes": result["contentBytes"], "eligibility": result["eligibility"]}, sort_keys=True))


if __name__ == "__main__":
    main()

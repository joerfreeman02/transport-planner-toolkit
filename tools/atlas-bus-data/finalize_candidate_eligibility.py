#!/usr/bin/env python3
"""Promote a production candidate only with exact-run proof and complete source gates."""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import re
from pathlib import Path

SHA256 = re.compile(r"^[a-f0-9]{64}$", re.IGNORECASE)
COMMIT = re.compile(r"^[a-f0-9]{40}$", re.IGNORECASE)
BODS_REGIONS = {"east_anglia", "east_midlands", "london", "north_east", "north_west", "south_east", "south_west", "west_midlands", "yorkshire"}
TNDS_REGIONS = {"EA", "EM", "NE", "NW", "SE", "SW", "WM", "Y"}


def read_json(path: Path) -> dict:
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise ValueError(f"Expected a JSON object in {path.name}.")
    return value


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def valid_timestamp(value: str, label: str) -> dt.datetime:
    try:
        parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (AttributeError, TypeError, ValueError) as error:
        raise ValueError(f"{label} is missing or is not an ISO timestamp.") from error
    if parsed.tzinfo is None:
        raise ValueError(f"{label} must include a timezone.")
    return parsed


def source_record(sources: dict, name: str) -> dict:
    item = sources.get(name)
    if not isinstance(item, dict):
        raise ValueError(f"Mandatory source evidence is missing: {name}.")
    if not isinstance(item.get("identity"), str) or not item["identity"].strip():
        raise ValueError(f"Mandatory source identity is missing: {name}.")
    if not SHA256.fullmatch(str(item.get("sourceHash", ""))):
        raise ValueError(f"Mandatory source hash is missing or malformed: {name}.")
    if item.get("outcome") in {"STALE", "UNAVAILABLE", "FAILED", "MISSING"}:
        raise ValueError(f"Mandatory source is stale, unavailable or failed: {name}.")
    valid_timestamp(item.get("checkedAt"), f"{name} checkedAt")
    return item


def finalize(site: Path, validation: Path, run_evidence_path: Path, measurement: Path) -> dict:
    data = site / "atlas/data"
    status_path = data / "status/manifest.json"
    bus_path = data / "bus/manifest.json"
    tnds_path = data / "bus-tnds/manifest.json"
    nptg_path = data / "nptg/manifest.json"
    ibus_path = data / "tfl-ibus/manifest.json"
    release_path = site / "atlas/config/atlas-release.json"
    status, bus, tnds = read_json(status_path), read_json(bus_path), read_json(tnds_path)
    release = read_json(release_path)
    validation_result = read_json(validation)
    run_evidence = read_json(run_evidence_path)
    capacity = read_json(measurement)

    if status.get("schema") != "atlas-bus-refresh-status-v1" or status.get("status") != "validated" or status.get("validation") != "passed":
        raise ValueError("Candidate source preparation and structural validation have not passed.")
    if status.get("diagnosticOnly") is not False or status.get("reviewOnly") is not False or status.get("productionEligible") is not True or status.get("publicationEligible") is not True:
        raise ValueError("Diagnostic, review-only, or ineligible candidates cannot be promoted by this finalizer.")
    if release.get("version") != status.get("version") or release.get("build") != status.get("build"):
        raise ValueError("Candidate release identity does not match prepared data status.")
    candidate_sha = status.get("repositoryCommit")
    candidate_run = str(status.get("workflowRun", ""))
    if not COMMIT.fullmatch(str(candidate_sha or "")) or not candidate_run.isdigit():
        raise ValueError("Candidate status is missing exact repository commit/workflow run identity.")
    if (run_evidence.get("schema") != "atlas-github-deterministic-run-evidence-v1"
            or run_evidence.get("state") != "passed"
            or run_evidence.get("repository") != "joerfreeman02/transport-planner-toolkit"
            or str(run_evidence.get("runId")) != candidate_run
            or run_evidence.get("commitSha") != candidate_sha
            or run_evidence.get("ref") != "refs/heads/main"
            or not str(run_evidence.get("runAttempt", "")).isdigit()
            or not str(run_evidence.get("workflowId", "")).isdigit()
            or run_evidence.get("event") not in {"workflow_dispatch", "schedule"}
            or run_evidence.get("stepName") != "Run deterministic ATLAS checks"
            or run_evidence.get("stepStatus") != "completed"
            or run_evidence.get("stepConclusion") != "success"
            or not str(run_evidence.get("jobId", "")).isdigit()
            or not SHA256.fullmatch(str(run_evidence.get("testLogSha256", "")))):
        raise ValueError("Independent GitHub deterministic-run evidence is missing or not bound to this candidate.")

    generated_at = status.get("candidateGeneratedAt")
    if not generated_at or bus.get("generatedAt") != generated_at or tnds.get("generatedAt") != generated_at:
        raise ValueError("Candidate status, Bus, and TNDS manifests do not share one generation timestamp.")
    candidate_identity = validation_result.get("candidateIdentity") or {}
    expected_identity = {
        "repositoryCommit": candidate_sha, "workflowRun": candidate_run,
        "candidateGeneratedAt": generated_at, "release": release,
        "busManifestSha256": digest(bus_path), "tndsManifestSha256": digest(tnds_path),
        "statusManifestSha256": digest(status_path),
    }
    if candidate_identity != expected_identity:
        raise ValueError("Structural-validation report is not bound to the exact candidate manifests and producer identity.")
    for key in ("naptanStopCount", "bodsServiceCount", "tndsServiceCount", "stopIds"):
        if not isinstance(validation_result.get(key), int) or validation_result[key] < 1:
            raise ValueError(f"Hard validation report is missing a positive {key}.")

    sources = status.get("sources") or {}
    for name in ("naptan", "bods", "tnds", "nptg"):
        source_record(sources, name)
    expected_bods = BODS_REGIONS
    bods_rows = bus.get("sources", {}).get("bods", {}).get("regions", [])
    actual_bods = {str(row.get("region")) for row in bods_rows if isinstance(row, dict)}
    checked_bods = sources["bods"].get("regionsChecked", [])
    if (len(bods_rows) != 9 or actual_bods != expected_bods or len(checked_bods) != 9
            or set(map(str, checked_bods)) != expected_bods):
        raise ValueError("Candidate does not prove the complete nine-region BODS source set.")
    candidate_tnds_regions = tnds.get("regions", [])
    checked_tnds_regions = sources["tnds"].get("regionsChecked", [])
    if (len(candidate_tnds_regions) != 8 or set(map(str, candidate_tnds_regions)) != TNDS_REGIONS
            or len(checked_tnds_regions) != 8 or set(map(str, checked_tnds_regions)) != TNDS_REGIONS):
        raise ValueError("Candidate does not prove complete eight-region TNDS source coverage.")
    nptg = read_json(nptg_path)
    nptg_localities = int((nptg.get("counts") or {}).get("localities", 0) or 0)
    nptg_source = nptg.get("source") or {}
    nptg_sha256 = nptg_source.get("sha256")
    nptg_source_alias = nptg_source.get("sourceHash")
    if (nptg_sha256 is not None and not SHA256.fullmatch(str(nptg_sha256))) or (nptg_source_alias is not None and not SHA256.fullmatch(str(nptg_source_alias))):
        raise ValueError("NPTG source hash is malformed.")
    if nptg_sha256 is not None and nptg_source_alias is not None and str(nptg_sha256).lower() != str(nptg_source_alias).lower():
        raise ValueError("NPTG source sha256 and sourceHash conflict.")
    nptg_source_hash = nptg_source_alias or nptg_sha256
    locality_shards = nptg.get("localityShards") or {}
    shard_descriptors = nptg.get("shards") or {}
    if (nptg.get("schema") != "atlas-prepared-nptg-v1" or nptg_localities < 1
            or not SHA256.fullmatch(str(nptg_source_hash or ""))
            or not locality_shards or not isinstance(shard_descriptors, dict)):
        raise ValueError("Candidate has no validated, populated NPTG locality dataset.")
    if str(nptg_source_hash).lower() != str(sources["nptg"].get("sourceHash", "")).lower():
        raise ValueError("NPTG dataset source hash does not match prepared source provenance.")
    if bus.get("schema") == "atlas-prepared-bus-data-v2":
        bus_source = bus.get("sources", {}).get("nptg", {})
        aliases = [bus_source.get(key) for key in ("sha256", "sourceHash") if bus_source.get(key) is not None]
        if (not aliases or any(not SHA256.fullmatch(str(value)) or str(value).lower() != str(nptg_source_hash).lower() for value in aliases)):
            raise ValueError("Prepared Bus and independent NPTG source hashes are missing, invalid, or inconsistent.")
    for key, relative in locality_shards.items():
        parts = Path(str(relative)).parts
        descriptor = shard_descriptors.get(key)
        if (not isinstance(relative, str) or Path(relative).is_absolute() or ".." in parts
                or "\\" in relative or any(not part or part.startswith(".") for part in parts)
                or not relative.startswith("localities/") or not isinstance(descriptor, dict)
                or descriptor.get("path") != relative or not SHA256.fullmatch(str(descriptor.get("sha256", "")))):
            raise ValueError(f"NPTG locality shard descriptor is missing or unsafe: {key}.")
        shard_path = data / "nptg" / relative
        if (not shard_path.is_file() or shard_path.stat().st_size != descriptor.get("bytes")
                or digest(shard_path) != descriptor["sha256"]):
            raise ValueError(f"NPTG locality shard failed its size or hash check: {key}.")
    if set(shard_descriptors) != set(locality_shards):
        raise ValueError("NPTG independent manifest has missing or extra locality shard descriptors.")
    source_record(sources, "nptg")

    ibus_state = {"state": "unavailable", "reason": "optional iBus enrichment files are absent"}
    ibus_hash = None
    ibus_dir = data / "tfl-ibus"
    if ibus_dir.exists() and not ibus_path.exists() and any(item.is_file() for item in ibus_dir.rglob("*")):
        raise ValueError("Optional iBus directory contains source files without its identity manifest.")
    if ibus_path.exists():
        ibus = read_json(ibus_path)
        index_path = data / "tfl-ibus" / str(ibus.get("indexPath", ""))
        if ibus.get("schema") != "tfl-ibus-operator-index-manifest-v1" or not index_path.is_file():
            raise ValueError("Optional iBus manifest is present but its operator index is missing or malformed.")
        if digest(index_path) != ibus.get("indexSha256"):
            raise ValueError("Optional iBus index SHA-256 does not match its manifest.")
        index = read_json(index_path)
        if (index.get("schema") != "tfl-ibus-operator-index-v1"
                or index.get("baseVersion") != ibus.get("baseVersion") or index.get("validFrom") != ibus.get("validFrom")
                or index.get("validTo") != ibus.get("validTo")
                or index.get("source", {}).get("serviceLineSelection", {}).get("selectionMode") != "all-official-Service_Line_No"
                or not index.get("serviceLines") or not index.get("patterns")
                or index.get("source", {}).get("scheduleArchiveCount", 0) < 1
                or any(not isinstance(pattern.get("orderedStopPointIds"), list)
                       or not pattern["orderedStopPointIds"]
                       or any(not isinstance(stop_id, str) or not stop_id for stop_id in pattern["orderedStopPointIds"])
                       for pattern in index.get("patterns", []))):
            raise ValueError("Optional iBus identity is corrupt or its mapping-completeness evidence is contradictory.")
        assessment_date = dt.date.fromisoformat(index.get("assessmentDate", ""))
        valid_from, valid_to = dt.datetime.fromisoformat(ibus["validFrom"]), dt.datetime.fromisoformat(ibus["validTo"])
        if valid_from.date() > assessment_date:
            raise ValueError("Optional iBus manifest has a contradictory future validity interval.")
        ibus_state = ({"state": "expired", "reason": f"optional iBus enrichment expired at {ibus['validTo']}"}
                      if assessment_date >= valid_to.date() else {"state": "available", "reason": "valid optional iBus identity supplied"})
        ibus_hash = digest(ibus_path)

    proposed = capacity.get("proposedPublication", {})
    roots = proposed.get("roots", [])
    root_ids = [root.get("id") for root in roots if isinstance(root, dict)]
    maximum_file_bytes = capacity.get("maximumBusNptgIbusFileBytes")
    git_blob_limit_bytes = capacity.get("gitBlobLimitBytes")
    if (capacity.get("bus", {}).get("fitsSafeLimit") is not True
            or capacity.get("bus", {}).get("projectedBlueGreenFitsSafeLimit") is not True
            or capacity.get("tnds", {}).get("coverage") != "complete-national-region-set"
            or capacity.get("tnds", {}).get("fitsSafeLimit") is not True
            or capacity.get("tnds", {}).get("projectedBlueGreenFitsSafeLimit") is not True
            or not isinstance(capacity.get("nptg", {}).get("fileCount"), int) or capacity["nptg"]["fileCount"] < 1
            or capacity.get("combinedBusAndNptg", {}).get("fitsSafeLimit") is not True
            or (ibus_state["state"] == "available" and (not isinstance(capacity.get("tflIbus", {}).get("fileCount"), int)
                or capacity["tflIbus"]["fileCount"] < 1 or capacity.get("tflIbus", {}).get("fitsSafeLimit") is not True))
            or proposed.get("bankRootCount") != 5
            or proposed.get("allRootsFitSafeLimit") is not True
            or len(roots) != 5 or len(root_ids) != 5 or len(set(root_ids)) != 5
            or any(root.get("fit") is not True for root in roots if isinstance(root, dict))
            or not isinstance(maximum_file_bytes, int) or maximum_file_bytes < 1
            or not isinstance(git_blob_limit_bytes, int) or git_blob_limit_bytes <= 0
            or maximum_file_bytes > git_blob_limit_bytes):
        raise ValueError("Candidate capacity evidence does not prove Bus, complete TNDS, NPTG, available optional-iBus, individual-file, blue/green, and five-root safe fit.")

    evidence = {
        "schema": "atlas-planner-eligibility-evidence-v2", "state": "passed",
        "producer": {"repository": run_evidence["repository"], "workflowId": str(run_evidence.get("workflowId")),
                     "runId": candidate_run, "runAttempt": str(run_evidence.get("runAttempt")), "commitSha": candidate_sha,
                     "jobId": str(run_evidence["jobId"]), "stepName": run_evidence["stepName"],
                     "stepConclusion": run_evidence["stepConclusion"]},
        "checks": {
            "sourceAndStructuralValidation": {"state": "passed", "reportSha256": digest(validation), "candidateIdentity": candidate_identity},
            "deterministicAtlasSuite": {"state": "passed", "githubEvidenceSha256": digest(run_evidence_path), "testLogSha256": run_evidence["testLogSha256"]},
            "boundedPublicationCapacity": {"state": "passed", "reportSha256": digest(measurement)},
            "mandatorySourceCoverageAndValidity": {"state": "passed", "busRegions": sorted(actual_bods), "tndsRegions": sorted(TNDS_REGIONS),
                                                    "nptgManifestSha256": digest(nptg_path)},
            "optionalEnrichment": {"tflIbus": {**ibus_state, "manifestSha256": ibus_hash}},
        },
    }
    status["successfulRefreshAt"] = generated_at
    status["plannerEligible"] = True
    status["eligibilityEvidence"] = evidence
    status_path.write_text(json.dumps(status, indent=2) + "\n", encoding="utf-8")
    return evidence


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--site-root", type=Path, required=True)
    parser.add_argument("--validation-report", type=Path, required=True)
    parser.add_argument("--run-evidence", type=Path, required=True)
    parser.add_argument("--measurement", type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(finalize(args.site_root, args.validation_report, args.run_evidence, args.measurement), indent=2))


if __name__ == "__main__":
    main()

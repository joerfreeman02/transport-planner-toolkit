#!/usr/bin/env python3
"""Extract compact Route 230 TNDS and Route 657 GTFS evidence from one verified fresh source pair."""
from __future__ import annotations

import argparse
import json
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "atlas-bus-data"))
sys.path.insert(0, str(ROOT / "tools" / "atlas-review"))

from optional_ibus_source_evidence import (  # noqa: E402
    bods_evidence,
    calendar_status_for_date,
    tnds_route_evidence,
    verify_snapshot_timestamp,
)
from source_snapshot import load_and_verify  # noqa: E402
from refresh_bus_data import load_and_verify_tnds_snapshot  # noqa: E402


def normalize_verified_producer(manifest: dict, label: str, expected_repository: str,
                                expected_run_id: str, expected_commit: str, expected_ref: str,
                                verified_lineage: dict | None = None) -> dict:
    """Require embedded provenance or bind only omitted legacy fields to the verified artifact envelope."""
    producer = manifest.get("producer")
    if not isinstance(producer, dict):
        raise ValueError(f"{label} raw source manifest is missing its producer provenance.")
    raw_run = str(producer.get("runId") or "")
    raw_commit = str(producer.get("repositoryCommitSha") or "")
    if raw_run != expected_run_id or raw_commit != expected_commit:
        raise ValueError(f"{label} embedded producer run/commit does not match the authenticated artifact envelope.")

    if verified_lineage is None:
        if producer.get("repository") != expected_repository or producer.get("ref") != expected_ref:
            raise ValueError(f"{label} raw source producer does not match the exact repository and branch.")
        normalized = dict(producer)
    else:
        if verified_lineage.get("schema") != "atlas-sprint14-embedded-source-lineage-v1":
            raise ValueError("Verified source lineage has an unsupported schema.")
        snapshot = (verified_lineage.get("snapshots") or {}).get(label.lower()) or {}
        if snapshot.get("snapshotId") != manifest.get("snapshotId"):
            raise ValueError(f"{label} verified lineage refers to a different source snapshot.")
        authenticated = snapshot.get("producer") or {}
        if (
            authenticated.get("repository") != expected_repository
            or str(authenticated.get("runId") or "") != expected_run_id
            or authenticated.get("commitSha") != expected_commit
            or authenticated.get("ref") != expected_ref
            or authenticated.get("identityBinding") != "embedded run/commit matched to authenticated GitHub Actions artifact envelope"
        ):
            raise ValueError(f"{label} authenticated artifact-envelope lineage does not match the requested source identity.")
        for field, expected in (("repository", expected_repository), ("ref", expected_ref)):
            value = producer.get(field)
            if value not in (None, "") and value != expected:
                raise ValueError(f"{label} embedded {field} conflicts with authenticated artifact-envelope lineage.")
        normalized = {
            **producer,
            "repository": expected_repository,
            "repositoryId": str(authenticated.get("repositoryId") or ""),
            "runId": expected_run_id,
            "repositoryCommitSha": expected_commit,
            "ref": expected_ref,
            "identityBinding": authenticated["identityBinding"],
            "embeddedRepositoryAndRef": authenticated.get("embeddedRepositoryAndRef"),
        }
    return normalized


def extract(primary_root: Path, tnds_root: Path, assessment_date: str, output_dir: Path,
            expected_repository: str, expected_run_id: str, expected_commit: str, expected_ref: str,
            verified_lineage_path: Path | None = None, demo_assessment_date: str | None = None) -> dict:
    date.fromisoformat(assessment_date)
    if demo_assessment_date:
        date.fromisoformat(demo_assessment_date)
    primary_root = primary_root.resolve()
    tnds_root = tnds_root.resolve()
    primary = load_and_verify(primary_root)
    tnds = load_and_verify_tnds_snapshot(tnds_root)
    verify_snapshot_timestamp(primary, "Primary")
    verify_snapshot_timestamp(tnds, "TNDS")
    verified_lineage = json.loads(verified_lineage_path.read_text(encoding="utf-8")) if verified_lineage_path else None
    primary_producer = normalize_verified_producer(primary, "Primary", expected_repository, expected_run_id, expected_commit, expected_ref, verified_lineage)
    tnds_producer = normalize_verified_producer(tnds, "TNDS", expected_repository, expected_run_id, expected_commit, expected_ref, verified_lineage)
    output_dir.mkdir(parents=True, exist_ok=True)
    extraction_errors = {}
    try:
        route_657 = bods_evidence(primary_root, primary, assessment_date)["657"]
        if demo_assessment_date:
            historical_reference_date = "2026-11-30"
            route_657["activeOnAssessmentDateByDate"] = {
                assessment_date: route_657["activeOnAssessmentDate"],
                demo_assessment_date: calendar_status_for_date(
                    route_657["serviceIdsAtMatchedStops"], route_657["rawCalendarRows"],
                    route_657["rawCalendarDateExceptions"], demo_assessment_date),
                historical_reference_date: calendar_status_for_date(
                    route_657["serviceIdsAtMatchedStops"], route_657["rawCalendarRows"],
                    route_657["rawCalendarDateExceptions"], historical_reference_date),
            }
            route_657["demoAssessmentDate"] = demo_assessment_date
            route_657["historicalReferenceDate"] = historical_reference_date
    except Exception as error:
        route_657 = {"extractionError": f"{type(error).__name__}: {error}"}
        extraction_errors["route657"] = route_657["extractionError"]
    try:
        route_230 = tnds_route_evidence(tnds_root, tnds, output_dir)
    except Exception as error:
        route_230 = {"extractionError": f"{type(error).__name__}: {error}"}
        extraction_errors["route230"] = route_230["extractionError"]
    report = {
        "schema": "atlas-current-route-source-evidence-v1",
        "evidenceType": "authentic-source-derived; not synthetic",
        "assessmentDate": assessment_date,
        "acquisition": {
            "repository": expected_repository, "runId": expected_run_id,
            "commitSha": expected_commit, "ref": expected_ref,
            "primary": {"snapshotId": primary["snapshotId"], "createdAt": primary["createdAt"],
                        "sourceCount": primary["sourceCount"], "producer": primary_producer},
            "tnds": {"snapshotId": tnds["snapshotId"], "createdAt": tnds["createdAt"],
                     "sourceCount": tnds["sourceCount"], "producer": tnds_producer},
        },
        "controls": {"route230": route_230, "route657": route_657},
        "extractionErrors": extraction_errors,
        "interpretation": {
            "route230": "Original TNDS pattern, source validity, stop sequence and departure evidence are retained separately from prepared-candidate findings.",
            "route657": "Original GTFS service calendar and date exceptions are derived from the exact current primary source snapshot; a school destination alone is not calendar evidence.",
        },
    }
    report_path = output_dir / "current-route-source-evidence.json"
    report_path.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--primary-root", required=True)
    parser.add_argument("--tnds-root", required=True)
    parser.add_argument("--assessment-date", required=True)
    parser.add_argument("--demo-assessment-date", help="Optional second in-validity date for the Monday demonstration calendar check.")
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--repository", required=True)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--commit-sha", required=True)
    parser.add_argument("--ref", required=True)
    parser.add_argument("--verified-lineage", help="Authenticated lineage JSON produced by source-snapshot-lineage.mjs for a retained legacy source pair.")
    args = parser.parse_args()
    report = extract(Path(args.primary_root), Path(args.tnds_root), args.assessment_date,
                     Path(args.output_dir), args.repository, args.run_id, args.commit_sha, args.ref,
                     Path(args.verified_lineage) if args.verified_lineage else None,
                     args.demo_assessment_date)
    controls = report["controls"]
    print(json.dumps({"report": str(Path(args.output_dir) / "current-route-source-evidence.json"),
                      "primarySnapshotId": report["acquisition"]["primary"]["snapshotId"],
                      "tndsSnapshotId": report["acquisition"]["tnds"]["snapshotId"],
                      "route230Matches": len(controls.get("route230", {}).get("matches", [])),
                      "route657MatchedTrips": len(controls.get("route657", {}).get("orderedSourcePatterns", [])),
                      "extractionErrors": report.get("extractionErrors", {})}, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

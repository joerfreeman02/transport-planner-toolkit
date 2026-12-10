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
    tnds_route_evidence,
    verify_snapshot_timestamp,
)
from source_snapshot import load_and_verify  # noqa: E402
from refresh_bus_data import load_and_verify_tnds_snapshot  # noqa: E402


def extract(primary_root: Path, tnds_root: Path, assessment_date: str, output_dir: Path,
            expected_repository: str, expected_run_id: str, expected_commit: str, expected_ref: str) -> dict:
    date.fromisoformat(assessment_date)
    primary_root = primary_root.resolve()
    tnds_root = tnds_root.resolve()
    primary = load_and_verify(primary_root)
    tnds = load_and_verify_tnds_snapshot(tnds_root)
    verify_snapshot_timestamp(primary, "Primary")
    verify_snapshot_timestamp(tnds, "TNDS")
    primary_producer = primary.get("producer") or {}
    tnds_producer = tnds.get("producer") or {}
    for label, producer in (("Primary", primary_producer), ("TNDS", tnds_producer)):
        if producer.get("repository") != expected_repository or str(producer.get("runId")) != expected_run_id:
            raise ValueError(f"{label} raw source producer does not belong to the exact national acquisition run.")
        if producer.get("repositoryCommitSha") != expected_commit or producer.get("ref") != expected_ref:
            raise ValueError(f"{label} raw source producer does not match the exact application commit and branch.")
    output_dir.mkdir(parents=True, exist_ok=True)
    route_657 = bods_evidence(primary_root, primary, assessment_date)["657"]
    route_230 = tnds_route_evidence(tnds_root, tnds, output_dir)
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
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--repository", required=True)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--commit-sha", required=True)
    parser.add_argument("--ref", required=True)
    args = parser.parse_args()
    report = extract(Path(args.primary_root), Path(args.tnds_root), args.assessment_date,
                     Path(args.output_dir), args.repository, args.run_id, args.commit_sha, args.ref)
    print(json.dumps({"report": str(Path(args.output_dir) / "current-route-source-evidence.json"),
                      "primarySnapshotId": report["acquisition"]["primary"]["snapshotId"],
                      "tndsSnapshotId": report["acquisition"]["tnds"]["snapshotId"],
                      "route230Matches": len(report["controls"]["route230"]["matches"]),
                      "route657MatchedTrips": len(report["controls"]["route657"]["orderedSourcePatterns"])}, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

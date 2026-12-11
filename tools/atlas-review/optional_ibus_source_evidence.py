#!/usr/bin/env python3
"""Verify retained raw source snapshots and extract compact route-control evidence."""
from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import io
import json
import subprocess
import sys
import zipfile
from datetime import date, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "atlas-bus-data"))
from artifact_identity import verify_artifact_identity  # noqa: E402
from refresh_bus_data import load_and_verify_tnds_snapshot  # noqa: E402
from source_snapshot import load_and_verify  # noqa: E402

REPOSITORY = "joerfreeman02/transport-planner-toolkit"
REPOSITORY_ID = "1300541428"
SOURCE_RUN = "45980750752"
SOURCE_SHA = "a88a56443e86c4e3ad35fef6d306c7a442181d71"
SOURCE_BRANCH = "codex/atlas-auto-updater-au3-20261127"
PRIMARY = {
    "id": "15189771956", "name": "atlas-reference-source-snapshot-45980750752",
    "digest": "sha256:0ce5d2e363e1ac44786bc5f384a9f71f809940207bd7cb1e91dff8a9c5c1fe5c",
}
TNDS = {
    "id": "15191935225", "name": "atlas-tnds-quarantined-45980750752",
    "digest": "sha256:201c2b47e2ee8c817f48ddc21b843528e5d62f76c386659d2d0196b4c09e482d",
}
PIPERS_STOPS = {"021013517", "021028151"}
CHINGFORD_STOPS = {"490008982E", "490008982W"}
GTFS_ROUTES = {"230": ("south_east", PIPERS_STOPS), "657": ("london", CHINGFORD_STOPS)}
MAX_TNDS_XML_BYTES = 192 * 1024 * 1024


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def read_json(path: Path) -> dict:
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise ValueError(f"Expected JSON object at {path}.")
    return value


def check_b_lineage(b_checkpoint: Path) -> dict:
    manifest = read_json(b_checkpoint)
    if manifest.get("schema") != "atlas-au3-c1-checkpoint-v1" or manifest.get("stage") != "B_NATIONAL_PREPARED":
        raise ValueError("Source evidence is not bound to the expected national B checkpoint schema/stage.")
    expected = {
        PRIMARY["id"]: (PRIMARY["digest"], "primary-source", SOURCE_RUN),
        TNDS["id"]: (TNDS["digest"], "tnds-source", SOURCE_RUN),
    }
    actual = {str(row.get("artifactId")): (row.get("artifactDigest"), row.get("name"), str(row.get("producerRunId")))
              for row in manifest.get("inputs", []) if isinstance(row, dict)}
    if actual != expected:
        raise ValueError("Retained B input-artifact lineage does not exactly match the two authenticated raw source artifacts.")
    return manifest


def verify_api_identity(root: Path, expected: dict) -> dict:
    return verify_artifact_identity(
        read_json(root / f"{expected['key']}-source-artifact-api.json"),
        read_json(root / f"{expected['key']}-source-producer-run-api.json"),
        expected_id=expected["id"], expected_name=expected["name"], expected_digest=expected["digest"],
        expected_run_id=SOURCE_RUN, expected_commit_sha=SOURCE_SHA, expected_branch=SOURCE_BRANCH,
        expected_repository=REPOSITORY, expected_repository_id=REPOSITORY_ID, expected_attempt="1",
    )


def snapshot_lineage(b_manifest: dict, primary: dict | None = None, tnds: dict | None = None) -> dict:
    status = read_json(Path(b_manifest["__contentRoot"]) / "atlas/data/status/manifest.json")
    source_status = status.get("sources") or {}
    primary_status = (source_status.get("sourceSnapshot") or {}).get("snapshotId")
    tnds_status = ((source_status.get("tnds") or {}).get("sourceSnapshot") or {}).get("snapshotId")
    if primary is not None and primary_status != primary.get("snapshotId"):
        raise ValueError("Original primary source snapshot ID does not match retained B status.")
    if tnds is not None and tnds_status != tnds.get("snapshotId"):
        raise ValueError("Original TNDS source snapshot ID does not match retained B status.")
    if not primary_status or not tnds_status:
        raise ValueError("Original source snapshot IDs do not match the snapshots recorded in retained B status.")
    return {"primarySnapshotId": primary_status, "tndsSnapshotId": tnds_status}


def verify_embedded_source_producer(manifest: dict, label: str) -> dict:
    producer = manifest.get("producer") or {}
    expected = {"repository": REPOSITORY, "runId": SOURCE_RUN,
                "repositoryCommitSha": SOURCE_SHA, "ref": f"refs/heads/{SOURCE_BRANCH}"}
    actual = {key: str(producer.get(key, "")) for key in expected}
    if actual != expected:
        raise ValueError(f"{label} embedded source snapshot producer identity differs from its authenticated original producer run.")
    return producer


def verify_snapshot_timestamp(manifest: dict, label: str) -> str:
    value = str(manifest.get("createdAt", ""))
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError(f"{label} original snapshot has no valid creation timestamp.") from error
    if parsed.tzinfo is None:
        raise ValueError(f"{label} original snapshot creation timestamp has no timezone.")
    return value


def csv_rows(archive: zipfile.ZipFile, name: str) -> list[dict]:
    try:
        raw = archive.read(name)
    except KeyError:
        return []
    return list(csv.DictReader(io.TextIOWrapper(io.BytesIO(raw), encoding="utf-8-sig", newline="")))


def csv_select(archive: zipfile.ZipFile, name: str, predicate) -> list[dict]:
    try:
        stream = archive.open(name)
    except KeyError:
        return []
    with stream, io.TextIOWrapper(stream, encoding="utf-8-sig", newline="") as text_stream:
        return [row for row in csv.DictReader(text_stream) if predicate(row)]


def calendar_status_for_date(service_ids: list[str] | set[str], calendars: list[dict],
                             exceptions: list[dict], assessment_date: str) -> dict[str, bool]:
    target = date.fromisoformat(assessment_date)
    service_dates = {str(service_id): False for service_id in service_ids}
    for calendar in calendars:
        service_id = str(calendar.get("service_id", ""))
        if service_id not in service_dates:
            continue
        active = False
        try:
            start = date(int(calendar["start_date"][:4]), int(calendar["start_date"][4:6]), int(calendar["start_date"][6:8]))
            end = date(int(calendar["end_date"][:4]), int(calendar["end_date"][4:6]), int(calendar["end_date"][6:8]))
            active = start <= target <= end and calendar[target.strftime("%A").lower()] == "1"
        except (KeyError, ValueError):
            pass
        for exception in exceptions:
            if exception.get("service_id") == service_id and exception.get("date") == target.strftime("%Y%m%d"):
                active = exception.get("exception_type") == "1"
        service_dates[service_id] = active
    return service_dates


def gtfs_route_evidence(inner_zip: Path, route_number: str, stop_ids: set[str], assessment_date: str) -> dict:
    with zipfile.ZipFile(inner_zip) as archive:
        routes = [row for row in csv_rows(archive, "routes.txt")
                  if row.get("route_short_name", "").strip() == route_number
                  or row.get("route_long_name", "").strip() == route_number]
        route_ids = {row.get("route_id", "") for row in routes if row.get("route_id")}
        trips = csv_select(archive, "trips.txt", lambda row: row.get("route_id") in route_ids)
        trip_by_id = {row.get("trip_id"): row for row in trips if row.get("trip_id")}
        target_stop_rows = csv_select(archive, "stop_times.txt",
                                      lambda row: row.get("stop_id") in stop_ids and row.get("trip_id") in trip_by_id)
        selected_trip_ids = {row.get("trip_id") for row in target_stop_rows}
        selected_trips = [trip_by_id[key] for key in sorted(selected_trip_ids) if key in trip_by_id]
        selected_service_ids = {row.get("service_id") for row in selected_trips if row.get("service_id")}
        calendars = [row for row in csv_rows(archive, "calendar.txt") if row.get("service_id") in selected_service_ids]
        exceptions = [row for row in csv_rows(archive, "calendar_dates.txt") if row.get("service_id") in selected_service_ids]
        route_agency_ids = {str(row.get("agency_id", "")) for row in routes if row.get("agency_id")}
        agencies = [row for row in csv_rows(archive, "agency.txt")
                    if not route_agency_ids or str(row.get("agency_id", "")) in route_agency_ids]
        stop_rows = csv_select(archive, "stops.txt", lambda row: row.get("stop_id") in stop_ids)
        stop_times = csv_select(archive, "stop_times.txt", lambda row: row.get("trip_id") in selected_trip_ids)
        all_stop_names = {row.get("stop_id"): row.get("stop_name") for row in csv_rows(archive, "stops.txt") if row.get("stop_id")}

    service_dates = calendar_status_for_date(selected_service_ids, calendars, exceptions, assessment_date)
    return {
        "routeNumber": route_number, "rawRoutes": routes, "agencyRows": agencies,
        "matchedStopIds": sorted(stop_ids), "rawStopRows": stop_rows,
        "serviceIdsAtMatchedStops": sorted(selected_service_ids), "rawTripsAtMatchedStops": selected_trips,
        "orderedSourcePatterns": [
            {"tripId": trip_id, "routeId": trip_by_id.get(trip_id, {}).get("route_id"),
             "directionId": trip_by_id.get(trip_id, {}).get("direction_id"),
             "headsign": trip_by_id.get(trip_id, {}).get("trip_headsign"),
             "stops": [{**row, "stop_name": all_stop_names.get(row.get("stop_id"))}
                       for row in sorted((item for item in stop_times if item.get("trip_id") == trip_id),
                                         key=lambda item: int(item.get("stop_sequence", "0") or "0"))]}
            for trip_id in sorted(selected_trip_ids)
        ],
        "rawStopTimesAtMatchedStops": target_stop_rows, "rawCalendarRows": calendars,
        "rawCalendarDateExceptions": exceptions, "activeOnAssessmentDate": service_dates,
        "assessmentDate": assessment_date,
    }


def bods_evidence(primary_root: Path, primary_manifest: dict, assessment_date: str) -> dict:
    sources = {str(item.get("region")): item for item in primary_manifest.get("sources", []) if item.get("region")}
    evidence = {}
    for route, (region, stops) in GTFS_ROUTES.items():
        source = sources.get(region)
        if not source:
            raise ValueError(f"Verified primary source manifest does not contain BODS region {region}.")
        archive = (primary_root / source["path"]).resolve()
        if primary_root.resolve() not in archive.parents:
            raise ValueError("Primary source archive path escapes its verified root.")
        result = gtfs_route_evidence(archive, route, stops, assessment_date)
        result["sourceArchive"] = source["path"]
        result["sourceRegion"] = region
        result["sourceArchiveSha256"] = source["sha256"]
        result["sourceSnapshotId"] = primary_manifest["snapshotId"]
        route_agency_ids = {str(row.get("agency_id", "")) for row in result["rawRoutes"] if row.get("agency_id")}
        result["agencyRows"] = [row for row in result["agencyRows"] if not route_agency_ids or str(row.get("agency_id", "")) in route_agency_ids]
        evidence[route] = result
    return evidence


def tnds_route_evidence(tnds_root: Path, manifest: dict, output_dir: Path) -> dict:
    entry = next((item for item in manifest.get("sources", []) if str(item.get("region", "")).upper() == "SE"), None)
    if not entry:
        raise ValueError("Verified TNDS snapshot has no South East archive for the Pipers Lane source control.")
    inner = (tnds_root / entry["path"]).resolve()
    if tnds_root.resolve() not in inner.parents:
        raise ValueError("TNDS archive path escapes its verified root.")
    output_dir.mkdir(parents=True, exist_ok=True)
    matches, xml_inspected, xml_too_large, parse_errors = [], 0, [], []
    wanted = [value.encode("ascii") for value in sorted(PIPERS_STOPS)]
    raw_dir = output_dir / "tnds-route-230-original-xml"
    with zipfile.ZipFile(inner) as archive:
        for info in archive.infolist():
            if info.is_dir() or not info.filename.lower().endswith(".xml"):
                continue
            xml_inspected += 1
            if info.file_size > MAX_TNDS_XML_BYTES:
                xml_too_large.append({"member": info.filename, "bytes": info.file_size, "limitBytes": MAX_TNDS_XML_BYTES})
                continue
            with archive.open(info) as stream:
                data = stream.read(MAX_TNDS_XML_BYTES + 1)
            if len(data) > MAX_TNDS_XML_BYTES:
                xml_too_large.append({"member": info.filename, "bytes": info.file_size, "limitBytes": MAX_TNDS_XML_BYTES})
                continue
            lowered = data.lower()
            if not any(stop.lower() in lowered for stop in wanted) or b"230" not in lowered:
                continue
            temporary_xml = output_dir / "tnds-source-xml-inspection.xml"
            temporary_xml.write_bytes(data)
            command = ["node", str(ROOT / "tools/atlas-review/parse-au3-tnds-source-evidence.mjs"),
                       str(temporary_xml), info.filename, str(manifest.get("createdAt") or ""), *sorted(PIPERS_STOPS)]
            try:
                parsed = subprocess.run(command, cwd=ROOT, text=True, capture_output=True, timeout=90)
            finally:
                temporary_xml.unlink(missing_ok=True)
            if parsed.returncode:
                parse_errors.append({"member": info.filename, "error": parsed.stderr[-1000:]})
                continue
            try:
                result = json.loads(parsed.stdout)
            except json.JSONDecodeError as error:
                parse_errors.append({"member": info.filename, "error": f"parser returned invalid JSON: {error}"})
                continue
            services = result.get("services", [])
            if not services:
                continue
            raw_dir.mkdir(parents=True, exist_ok=True)
            raw_name = f"{len(matches) + 1:03d}-{sha256(data)[:16]}.xml.gz"
            with (raw_dir / raw_name).open("wb") as raw_file:
                raw_file.write(gzip.compress(data, mtime=0))
            matches.append({"archiveMember": info.filename, "xmlSha256": sha256(data), "xmlBytes": len(data),
                            "retainedOriginalXmlGzip": str(Path("tnds-route-230-original-xml") / raw_name).replace("\\", "/"),
                            "services": services})
    return {
        "routeNumber": "230", "region": "SE", "archivePath": entry["path"],
        "archiveSha256": entry["sha256"], "sourceSnapshotId": manifest["snapshotId"],
        "xmlMembersInspected": xml_inspected, "matchingSourceDocuments": len(matches),
        "matches": matches, "oversizedXmlMembers": xml_too_large, "parseErrors": parse_errors,
        "interpretation": "No matching route/stop document is a source absence only if the exact authenticated archive and all its XML members were scanned without parser or size-limit exclusions.",
    }


def persist(path: Path, report: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".part")
    temporary.write_text(json.dumps(report, ensure_ascii=False, sort_keys=True, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=("primary", "tnds"), required=True)
    parser.add_argument("--b-content", type=Path, required=True)
    parser.add_argument("--b-manifest", type=Path, required=True)
    parser.add_argument("--source-root", type=Path, required=True)
    parser.add_argument("--api-root", type=Path, required=True)
    parser.add_argument("--assessment-date", required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args()
    output = args.output_dir.resolve()
    output.mkdir(parents=True, exist_ok=True)
    report_path = output / "original-source-evidence.json"
    report = read_json(report_path) if report_path.exists() else {
        "schema": "atlas-au3-original-source-evidence-v1", "state": "IN_PROGRESS",
        "historicalOrDiagnosticOnly": True, "productionEligible": False,
        "assessmentDate": args.assessment_date, "controls": {}, "verifiedArtifacts": {},
    }
    report["state"] = "IN_PROGRESS"
    persist(report_path, report)
    try:
        date.fromisoformat(args.assessment_date)
        b = read_json(args.b_manifest)
        b["__contentRoot"] = str(args.b_content.resolve())
        check_b_lineage(args.b_manifest)
        expected = {**(PRIMARY if args.mode == "primary" else TNDS), "key": args.mode}
        api_identity = verify_api_identity(args.api_root, expected)
        artifact_record = {"id": expected["id"], "name": expected["name"], "digest": expected["digest"],
                           "producerRunId": SOURCE_RUN, "producerCommitSha": SOURCE_SHA,
                           "apiIdentity": api_identity}
        report["retainedB"] = {"producerRunId": str((b.get("producer") or {}).get("runId")),
                               "checkpointFingerprintSha256": b.get("fingerprintSha256")}
        b_content = args.b_content.resolve()
        b_status = read_json(b_content / "atlas/data/status/manifest.json")
        b_bus = read_json(b_content / "atlas/data/bus/manifest.json")
        b_tnds = read_json(b_content / "atlas/data/bus-tnds/manifest.json")
        report["retainedB"]["dataDates"] = {
            "candidateGeneratedAt": b_status.get("candidateGeneratedAt"),
            "bus": {key: b_bus.get(key) for key in ("schema", "snapshotDate", "generatedAt", "validFrom", "validTo", "refreshAfterDays")},
            "tnds": {key: b_tnds.get(key) for key in ("schema", "snapshotDate", "generatedAt", "validFrom", "validTo", "refreshAfterDays")},
        }
        report["verifiedArtifacts"][args.mode] = artifact_record
        persist(report_path, report)

        if args.mode == "primary":
            primary = load_and_verify(args.source_root)
            verify_snapshot_timestamp(primary, "Primary")
            producer = verify_embedded_source_producer(primary, "Primary")
            identities = snapshot_lineage(b, primary=primary)
            report["sourceSnapshots"] = {**report.get("sourceSnapshots", {}), **identities}
            report.setdefault("sourceProducers", {})["primary"] = primary.get("producer")
            report.setdefault("originalSnapshotMetadata", {})["primary"] = {
                "schema": primary.get("schema"), "state": primary.get("state"),
                "createdAt": primary.get("createdAt"), "verifiedAt": primary.get("verifiedAt"),
                "sourceCount": primary.get("sourceCount"), "sources": primary.get("sources"),
            }
            # Extract primary GTFS evidence; retain only matching source rows.
            report["controls"]["bods"] = bods_evidence(args.source_root.resolve(), primary, args.assessment_date)
            report["state"] = "PRIMARY_SOURCE_EVIDENCE_CAPTURED"
        else:
            tnds = load_and_verify_tnds_snapshot(args.source_root)
            verify_snapshot_timestamp(tnds, "TNDS")
            producer = verify_embedded_source_producer(tnds, "TNDS")
            identities = snapshot_lineage(b, tnds=tnds)
            report["sourceSnapshots"] = {**report.get("sourceSnapshots", {}), **identities}
            report.setdefault("sourceProducers", {})["tnds"] = tnds.get("producer")
            report.setdefault("originalSnapshotMetadata", {})["tnds"] = {
                "schema": tnds.get("schema"), "state": tnds.get("state"), "createdAt": tnds.get("createdAt"),
                "verifiedAt": tnds.get("verifiedAt"), "sourceCount": tnds.get("sourceCount"),
                "sources": tnds.get("sources"),
            }
            report["controls"]["tnds230"] = tnds_route_evidence(args.source_root.resolve(), tnds, output)
            scan = report["controls"]["tnds230"]
            report["state"] = "COMPLETE" if not scan["oversizedXmlMembers"] and not scan["parseErrors"] else "INCOMPLETE_SOURCE_SCAN"
        if set(report.get("verifiedArtifacts", {})) == {"primary", "tnds"} and report.get("state") == "COMPLETE":
            report["state"] = "COMPLETE"
        persist(report_path, report)
        return 0 if report["state"] not in {"FAILED", "INCOMPLETE_SOURCE_SCAN"} else 1
    except Exception as error:  # retain partial, truthful evidence on all failures
        report["state"] = "FAILED"
        report["failure"] = {"type": type(error).__name__, "message": str(error)[:1600]}
        persist(report_path, report)
        raise


if __name__ == "__main__":
    raise SystemExit(main())

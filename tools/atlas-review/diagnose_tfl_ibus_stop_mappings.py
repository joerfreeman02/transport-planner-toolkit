#!/usr/bin/env python3
"""Read-only, review-only audit of official TfL patterns and stop identifiers."""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import importlib.util
import json
import shutil
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

BUILDER_PATH = Path(__file__).with_name("build-tfl-ibus-operator-index.py")
SPEC = importlib.util.spec_from_file_location("atlas_tfl_ibus_builder", BUILDER_PATH)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("Unable to load the shared TfL iBus source reader.")
BUILDER = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = BUILDER
SPEC.loader.exec_module(BUILDER)


def unresolved_mapping_records(references: list[dict], stop_records: dict[str, list[dict]]) -> list[dict]:
    """Classify referenced stop indices with no usable NaPTAN mapping."""
    gaps = []
    for reference in references:
        stop_idx = reference.get("stopPointIdx")
        rows = stop_records.get(str(stop_idx), []) if stop_idx is not None else []
        mapped = sorted({str(row["naptanCode"]) for row in rows if row.get("naptanCode")})
        missing_codes = any(not row.get("naptanCode") for row in rows)
        if len(mapped) == 1 and not missing_codes:
            continue
        if not rows:
            status = "no-Stop_Point-record"
        elif not mapped:
            status = "Stop_Point-record-has-no-NaPTAN_Code"
        elif len(mapped) > 1:
            status = "ambiguous-multiple-NaPTAN-codes"
        else:
            status = "duplicate-Stop_Point-records-inconsistent"
        gaps.append({
            **reference,
            "mappingStatus": status,
            "matchingStopPointRecords": len(rows),
            "matchingStopPointEvidence": rows,
        })
    return gaps


def classify_patterns(patterns: list[dict], references: list[dict], stop_records: dict[str, list[dict]]) -> list[dict]:
    """Preserve every ordered reference and classify mapping without creating a serving index."""
    by_pattern: dict[tuple[str, str], list[dict]] = {}
    for ref in references:
        key = (str(ref.get("contractLineNo") or ""), str(ref["patternIdx"]))
        by_pattern.setdefault(key, []).append(ref)
    pattern_counts: dict[tuple[str, str], int] = {}
    for pattern in patterns:
        key = (str(pattern.get("contractLineNo") or ""), str(pattern["patternIdx"]))
        pattern_counts[key] = pattern_counts.get(key, 0) + 1
    result = []
    for pattern in patterns:
        key = (str(pattern.get("contractLineNo") or ""), str(pattern["patternIdx"]))
        duplicate_identity = pattern_counts[key] > 1
        refs = sorted(by_pattern.get(key, []), key=lambda row: (int(row.get("sequenceNo") or 0), str(row.get("stopPointIdx"))))
        ordered = []
        for ref in refs:
            rows = stop_records.get(str(ref.get("stopPointIdx")), [])
            codes = sorted({str(row["naptanCode"]) for row in rows if row.get("naptanCode")})
            unresolved = unresolved_mapping_records([ref], stop_records)
            ordered.append({
                **ref,
                "mappingStatus": "mapped" if not unresolved else unresolved[0]["mappingStatus"],
                "mappedNaPTANCodes": codes,
                "matchingStopPointRecords": rows,
            })
        unresolved = [row for row in ordered if row["mappingStatus"] != "mapped"]
        result.append({
            **pattern,
            "orderedStopReferences": ordered,
            "orderedReferenceCount": len(ordered),
            "unresolvedReferenceCount": len(unresolved),
            "duplicatePatternIdentity": duplicate_identity,
            "mappingState": "AMBIGUOUS_DUPLICATE_PATTERN_IDENTITY" if duplicate_identity else ("COMPLETE" if ordered and not unresolved else ("INCOMPLETE" if ordered else "NO_STOP_REFERENCES")),
            "safeForOperatorIndex": bool(ordered) and not unresolved and not duplicate_identity,
            "plannerEligible": False,
        })
    return result


STOP_POINT_FIELDS = (
    "Stop_Code_LBSL", "Stop_Area", "Stop_Name", "Location_Easting", "Location_Northing",
    "Location_Latitude", "Location_Longitude", "Point_Letter", "NaPTAN_Code", "SMS_Code",
    "Borough_Code", "Heading", "Stop_Type", "Street_Name", "Post_Code", "Towards",
)


def run(assessment_date: dt.date, cache_dir: Path, *, source=None, source_validity: dict | None = None) -> dict:
    source = source or BUILDER.Source(cache_dir)
    if source_validity is None:
        metadata_path, _ = source.get("Base_Version.xml", public_root=True, refresh=True)
        metadata_root = ET.parse(metadata_path).getroot()
        version = BUILDER.child_text(metadata_root, "Base_Version")
        valid_from = BUILDER.child_text(metadata_root, "Valid_From")
        valid_to = BUILDER.child_text(metadata_root, "Valid_To")
    else:
        version = source_validity.get("baseVersion")
        valid_from = source_validity.get("validFrom")
        valid_to = source_validity.get("validTo")
    if not version or not valid_from or not valid_to:
        raise ValueError("Official Base_Version.xml is missing version validity metadata.")
    start, end = dt.datetime.fromisoformat(valid_from), dt.datetime.fromisoformat(valid_to)
    date_start = dt.datetime.combine(assessment_date, dt.time.min)
    if not (start <= date_start < end):
        raise ValueError(f"Assessment date is outside Base_Version {version} validity.")
    objects = source.list_version_objects(version)
    objects_by_key = {item["key"]: item for item in objects}
    prefix = f"Base_Version_{version}/"
    source_objects: dict[str, dict] = {}

    with BUILDER.read_archive(source, prefix + f"Line_{version}.zip", objects_by_key, source_objects) as archive:
        line_root = BUILDER.parse_xml_entry(archive, BUILDER.zip_entry_by_name(archive, "Line_"), version, "Line")
        lines, service_lines = BUILDER.collect_line_records(line_root, version, set(), all_service_lines=True)
    contracts: dict[str, list[str]] = {}
    for line in lines:
        contracts.setdefault(line["contractLineNo"], []).append(line["serviceLineNo"])

    stop_records: dict[str, list[dict]] = {}
    with BUILDER.read_archive(source, prefix + f"Stop_Point_{version}.zip", objects_by_key, source_objects) as archive:
        root = BUILDER.parse_xml_entry(archive, BUILDER.zip_entry_by_name(archive, "Stop_Point_"), version, "Stop_Point")
        for record in root.iter():
            if BUILDER.local_name(record.tag) != "Stop_Point":
                continue
            stop_idx = record.get("aStop_Point_Idx")
            if not stop_idx:
                continue
            item = {
                "stopPointIdx": stop_idx,
                "baseVersion": record.get("Base_Version"),
                "attributes": dict(sorted(record.attrib.items())),
                "sourceFields": {field: BUILDER.child_text(record, field) for field in STOP_POINT_FIELDS},
                "naptanCode": BUILDER.child_text(record, "NaPTAN_Code"),
                "smsCode": BUILDER.child_text(record, "SMS_Code"),
                "stopCodeLbsl": BUILDER.child_text(record, "Stop_Code_LBSL"),
            }
            stop_records.setdefault(stop_idx, []).append(item)

    references: list[dict] = []
    productive_references: list[dict] = []
    productive_pattern_count = 0
    all_patterns: list[dict] = []
    for contract_line in sorted(contracts):
        key = prefix + f"Pattern_data_{contract_line}_{version}.zip"
        with BUILDER.read_archive(source, key, objects_by_key, source_objects) as archive:
            pattern_root = BUILDER.parse_xml_entry(archive, BUILDER.zip_entry_by_name(archive, "Pattern_"), version, "Pattern")
            stop_root = BUILDER.parse_xml_entry(archive, BUILDER.zip_entry_by_name(archive, "Stop_In_Pattern_"), version, "Stop_In_Pattern")
            for pattern in pattern_root.iter():
                if (BUILDER.local_name(pattern.tag) != "Pattern" or pattern.get("aContract_Line_No") != contract_line):
                    continue
                pattern_id = pattern.get("aPattern_Idx")
                if not pattern_id:
                    raise ValueError("Official Pattern is missing Pattern_Idx.")
                pattern_type = BUILDER.child_text(pattern, "Type")
                if pattern_type == "1":
                    productive_pattern_count += 1
                all_patterns.append({
                    "patternIdx": pattern_id,
                    "contractLineNo": contract_line,
                    "serviceLineNos": sorted(set(contracts[contract_line]), key=lambda value: (value.casefold(), value)),
                    "direction": BUILDER.child_text(pattern, "Direction"),
                    "patternType": pattern_type,
                    "inService": pattern_type == "1",
                    "sourceBaseVersion": version,
                })
                rows = [item for item in stop_root.iter() if BUILDER.local_name(item.tag) == "Stop_In_Pattern" and item.get("aPattern_Idx") == pattern_id]
                rows.sort(key=lambda item: int(BUILDER.child_text(item, "Sequence_No") or "0"))
                for item in rows:
                    stop_idx = item.get("aStop_Point_Idx")
                    reference = {
                        "patternIdx": pattern_id,
                        "contractLineNo": contract_line,
                        "serviceLineNos": sorted(set(contracts[contract_line]), key=lambda value: (value.casefold(), value)),
                        "sequenceNo": BUILDER.child_text(item, "Sequence_No"),
                        "stopPointIdx": stop_idx,
                        "destinationIdx": item.get("aDestination_Idx"),
                        "timingPointCode": BUILDER.child_text(item, "Timing_Point_Code"),
                        "patternType": pattern_type,
                    }
                    references.append(reference)
                    if pattern_type == "1":
                        productive_references.append(reference)

    gaps = unresolved_mapping_records(references, stop_records)
    productive_gaps = unresolved_mapping_records(productive_references, stop_records)
    classified_patterns = classify_patterns(all_patterns, references, stop_records)
    unsafe_productive_patterns = [item for item in classified_patterns if item["inService"] and not item["safeForOperatorIndex"]]
    affected = [item for item in classified_patterns if item["unresolvedReferenceCount"]]
    stop_records_with_missing_codes = [row for rows in stop_records.values() for row in rows if not row.get("naptanCode")]
    candidate_sms_codes = sorted({row["smsCode"] for row in stop_records_with_missing_codes if row.get("smsCode")})
    candidate_sms_matches = []
    for code in candidate_sms_codes:
        matching_rows = [
            {"stopPointIdx": idx, "naptanCode": row.get("naptanCode"), "stopCodeLbsl": row.get("stopCodeLbsl"), "stopName": row.get("sourceFields", {}).get("Stop_Name")}
            for idx, rows in stop_records.items() for row in rows
            if code in {row.get("naptanCode"), row.get("smsCode")}
        ]
        candidate_sms_matches.append({"smsCode": code, "matchingOfficialStopPoints": matching_rows})
    return {
        "schema": "atlas-tfl-ibus-source-quality-review-v2",
        "assessmentDate": assessment_date.isoformat(),
        "baseVersion": version,
        "validFrom": valid_from,
        "validTo": valid_to,
        "completeOfficialServiceLineCount": len(service_lines),
        "contractLineCount": len(contracts),
        "productivePatternCount": productive_pattern_count,
        "allPatternCount": len(classified_patterns),
        "inServicePatternCount": sum(1 for item in classified_patterns if item["inService"]),
        "outOfServicePatternCount": sum(1 for item in classified_patterns if not item["inService"]),
        "productiveStopReferenceCount": len(productive_references),
        "allPatternStopReferenceCount": len(references),
        "unresolvedStopReferenceCount": len(gaps),
        "unresolvedProductiveStopReferenceCount": len(productive_gaps),
        "incompleteProductivePatternCount": len(unsafe_productive_patterns),
        "unresolvedStopPointIdCount": len({str(item.get("stopPointIdx")) for item in gaps}),
        "unresolvedPatternCount": len({(item.get("contractLineNo"), item["patternIdx"]) for item in gaps}),
        "unresolvedStopReferences": gaps[:100],
        "patterns": classified_patterns,
        "affectedPatterns": affected[:100],
        "unaffectedInServicePatternCount": sum(1 for item in classified_patterns if item["inService"] and item["mappingState"] == "COMPLETE"),
        "affectedInServicePatternCount": sum(1 for item in affected if item["inService"]),
        "stopPointRecordsMissingNaPTANCode": stop_records_with_missing_codes,
        "exactSmsCodeCrossReferences": candidate_sms_matches,
        "stopIdentifierPolicy": "NaPTAN_Code is the only identifier emitted as a mapped identifier. SMS_Code, Stop_Code_LBSL, names and coordinates are preserved as evidence and never substituted or used for inferred joins.",
        "operatorConclusionPolicy": "This diagnostic is review-only and never asserts an operator conclusion. Affected pattern evidence is preserved in full; only complete patterns are marked safeForOperatorIndex, and no index is produced by this diagnostic.",
        "sourceObjects": source_objects,
        "downloadedObjectCount": len(source.downloaded_objects),
        "downloadedBytes": sum(item["bytes"] for item in source.downloaded_objects),
        "sourceContractResult": "COMPLETE" if not unsafe_productive_patterns else "INCOMPLETE_UNRESOLVED_PATTERN_EVIDENCE",
        "allPatternSourceContractResult": "COMPLETE" if all(item["safeForOperatorIndex"] for item in classified_patterns) else "INCOMPLETE_PATTERN_EVIDENCE",
        "runtimeUse": "NONE_REVIEW_ONLY",
        "plannerEligible": False,
        "publicationEligible": False,
        "productionEligible": False,
        "builderBehavior": "The production index builder remains fail-closed; this diagnostic preserves every ordered pattern reference without inventing IDs or dropping stops.",
    }


def write_evidence_bundle(cache_dir: Path, report: dict, destination: Path) -> None:
    """Preserve every raw network object inspected alongside the report."""
    if destination.exists():
        raise FileExistsError(f"Refusing to replace existing source-evidence directory: {destination}")
    destination.mkdir(parents=True)
    for key in report["sourceObjects"]:
        source_path = BUILDER.Source(cache_dir).local_path(key)
        if not source_path.is_file():
            raise ValueError(f"Raw source evidence is missing from the verified cache: {key}")
        target = destination / "raw" / Path(*key.split("/"))
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source_path, target)
    payload = json.dumps(report, ensure_ascii=False, sort_keys=True, indent=2) + "\n"
    (destination / "source-quality-review.json").write_text(payload, encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assessment-date", required=True)
    parser.add_argument("--cache-dir", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--evidence-bundle", type=Path, help="Optional directory for raw source objects plus the review report.")
    args = parser.parse_args()
    report = run(dt.date.fromisoformat(args.assessment_date), args.cache_dir)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(report, ensure_ascii=False, sort_keys=True, indent=2) + "\n"
    args.output.write_text(payload, encoding="utf-8")
    if args.evidence_bundle:
        write_evidence_bundle(args.cache_dir, report, args.evidence_bundle)
    report["reportSha256"] = hashlib.sha256(payload.encode("utf-8")).hexdigest()
    print(json.dumps({key: report[key] for key in (
        "assessmentDate", "baseVersion", "validFrom", "validTo",
        "completeOfficialServiceLineCount", "productivePatternCount",
        "productiveStopReferenceCount", "unresolvedStopReferenceCount",
        "unresolvedStopPointIdCount", "unresolvedPatternCount",
        "unresolvedStopReferences", "affectedPatterns", "unaffectedInServicePatternCount",
        "unresolvedProductiveStopReferenceCount", "incompleteProductivePatternCount", "allPatternSourceContractResult",
        "affectedInServicePatternCount", "stopPointRecordsMissingNaPTANCode",
        "exactSmsCodeCrossReferences", "sourceObjects", "downloadedObjectCount",
        "downloadedBytes", "sourceContractResult", "reportSha256",
    )}, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

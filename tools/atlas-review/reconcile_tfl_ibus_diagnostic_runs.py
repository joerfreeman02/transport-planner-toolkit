#!/usr/bin/env python3
"""Recompute legacy and current TfL iBus stop diagnostics over one retained source bundle."""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import importlib.util
import json
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("atlas_tfl_ibus_diagnostic", HERE / "diagnose_tfl_ibus_stop_mappings.py")
DIAGNOSTIC = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = DIAGNOSTIC
SPEC.loader.exec_module(DIAGNOSTIC)
BUILDER = DIAGNOSTIC.BUILDER


class RetainedSource:
    """Source adapter that can read only byte-for-byte verified retained objects."""
    def __init__(self, raw_root: Path, objects: dict):
        self.raw_root = raw_root
        self.objects = objects
        self.downloaded_objects = []
        self.cache_hits = []
        self.listing_requests = 0

    def local_path(self, key: str) -> Path:
        return self.raw_root / Path(*key.split("/"))

    def get(self, key: str, *, public_root=False, metadata=None, refresh=False):
        path = self.local_path(key)
        if not path.is_file():
            raise FileNotFoundError(f"Retained TfL object is absent: {key}")
        record = self.objects.get(key) or metadata or {}
        if record:
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            expected_size = record.get("bytes", record.get("size"))
            if expected_size is not None and path.stat().st_size != int(expected_size):
                raise ValueError(f"Retained TfL object differs from the checkpoint identity: {key}")
            if record.get("sha256") and digest != record["sha256"]:
                raise ValueError(f"Retained TfL object differs from the checkpoint identity: {key}")
        self.cache_hits.append({"key": key, "bytes": path.stat().st_size})
        return path, True

    def list_version_objects(self, version: str) -> list[dict]:
        prefix = f"Base_Version_{version}/"
        return [{"key": key, "size": item["bytes"], "etag": item.get("etag")}
                for key, item in self.objects.items() if key.startswith(prefix)]


def legacy_gaps(references: list[dict], stop_records: dict[str, list[dict]]) -> list[dict]:
    gaps = []
    for reference in references:
        rows = stop_records.get(str(reference.get("stopPointIdx")), [])
        mapped = {row.get("naptanCode") for row in rows if row.get("naptanCode")}
        if mapped:
            continue
        gaps.append({**reference, "mappingStatus": "no-Stop_Point-record" if not rows else "Stop_Point-record-has-no-NaPTAN_Code",
                     "matchingStopPointRecords": len(rows)})
    return gaps


def run_comparison(bundle: Path, assessment_date: dt.date) -> dict:
    raw = bundle / "raw"
    retained_report = json.loads((bundle / "source-quality-review.json").read_text(encoding="utf-8"))
    source_objects = retained_report.get("sourceObjects")
    if not isinstance(source_objects, dict) or not source_objects:
        raise ValueError("Retained review report has no complete source-object inventory.")
    source = RetainedSource(raw, source_objects)
    recomputed = DIAGNOSTIC.run(assessment_date, raw.parent, source=source, source_validity=retained_report)

    # Reparse the same verified raw archives with the pre-C1 productive-only rule.
    version = recomputed["baseVersion"]
    prefix = f"Base_Version_{version}/"
    objects = source.list_version_objects(version)
    by_key = {item["key"]: item for item in objects}
    line_key = prefix + f"Line_{version}.zip"
    with zipfile.ZipFile(source.local_path(line_key)) as archive:
        root = BUILDER.parse_xml_entry(archive, BUILDER.zip_entry_by_name(archive, "Line_"), version, "Line")
        lines, service_lines = BUILDER.collect_line_records(root, version, set(), all_service_lines=True)
    contracts: dict[str, list[str]] = {}
    for line in lines:
        contracts.setdefault(line["contractLineNo"], []).append(line["serviceLineNo"])

    stop_records: dict[str, list[dict]] = {}
    stop_key = prefix + f"Stop_Point_{version}.zip"
    with zipfile.ZipFile(source.local_path(stop_key)) as archive:
        root = BUILDER.parse_xml_entry(archive, BUILDER.zip_entry_by_name(archive, "Stop_Point_"), version, "Stop_Point")
        for row in root.iter():
            if BUILDER.local_name(row.tag) == "Stop_Point" and row.get("aStop_Point_Idx"):
                stop_records.setdefault(row.get("aStop_Point_Idx"), []).append({"naptanCode": BUILDER.child_text(row, "NaPTAN_Code"),
                                                                                "attributes": dict(sorted(row.attrib.items())),
                                                                                "fields": {field: BUILDER.child_text(row, field) for field in DIAGNOSTIC.STOP_POINT_FIELDS}})

    patterns, all_references, productive_references = [], [], []
    for contract in sorted(contracts):
        key = prefix + f"Pattern_data_{contract}_{version}.zip"
        with zipfile.ZipFile(source.local_path(key)) as archive:
            pattern_root = BUILDER.parse_xml_entry(archive, BUILDER.zip_entry_by_name(archive, "Pattern_"), version, "Pattern")
            stop_root = BUILDER.parse_xml_entry(archive, BUILDER.zip_entry_by_name(archive, "Stop_In_Pattern_"), version, "Stop_In_Pattern")
            for pattern in pattern_root.iter():
                if BUILDER.local_name(pattern.tag) != "Pattern" or pattern.get("aContract_Line_No") != contract:
                    continue
                pattern_id = pattern.get("aPattern_Idx")
                pattern_type = BUILDER.child_text(pattern, "Type")
                pattern_row = {"patternIdx": pattern_id, "contractLineNo": contract,
                               "serviceLineNos": sorted(set(contracts[contract]), key=lambda v: (v.casefold(), v)),
                               "direction": BUILDER.child_text(pattern, "Direction"), "patternType": pattern_type,
                               "inService": pattern_type == "1", "sourceBaseVersion": version}
                patterns.append(pattern_row)
                rows = [item for item in stop_root.iter() if BUILDER.local_name(item.tag) == "Stop_In_Pattern" and item.get("aPattern_Idx") == pattern_id]
                rows.sort(key=lambda item: int(BUILDER.child_text(item, "Sequence_No") or "0"))
                for row in rows:
                    ref = {"patternIdx": pattern_id, "contractLineNo": contract,
                           "serviceLineNos": pattern_row["serviceLineNos"],
                           "sequenceNo": BUILDER.child_text(row, "Sequence_No"),
                           "stopPointIdx": row.get("aStop_Point_Idx"),
                           "destinationIdx": row.get("aDestination_Idx"),
                           "timingPointCode": BUILDER.child_text(row, "Timing_Point_Code"),
                           "patternType": pattern_type}
                    all_references.append(ref)
                    if pattern_type == "1":
                        productive_references.append(ref)

    old_gaps = legacy_gaps(productive_references, stop_records)
    revised_gaps = DIAGNOSTIC.unresolved_mapping_records(all_references, stop_records)
    productive_gaps = DIAGNOSTIC.unresolved_mapping_records(productive_references, stop_records)
    checked_objects = {}
    for key, declared in source_objects.items():
        payload = (raw / Path(*key.split("/"))).read_bytes()
        actual = {"bytes": len(payload), "sha256": hashlib.sha256(payload).hexdigest()}
        if actual != {"bytes": int(declared["bytes"]), "sha256": declared["sha256"]}:
            raise ValueError(f"Raw source differs from the retained report identity: {key}")
        checked_objects[key] = actual

    historical_expected = {
        f"Base_Version_{version}/Pattern_data_166_{version}.zip": "ec0c9536c2225dc179af1302bd5d5d3db46d4005dc2176c86fbc3fabb7e7c1e2",
        f"Base_Version_{version}/Stop_Point_{version}.zip": "f548fc97783ef62878288d791c6960e80267ad1ea92c640b0920e50e1da4d82b",
    }
    for key, expected_hash in historical_expected.items():
        if checked_objects.get(key, {}).get("sha256") != expected_hash:
            raise ValueError(f"Retained source bytes do not match the Friday AU-3 evidence identity for {key}.")

    def target_evidence(line: str, pattern: str, sequence: str, stop_idx: str) -> dict:
        pattern_candidates = [item for item in productive_references if item["patternIdx"] == pattern]
        exact_candidates = [item for item in pattern_candidates if item["sequenceNo"] == sequence and item["stopPointIdx"] == stop_idx]
        reference = next((item for item in exact_candidates if item["contractLineNo"] == line or line in item.get("serviceLineNos", [])),
                         exact_candidates[0] if exact_candidates else None)
        retained_patterns = [item for item in retained_report.get("patterns", []) if str(item.get("patternIdx")) == pattern]
        retained_refs = [ref for item in retained_patterns for ref in item.get("orderedStopReferences", [])]
        if reference is None:
            return {"requestedLineIdentity": line, "status": "NO_MATCHING_PATTERN_SEQUENCE_STOP_IN_RETAINED_RAW",
                    "retainedRawProductivePatternCandidates": pattern_candidates,
                    "retainedReportPatternCandidates": retained_patterns,
                    "retainedReportMatchingSequenceOrStop": [item for item in retained_refs if str(item.get("sequenceNo")) == sequence or str(item.get("stopPointIdx")) == stop_idx],
                    "matchingStopPointRows": stop_records.get(stop_idx, [])}
        def same_identity(item: dict) -> bool:
            return (str(item.get("contractLineNo")) == str(reference.get("contractLineNo")) and str(item.get("patternIdx")) == pattern
                    and str(item.get("sequenceNo")) == sequence and str(item.get("stopPointIdx")) == stop_idx)
        matched_line = reference["contractLineNo"] == line or line in reference.get("serviceLineNos", [])
        return {"requestedLineIdentity":line,"status":"MATCHED_EXPECTED_LINE_AND_SEQUENCE" if matched_line else "MATCHED_PATTERN_SEQUENCE_STOP_BUT_LINE_IDENTITY_DIFFERS",
                "matchedLineIdentity":{"contractLineNo":reference.get("contractLineNo"),"serviceLineNos":reference.get("serviceLineNos")},
                "reference": reference, "matchingStopPointRows": stop_records.get(stop_idx, []),
                "legacyClassifiedUnresolved": any(same_identity(item) for item in old_gaps),
                "revisedClassifiedUnresolved": any(same_identity(item) for item in productive_gaps),
                "retainedReportMatchingReferences": [item for item in retained_refs if str(item.get("sequenceNo")) == sequence and str(item.get("stopPointIdx")) == stop_idx]}

    return {
        "schema": "atlas-tfl-ibus-same-source-diagnostic-reconciliation-v1",
        "sourceIdentity": {"baseVersion": version, "sourceObjects": checked_objects,
                           "fridayHistorical166AndStopPointHashesVerified": historical_expected,
                           "bundleReportSha256": hashlib.sha256((bundle / "source-quality-review.json").read_bytes()).hexdigest()},
        "sameSourceRecalculation": {"legacyProductiveOnly": {"serviceLineCount": len(service_lines), "contractLineCount": len(contracts),
                                    "productivePatternCount": sum(1 for item in patterns if item["inService"]),
                                    "productiveStopReferenceCount": len(productive_references),
                                    "unresolvedReferenceCount": len(old_gaps),
                                    "unresolvedPatternCount": len({item["patternIdx"] for item in old_gaps})},
                                    "currentAllPatternReview": {"serviceLineCount": recomputed["completeOfficialServiceLineCount"],
                                    "contractLineCount": recomputed["contractLineCount"], "productivePatternCount": recomputed["productivePatternCount"],
                                    "allPatternCount": recomputed["allPatternCount"], "productiveStopReferenceCount": recomputed["productiveStopReferenceCount"],
                                    "allPatternStopReferenceCount": recomputed["allPatternStopReferenceCount"],
                                    "unresolvedAllReferenceCount": len(revised_gaps), "unresolvedProductiveReferenceCount": len(productive_gaps),
                                    "incompleteProductivePatternCount": recomputed["incompleteProductivePatternCount"]},
                                    "retainedCurrentReportCounts": {key: retained_report.get(key) for key in (
                                        "completeOfficialServiceLineCount", "contractLineCount", "productivePatternCount", "allPatternCount",
                                        "productiveStopReferenceCount", "allPatternStopReferenceCount", "unresolvedStopReferenceCount",
                                        "unresolvedProductiveStopReferenceCount", "incompleteProductivePatternCount")}},
        "targets": {"line166_pattern5329_sequence52_stop25963": target_evidence("166", "5329", "52", "25963"),
                    "line110_pattern1056_sequence1_stop20019": target_evidence("110", "1056", "1", "20019")},
        "classificationExplanation": "The legacy diagnostic counts only productive patterns and treats any usable NaPTAN among duplicate Stop_Point rows as mapped. The current diagnostic preserves all patterns and requires exactly one distinct usable NaPTAN with no unmapped duplicate row. This report recomputes both rules over the same hash-verified retained source objects.",
        "runtimeUse": "NONE_REVIEW_ONLY", "plannerEligible": False, "publicationEligible": False, "productionEligible": False,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence-bundle", type=Path, required=True)
    parser.add_argument("--assessment-date", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    result = run_comparison(args.evidence_bundle, dt.date.fromisoformat(args.assessment_date))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, sort_keys=True, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"baseVersion": result["sourceIdentity"]["baseVersion"], "sourceObjectCount": len(result["sourceIdentity"]["sourceObjects"]),
                      "legacy": result["sameSourceRecalculation"]["legacyProductiveOnly"],
                      "current": result["sameSourceRecalculation"]["currentAllPatternReview"], "output": str(args.output)}, sort_keys=True))


if __name__ == "__main__":
    main()

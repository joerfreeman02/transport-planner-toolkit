"""Fail-closed production eligibility requires exact-run and complete source evidence."""
import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from finalize_candidate_eligibility import finalize

COMMIT = "b" * 40
RUN = "888"
GENERATED = "2026-11-27T09:00:00Z"
RELEASE = {"version": "2.0.0-beta.1", "build": "ATLAS-2.0.0-beta.1-20261025"}
BODS = ["east_anglia", "east_midlands", "london", "north_east", "north_west", "south_east", "south_west", "west_midlands", "yorkshire"]
TNDS = ["EA", "EM", "NE", "NW", "SE", "SW", "WM", "Y"]


def write_json(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, sort_keys=True) + "\n", encoding="utf-8")


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class CandidateEligibilityTests(unittest.TestCase):
    def make_candidate(self, root: Path, *, diagnostic=False):
        site = root / "site"
        status_path = site / "atlas/data/status/manifest.json"
        bus_path = site / "atlas/data/bus/manifest.json"
        tnds_path = site / "atlas/data/bus-tnds/manifest.json"
        nptg_path = site / "atlas/data/nptg/manifest.json"
        ibus_path = site / "atlas/data/tfl-ibus/manifest.json"
        release_path = site / "atlas/config/atlas-release.json"
        eligible = not diagnostic
        common_source = {"identity": "fixture-source", "sourceHash": "a" * 64, "checkedAt": GENERATED, "outcome": "VALID"}
        status = {
            "schema": "atlas-bus-refresh-status-v1", "status": "validated", "validation": "passed",
            "candidateGeneratedAt": GENERATED, "repositoryCommit": COMMIT, "workflowRun": RUN,
            "version": RELEASE["version"], "build": RELEASE["build"], "diagnosticOnly": diagnostic,
            "reviewOnly": False, "productionEligible": eligible, "publicationEligible": eligible,
            "plannerEligible": None,
            "sources": {name: {**common_source, "regionsChecked": BODS if name == "bods" else TNDS if name == "tnds" else []}
                        for name in ("naptan", "bods", "tnds", "nptg")},
        }
        write_json(release_path, RELEASE)
        write_json(status_path, status)
        nptg_source_hash = "c" * 64
        write_json(bus_path, {"schema": "atlas-prepared-bus-data-v2", "generatedAt": GENERATED,
                              "sources": {"bods": {"regions": [{"region": x} for x in BODS]},
                                          "nptg": {"sha256": nptg_source_hash, "sourceHash": nptg_source_hash}}})
        write_json(tnds_path, {"generatedAt": GENERATED, "regions": TNDS})
        locality_path = site / "atlas/data/nptg/localities/E00.json"
        locality_payload = {"schema": "atlas-prepared-nptg-localities-v1", "localities": [{"id": f"nptg:E{i:03d}"} for i in range(4)]}
        write_json(locality_path, locality_payload)
        write_json(nptg_path, {
            "schema": "atlas-prepared-nptg-v1", "baseVersion": "fixture-v1", "publicationVersion": "fixture-v1",
            "generatedAt": GENERATED, "source": {"sha256": nptg_source_hash}, "localityShardKeyLength": 3,
            "localityShards": {"E00": "localities/E00.json"},
            "shards": {"E00": {"path": "localities/E00.json", "bytes": locality_path.stat().st_size, "sha256": sha(locality_path)}},
            "counts": {"localities": 4, "districts": 1},
        })
        status["sources"]["nptg"]["sourceHash"] = nptg_source_hash
        write_json(status_path, status)
        index_rel = "2026-11-27/operator-index.json"
        write_json(site / "atlas/data/tfl-ibus" / index_rel, {
            "schema": "tfl-ibus-operator-index-v1", "baseVersion": "20261127", "validFrom": "2026-11-26T00:00:00", "validTo": "2026-12-22T00:00:00",
            "assessmentDate": "2026-11-27", "serviceLines": [{"id": "1"}], "patterns": [{"orderedStopPointIds": ["490000001A"]}],
            "source": {"serviceLineSelection": {"selectionMode": "all-official-Service_Line_No"}, "scheduleArchiveCount": 1},
        })
        index_path = site / "atlas/data/tfl-ibus" / index_rel
        write_json(ibus_path, {"schema": "tfl-ibus-operator-index-manifest-v1", "indexPath": index_rel,
                               "indexSha256": sha(index_path), "baseVersion": "20261127",
                               "validFrom": "2026-11-26T00:00:00", "validTo": "2026-12-22T00:00:00"})
        validation = root / "validation.json"
        identity = {"repositoryCommit": COMMIT, "workflowRun": RUN, "candidateGeneratedAt": GENERATED, "release": RELEASE,
                    "busManifestSha256": sha(bus_path), "tndsManifestSha256": sha(tnds_path), "statusManifestSha256": sha(status_path)}
        write_json(validation, {"candidateIdentity": identity, "naptanStopCount": 1000, "bodsServiceCount": 1000,
                                "tndsServiceCount": 100, "stopIds": 1000})
        run_evidence = root / "github-evidence.json"
        write_json(run_evidence, {"schema": "atlas-github-deterministic-run-evidence-v1", "state": "passed",
                                  "repository": "joerfreeman02/transport-planner-toolkit", "runId": RUN, "runAttempt": "1", "workflowId": "42", "event": "schedule",
                                  "commitSha": COMMIT, "ref": "refs/heads/main", "workflowId": "42", "jobId": "123",
                                  "stepName": "Run deterministic ATLAS checks", "stepStatus": "completed",
                                  "stepConclusion": "success", "testLogSha256": "d" * 64})
        measurement = root / "measurement.json"
        write_json(measurement, {"bus": {"fitsSafeLimit": True, "projectedBlueGreenFitsSafeLimit": True},
                                 "tnds": {"coverage": "complete-national-region-set", "fitsSafeLimit": True, "projectedBlueGreenFitsSafeLimit": True},
                                 "nptg": {"fileCount": 1}, "combinedBusAndNptg": {"fitsSafeLimit": True},
                                 "tflIbus": {"fileCount": 1, "fitsSafeLimit": True},
                                 "proposedPublication": {"bankRootCount": 5, "allRootsFitSafeLimit": True,
                                                        "roots": [{"id": f"A{i}", "fit": True} for i in range(1, 6)]},
                                 "maximumBusNptgIbusFileBytes": 100, "gitBlobLimitBytes": 95 * 1024 * 1024})
        return site, validation, run_evidence, measurement

    def test_exact_run_and_all_mandatory_sources_are_required_for_promotion(self):
        with tempfile.TemporaryDirectory() as temporary:
            site, validation, run_evidence, measurement = self.make_candidate(Path(temporary))
            evidence = finalize(site, validation, run_evidence, measurement)
            status = json.loads((site / "atlas/data/status/manifest.json").read_text())
            self.assertTrue(status["plannerEligible"])
            self.assertEqual(evidence["state"], "passed")
            self.assertEqual(set(evidence["checks"]), {"sourceAndStructuralValidation", "deterministicAtlasSuite", "boundedPublicationCapacity", "mandatorySourceCoverageAndValidity", "optionalEnrichment"})

    def test_review_only_candidate_never_becomes_eligible(self):
        with tempfile.TemporaryDirectory() as temporary:
            site, validation, run_evidence, measurement = self.make_candidate(Path(temporary), diagnostic=True)
            with self.assertRaisesRegex(ValueError, "Diagnostic, review-only"):
                finalize(site, validation, run_evidence, measurement)
            status = json.loads((site / "atlas/data/status/manifest.json").read_text())
            self.assertIsNone(status["plannerEligible"])

    def test_github_proof_must_match_exact_candidate(self):
        with tempfile.TemporaryDirectory() as temporary:
            site, validation, run_evidence, measurement = self.make_candidate(Path(temporary))
            evidence = json.loads(run_evidence.read_text()); evidence["commitSha"] = "c" * 40
            write_json(run_evidence, evidence)
            with self.assertRaisesRegex(ValueError, "GitHub deterministic-run evidence"):
                finalize(site, validation, run_evidence, measurement)

    def test_nptg_capacity_remains_mandatory(self):
        with tempfile.TemporaryDirectory() as temporary:
            site, validation, run_evidence, measurement = self.make_candidate(Path(temporary))
            report = json.loads(measurement.read_text()); report.pop("nptg"); write_json(measurement, report)
            with self.assertRaisesRegex(ValueError, "capacity evidence"):
                finalize(site, validation, run_evidence, measurement)
            self.assertIsNone(json.loads((site / "atlas/data/status/manifest.json").read_text())["plannerEligible"])

    def test_omitted_ibus_is_recorded_as_optional_and_does_not_require_capacity(self):
        with tempfile.TemporaryDirectory() as temporary:
            site, validation, run_evidence, measurement = self.make_candidate(Path(temporary))
            import shutil
            shutil.rmtree(site / "atlas/data/tfl-ibus")
            report = json.loads(measurement.read_text()); report.pop("tflIbus"); write_json(measurement, report)
            evidence = finalize(site, validation, run_evidence, measurement)
            self.assertEqual(evidence["checks"]["optionalEnrichment"]["tflIbus"]["state"], "unavailable")

    def test_available_ibus_still_requires_capacity_evidence(self):
        with tempfile.TemporaryDirectory() as temporary:
            site, validation, run_evidence, measurement = self.make_candidate(Path(temporary))
            report = json.loads(measurement.read_text()); report.pop("tflIbus"); write_json(measurement, report)
            with self.assertRaisesRegex(ValueError, "capacity evidence"):
                finalize(site, validation, run_evidence, measurement)

    def test_nptg_source_and_locality_shard_identity_must_match(self):
        with tempfile.TemporaryDirectory() as temporary:
            site, validation, run_evidence, measurement = self.make_candidate(Path(temporary))
            nptg_path = site / "atlas/data/nptg/manifest.json"
            manifest = json.loads(nptg_path.read_text())
            manifest["source"]["sha256"] = "e" * 64
            write_json(nptg_path, manifest)
            with self.assertRaisesRegex(ValueError, "source hash does not match"):
                finalize(site, validation, run_evidence, measurement)

        with tempfile.TemporaryDirectory() as temporary:
            site, validation, run_evidence, measurement = self.make_candidate(Path(temporary))
            shard = site / "atlas/data/nptg/localities/E00.json"
            shard.write_text("{}")
            with self.assertRaisesRegex(ValueError, "failed its size or hash check"):
                finalize(site, validation, run_evidence, measurement)

    def test_incomplete_ibus_mapping_cannot_be_promoted(self):
        with tempfile.TemporaryDirectory() as temporary:
            site, validation, run_evidence, measurement = self.make_candidate(Path(temporary))
            manifest = json.loads((site / "atlas/data/tfl-ibus/manifest.json").read_text())
            index = site / "atlas/data/tfl-ibus" / manifest["indexPath"]
            content = json.loads(index.read_text()); content["patterns"][0]["orderedStopPointIds"] = []
            write_json(index, content); manifest["indexSha256"] = sha(index); write_json(site / "atlas/data/tfl-ibus/manifest.json", manifest)
            with self.assertRaisesRegex(ValueError, "mapping-completeness"):
                finalize(site, validation, run_evidence, measurement)


if __name__ == "__main__":
    unittest.main()

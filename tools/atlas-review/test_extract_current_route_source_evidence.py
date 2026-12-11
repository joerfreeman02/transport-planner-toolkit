import sys
import json
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from extract_current_route_source_evidence import extract, normalize_verified_producer
from optional_ibus_source_evidence import calendar_status_for_date


REPOSITORY = "joerfreeman02/transport-planner-toolkit"
REPOSITORY_ID = "1300541428"
RUN_ID = "48523279592"
COMMIT = "88deffb3cdfa505f3fdef43e69431789a3cccf9b"
REF = "refs/heads/codex/atlas-auto-updater-au3-c3-20261130"
IDENTITY_BINDING = "embedded run/commit matched to authenticated GitHub Actions artifact envelope"


def verified_lineage(repository=REPOSITORY, run_id=RUN_ID, commit=COMMIT, ref=REF,
                     snapshot_id="snapshot-primary", binding=IDENTITY_BINDING):
    return {
        "schema": "atlas-sprint14-embedded-source-lineage-v1",
        "snapshots": {
            "primary": {
                "snapshotId": snapshot_id,
                "producer": {
                    "repository": repository,
                    "repositoryId": REPOSITORY_ID,
                    "runId": run_id,
                    "commitSha": commit,
                    "ref": ref,
                    "identityBinding": binding,
                    "embeddedRepositoryAndRef": "derived from authenticated artifact envelope",
                },
            },
        },
    }


class VerifiedLegacySourceLineageTests(unittest.TestCase):
    def setUp(self):
        self.manifest = {
            "snapshotId": "snapshot-primary",
            "producer": {"runId": RUN_ID, "repositoryCommitSha": COMMIT},
        }

    def test_authenticated_envelope_supplies_only_omitted_legacy_repository_and_ref(self):
        actual = normalize_verified_producer(
            self.manifest, "Primary", REPOSITORY, RUN_ID, COMMIT, REF,
            verified_lineage(),
        )
        self.assertEqual(actual["repository"], REPOSITORY)
        self.assertEqual(actual["ref"], REF)
        self.assertEqual(actual["repositoryId"], REPOSITORY_ID)
        self.assertEqual(actual["runId"], RUN_ID)

    def test_complete_embedded_identity_still_passes_without_fallback(self):
        manifest = {
            **self.manifest,
            "producer": {"repository": REPOSITORY, "runId": RUN_ID, "repositoryCommitSha": COMMIT, "ref": REF},
        }
        self.assertEqual(
            normalize_verified_producer(manifest, "Primary", REPOSITORY, RUN_ID, COMMIT, REF)["ref"],
            REF,
        )

    def test_explicit_conflicts_and_missing_provenance_fail_closed(self):
        for field, value in (("repository", "untrusted/repo"), ("ref", "refs/heads/other"), ("runId", "1"), ("repositoryCommitSha", "0" * 40)):
            with self.subTest(field=field):
                conflict = {**self.manifest, "producer": {**self.manifest["producer"], field: value}}
                with self.assertRaises(ValueError):
                    normalize_verified_producer(conflict, "Primary", REPOSITORY, RUN_ID, COMMIT, REF, verified_lineage())
        for field in ("runId", "repositoryCommitSha"):
            with self.subTest(missing=field):
                missing = {**self.manifest, "producer": {k: v for k, v in self.manifest["producer"].items() if k != field}}
                with self.assertRaises(ValueError):
                    normalize_verified_producer(missing, "Primary", REPOSITORY, RUN_ID, COMMIT, REF, verified_lineage())

    def test_wrong_snapshot_or_envelope_identity_fails_closed(self):
        for lineage in (
            verified_lineage(snapshot_id="another-snapshot"),
            verified_lineage(repository="untrusted/repo"),
            verified_lineage(run_id="1"),
            verified_lineage(commit="0" * 40),
            verified_lineage(ref="refs/heads/other"),
            verified_lineage(binding="unverified"),
        ):
            with self.subTest(lineage=lineage):
                with self.assertRaises(ValueError):
                    normalize_verified_producer(self.manifest, "Primary", REPOSITORY, RUN_ID, COMMIT, REF, lineage)

    def test_legacy_metadata_is_not_accepted_without_authenticated_envelope(self):
        with self.assertRaises(ValueError):
            normalize_verified_producer(self.manifest, "Primary", REPOSITORY, RUN_ID, COMMIT, REF)


class SourceExtractionRetentionTests(unittest.TestCase):
    def test_one_route_extractor_failure_does_not_discard_independent_route_evidence(self):
        producer = {"repository": REPOSITORY, "runId": RUN_ID,
                    "repositoryCommitSha": COMMIT, "ref": REF}
        primary = {"snapshotId": "primary-snapshot", "createdAt": "2026-12-10T00:00:00Z",
                   "sourceCount": 1, "producer": producer, "sources": []}
        tnds = {"snapshotId": "tnds-snapshot", "createdAt": "2026-12-10T00:00:00Z",
                "sourceCount": 1, "producer": producer, "sources": []}
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            with patch("extract_current_route_source_evidence.load_and_verify", return_value=primary), \
                 patch("extract_current_route_source_evidence.load_and_verify_tnds_snapshot", return_value=tnds), \
                 patch("extract_current_route_source_evidence.verify_snapshot_timestamp"), \
                 patch("extract_current_route_source_evidence.bods_evidence", return_value={"657": {"rawRoutes": [{"route_short_name": "657"}], "orderedSourcePatterns": [{"tripId": "fixture"}], "serviceIdsAtMatchedStops": ["weekday"], "rawCalendarRows": [{"service_id": "weekday", "start_date": "20261210", "end_date": "20270910", "monday": "1", "tuesday": "1", "wednesday": "1", "thursday": "1", "friday": "1", "saturday": "0", "sunday": "0"}], "rawCalendarDateExceptions": [{"service_id": "weekday", "date": "20261130", "exception_type": "2"}], "activeOnAssessmentDate": {"weekday": True}}}) as gtfs_evidence, \
                 patch("extract_current_route_source_evidence.tnds_route_evidence", side_effect=ValueError("fixture parser failure")):
                report = extract(root, root, "2026-12-11", root / "out", REPOSITORY,
                                 RUN_ID, COMMIT, REF, demo_assessment_date="2026-12-14")
            retained = json.loads((root / "out/current-route-source-evidence.json").read_text(encoding="utf-8"))
        self.assertEqual(gtfs_evidence.call_count, 1)
        self.assertEqual(report["controls"]["route657"]["orderedSourcePatterns"][0]["tripId"], "fixture")
        self.assertEqual(retained["controls"]["route657"]["activeOnAssessmentDateByDate"], {
            "2026-12-11": {"weekday": True}, "2026-12-14": {"weekday": True},
            "2026-11-30": {"weekday": False}})
        self.assertEqual(retained["controls"]["route657"]["historicalReferenceDate"], "2026-11-30")
        self.assertEqual(retained["controls"]["route657"]["rawCalendarDateExceptions"], [
            {"service_id": "weekday", "date": "20261130", "exception_type": "2"}])
        self.assertIn("fixture parser failure", retained["controls"]["route230"]["extractionError"])
        self.assertEqual(retained["controls"]["route657"]["rawRoutes"][0]["route_short_name"], "657")
        self.assertIn("route230", retained["extractionErrors"])

    def test_calendar_evidence_applies_date_exceptions_and_validity_without_reparsing(self):
        calendar = [{"service_id": "svc", "start_date": "20261210", "end_date": "20270910",
                     "monday": "1", "tuesday": "1", "wednesday": "1", "thursday": "1",
                     "friday": "1", "saturday": "0", "sunday": "0"}]
        exceptions = [{"service_id": "svc", "date": "20261130", "exception_type": "2"}]
        self.assertEqual(calendar_status_for_date(["svc"], calendar, exceptions, "2026-12-11"), {"svc": True})
        self.assertEqual(calendar_status_for_date(["svc"], calendar, exceptions, "2026-12-14"), {"svc": True})
        self.assertEqual(calendar_status_for_date(["svc"], calendar, exceptions, "2026-11-30"), {"svc": False})


if __name__ == "__main__":
    unittest.main()

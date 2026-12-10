"""Behavioural fixture tests for compact original-source extraction only.

These fixtures prove extractor behaviour, not national source findings or hosted
candidate qualification.
"""
from __future__ import annotations

import gzip
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

import optional_ibus_source_evidence as evidence


class SourceEvidenceExtractionTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="atlas-original-source-evidence-")
        self.root = Path(self.temporary.name)

    def tearDown(self):
        self.temporary.cleanup()

    def test_primary_gtfs_extractor_retains_selected_route_stops_patterns_and_calendar(self):
        archive_path = self.root / "south-east.zip"
        tables = {
            "routes.txt": "route_id,agency_id,route_short_name,route_long_name\nR230,A1,230,Route 230\nOTHER,A1,99,Other\n",
            "agency.txt": "agency_id,agency_name\nA1,Fixture Operator\nA2,Unrelated\n",
            "trips.txt": "route_id,service_id,trip_id,direction_id,trip_headsign\nR230,S-WD,T1,0,Leighton Buzzard\nR230,S-WE,T2,0,Leighton Buzzard\n",
            "stops.txt": "stop_id,stop_name\n021013517,Pipers Lane\n021028151,Church Road\nUPSTREAM,Upstream stop\n",
            "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:00:00,08:00:00,021013517,1\nT1,08:05:00,08:05:00,UPSTREAM,2\nT1,08:10:00,08:10:00,021028151,3\nT2,09:00:00,09:00:00,021013517,1\n",
            "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nS-WD,1,1,1,1,1,0,0,20261201,20261231\nS-WE,0,0,0,0,0,1,0,20261201,20261231\n",
            "calendar_dates.txt": "service_id,date,exception_type\nS-WD,20261209,2\nS-WE,20261209,1\n",
        }
        with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for name, content in tables.items():
                archive.writestr(name, content)
        result = evidence.gtfs_route_evidence(archive_path, "230", evidence.PIPERS_STOPS, "2026-12-09")
        self.assertEqual(result["rawRoutes"][0]["agency_id"], "A1")
        self.assertEqual(result["agencyRows"], [{"agency_id": "A1", "agency_name": "Fixture Operator"}])
        self.assertEqual(result["activeOnAssessmentDate"], {"S-WD": False, "S-WE": True})
        first_pattern = next(row for row in result["orderedSourcePatterns"] if row["tripId"] == "T1")
        self.assertEqual([row["stop_id"] for row in first_pattern["stops"]], ["021013517", "UPSTREAM", "021028151"])
        self.assertEqual(len(result["rawStopTimesAtMatchedStops"]), 3)

    def test_tnds_extractor_uses_actual_parser_and_retains_matched_original_xml(self):
        xml = ("<TransXChange SchemaVersion=\"2.5\"><Operators><Operator id=\"OP1\"><TradingName>Fixture Operator</TradingName></Operator></Operators>"
               "<Services><Service><ServiceCode>230-1</ServiceCode><LineName>230</LineName><OperatingPeriod><StartDate>2026-01-01</StartDate><EndDate>2027-12-31</EndDate></OperatingPeriod>"
               "<StandardService><Origin>Pipers Lane</Origin><Destination>Leighton Buzzard</Destination><JourneyPattern id=\"JP1\"><Direction>outbound</Direction><DestinationDisplay>Leighton Buzzard</DestinationDisplay><JourneyPatternSectionRefs>SEC1</JourneyPatternSectionRefs></JourneyPattern></StandardService><OperatingProfile><MondayToFriday>true</MondayToFriday></OperatingProfile></Service></Services>"
               "<StopPoints><AnnotatedStopPointRef><StopPointRef>021013517</StopPointRef><CommonName>Pipers Lane</CommonName></AnnotatedStopPointRef><AnnotatedStopPointRef><StopPointRef>021028151</StopPointRef><CommonName>Hillcrest Park</CommonName></AnnotatedStopPointRef></StopPoints>"
               "<JourneyPatternSections><JourneyPatternSection id=\"SEC1\"><JourneyPatternTimingLink><From><StopPointRef>021013517</StopPointRef></From><To><StopPointRef>021028151</StopPointRef></To><RunTime>PT5M</RunTime></JourneyPatternTimingLink></JourneyPatternSection></JourneyPatternSections>"
               "<VehicleJourneys><VehicleJourney><VehicleJourneyCode>J1</VehicleJourneyCode><JourneyPatternRef>JP1</JourneyPatternRef><DepartureTime>08:00:00</DepartureTime><OperatingProfile><MondayToFriday>true</MondayToFriday></OperatingProfile></VehicleJourney></VehicleJourneys></TransXChange>")
        root = self.root / "tnds"
        (root / "sources").mkdir(parents=True)
        archive_path = root / "sources/SE.zip"
        with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("routes/route-230.xml", xml)
            archive.writestr("routes/unrelated.xml", "<TransXChange SchemaVersion=\"2.5\"><Services/></TransXChange>")
        output = self.root / "retained"
        manifest = {"createdAt": "2026-12-09T12:00:00Z", "snapshotId": "fixture-snapshot",
                    "sources": [{"region": "SE", "path": "sources/SE.zip", "sha256": "fixture-hash"}]}
        result = evidence.tnds_route_evidence(root, manifest, output)
        self.assertEqual(result["matchingSourceDocuments"], 1)
        self.assertEqual(result["oversizedXmlMembers"], [])
        self.assertEqual(result["parseErrors"], [])
        match = result["matches"][0]
        self.assertEqual(match["services"][0]["routeNumber"], "230")
        retained = output / match["retainedOriginalXmlGzip"]
        self.assertEqual(gzip.decompress(retained.read_bytes()).decode("utf-8"), xml)

    def test_b_checkpoint_lineage_fails_closed_on_any_source_artifact_change(self):
        manifest_path = self.root / "checkpoint.json"
        expected = {
            "schema": "atlas-au3-c1-checkpoint-v1", "stage": "B_NATIONAL_PREPARED",
            "inputs": [
                {"artifactId": "15189771956", "artifactDigest": evidence.PRIMARY["digest"], "name": "primary-source", "producerRunId": evidence.SOURCE_RUN},
                {"artifactId": "15191935225", "artifactDigest": evidence.TNDS["digest"], "name": "tnds-source", "producerRunId": evidence.SOURCE_RUN},
            ],
        }
        manifest_path.write_text(json.dumps(expected), encoding="utf-8")
        self.assertEqual(evidence.check_b_lineage(manifest_path)["stage"], "B_NATIONAL_PREPARED")
        expected["inputs"][0]["artifactDigest"] = "sha256:" + "0" * 64
        manifest_path.write_text(json.dumps(expected), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "lineage"):
            evidence.check_b_lineage(manifest_path)

    def test_embedded_manifest_producer_is_bound_to_original_repository_branch_run_and_commit(self):
        producer = {"repository": evidence.REPOSITORY, "runId": evidence.SOURCE_RUN,
                    "repositoryCommitSha": evidence.SOURCE_SHA,
                    "ref": f"refs/heads/{evidence.SOURCE_BRANCH}"}
        self.assertEqual(evidence.verify_embedded_source_producer({"producer": producer}, "fixture"), producer)
        producer["repositoryCommitSha"] = "0" * 40
        with self.assertRaisesRegex(ValueError, "producer identity"):
            evidence.verify_embedded_source_producer({"producer": producer}, "fixture")


if __name__ == "__main__":
    unittest.main()

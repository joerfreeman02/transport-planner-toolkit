#!/usr/bin/env python3
"""Focused circular-identity regressions for the prepared BODS/GTFS builder."""

from __future__ import annotations

import importlib.util
import gzip
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
import xml.etree.ElementTree as ET
from datetime import date, timedelta
from pathlib import Path


BUILDER_PATH = Path(__file__).with_name("build_static_index.py")
sys.path.insert(0, str(BUILDER_PATH.parent))
SPEC = importlib.util.spec_from_file_location("atlas_build_static_index", BUILDER_PATH)
BUILDER = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(BUILDER)
V2_PATH = Path(__file__).with_name("prepared_data_v2.py")
V2_SPEC = importlib.util.spec_from_file_location("atlas_prepared_data_v2", V2_PATH)
V2 = importlib.util.module_from_spec(V2_SPEC)
assert V2_SPEC and V2_SPEC.loader
sys.modules[V2_SPEC.name] = V2
V2_SPEC.loader.exec_module(V2)
FIXTURES = Path(__file__).parents[2] / "tests" / "fixtures" / "atlas-bus-data-v2"
PIPERS_PATTERN = [
    "021024595", "021013509", "021013508", "021013510", "021013512", "021013513", "021013515", "021013516",
    "021028151", "021013517", "021013518", "021013534", "021013537", "021013540", "021013541", "210021400211",
    "021012009", "021012007", "02900202", "02901244", "02901616", "02903800", "02903622", "02900043",
    "02903722", "02903032", "02903034", "02903037", "02903006", "02903038", "02903040", "02903047",
    "021028168", "021024595",
]


def build_pipers_prepared_record() -> dict:
    """Build a bounded Pipers-shaped prepared shard record through production GTFS preparation."""
    naptan_stops = {}
    atco = {}
    stops_csv = ["stop_id,stop_code,stop_name"]
    for stop_id in PIPERS_PATTERN:
        name = "Lyons Community Centre" if stop_id == "021024595" else ("Woodside Road" if stop_id == "021013518" else stop_id)
        stops_csv.append(f"{stop_id},{stop_id},{name}")
        atco[stop_id] = stop_id
        naptan_stops[stop_id] = {"id": stop_id, "name": name, "locality": "Caddington", "routes": set(), "timetableCallEligible": True}

    with tempfile.TemporaryDirectory(dir=Path(__file__).parents[2]) as temporary:
        archive_path = Path(temporary) / "south-east.zip"
        with zipfile.ZipFile(archive_path, "w") as archive:
            archive.writestr("agency.txt", "agency_id,agency_name\npipers-agency,Centrebus\n")
            archive.writestr("routes.txt", "route_id,route_short_name,route_type,agency_id\n118723,230,3,pipers-agency\n")
            archive.writestr("stops.txt", "\n".join(stops_csv) + "\n")
            archive.writestr("calendar.txt", "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\npipers-weekday,1,1,1,1,1,0,0,20260831,20270731\n")
            trips_csv = ["route_id,service_id,trip_id,direction_id,trip_headsign"]
            stop_times_csv = ["trip_id,arrival_time,departure_time,stop_id,stop_sequence"]
            for trip_index in range(15):
                trip_id = f"pipers-230-loop-{trip_index:02d}"
                trips_csv.append(f"118723,pipers-weekday,{trip_id},0,Caddington Woods Lyons Community Centre")
                for sequence, stop_id in enumerate(PIPERS_PATTERN, start=1):
                    minute = 6 * 60 + 1 + trip_index * 60 + sequence - 1
                    hhmm = f"{minute // 60:02d}:{minute % 60:02d}:00"
                    stop_times_csv.append(f"{trip_id},{hhmm},{hhmm},{stop_id},{sequence}")
            archive.writestr("trips.txt", "\n".join(trips_csv) + "\n")
            archive.writestr("stop_times.txt", "\n".join(stop_times_csv) + "\n")

        dates = BUILDER.representative_dates(date(2026, 9, 7))
        _, by_area, _ = BUILDER.process_region(archive_path, dates, naptan_stops, {"atco": atco, "naptan": {}}, 5, preserve_planner_evidence=True)
        return next(record for record in by_area["02101"] if record["routeNumber"] == "230")


class CircularIdentityTests(unittest.TestCase):
    def test_snapshot_week_preserves_service_before_calendar_exclusions(self):
        dates = BUILDER.representative_dates(date(2026, 12, 15), snapshot_week=True)
        self.assertEqual(dates["monday"], date(2026, 12, 14))
        self.assertEqual(dates["wednesday"], date(2026, 12, 16))
        calendar = {day: "1" if index < 5 else "0" for index, day in enumerate(BUILDER.DAYS)}
        calendar.update(start_date="20261212", end_date="20270912")
        exclusions = {date(2026, 12, 21) + timedelta(days=i): 2 for i in range(7)}
        self.assertEqual(BUILDER.active_days(calendar, exclusions, dates), list(BUILDER.DAYS[:5]))
        self.assertEqual(BUILDER.active_days(calendar, exclusions, BUILDER.representative_dates(date(2026, 12, 15))), [])

    def test_pipers_bods_prepared_pattern_fixture_is_emitted_by_production_gtfs_builder(self):
        fixture_path = Path(__file__).parents[2] / "tests" / "atlas" / "fixtures" / "pipers-bods-prepared-service.json"
        prepared = json.loads(fixture_path.read_text(encoding="utf-8"))
        self.assertEqual(prepared, build_pipers_prepared_record())
        self.assertEqual(prepared["routeNumber"], "230")
        self.assertEqual(prepared["operator"], "Centrebus")
        self.assertEqual(prepared["circularPatternStopIds"], PIPERS_PATTERN)
        self.assertEqual(prepared["circularPatternStopIds"][0], prepared["circularPatternStopIds"][-1])
        self.assertNotIn("routePatternStopIds", prepared, "the test consumes the existing BODS prepared-field contract")

    def test_authoritative_bus_types_separate_domain_from_call_expectation(self):
        for code in ("BCT", "BCS", "BCQ", "BST", "BCE", "BCP"):
            self.assertTrue(V2.stop_type_semantics(code)["busDomainEligible"], code)
        for code in ("BCT", "BCS", "BCQ"):
            self.assertTrue(V2.stop_type_semantics(code)["timetableCallEligible"], code)
        for code in ("BCE", "BST"):
            semantics = V2.stop_type_semantics(code)
            self.assertFalse(semantics["timetableCallEligible"], code)
            self.assertEqual(semantics["timetableCallExpectation"], "not_expected")
        self.assertEqual(V2.stop_type_semantics("BCP")["timetableCallExpectation"], "context_dependent")
        self.assertIsNone(V2.stop_type_semantics("BCP")["timetableCallEligible"])

    def test_non_call_bus_access_point_is_not_added_to_prepared_service_calls(self):
        rows = [
            {"stop_sequence": "1", "stop_id": "origin", "departure_time": "08:00:00"},
            {"stop_sequence": "2", "stop_id": "entrance", "departure_time": "08:05:00"},
            {"stop_sequence": "3", "stop_id": "destination", "departure_time": "08:10:00"},
        ]
        gtfs_stops = {key: {"stop_name": key} for key in ("origin", "entrance", "destination")}
        stops = {
            "ORIGIN": {"id": "ORIGIN", "name": "Origin", "locality": "Fixture", "routes": set(), "timetableCallEligible": True},
            "ENTRANCE": {"id": "ENTRANCE", "name": "Station entrance", "locality": "Fixture", "routes": set(), "timetableCallEligible": False},
            "DESTINATION": {"id": "DESTINATION", "name": "Destination", "locality": "Fixture", "routes": set(), "timetableCallEligible": True},
        }
        services = {}
        BUILDER.process_trip("fixture", rows, {"route_id": "r", "direction_id": "0", "active_days": ["monday"], "trip_headsign": "Destination"}, {}, {"r": {"route_short_name": "1", "route_type": "3"}}, gtfs_stops, {}, {}, stops, {"atco": {"origin": "ORIGIN", "entrance": "ENTRANCE", "destination": "DESTINATION"}, "naptan": {}}, services)
        self.assertTrue(services)
        self.assertNotIn("ENTRANCE", next(iter(services.values()))["stopSchedules"])

    def test_bus_station_grouping_retains_non_call_access_member(self):
        xml = '''<NaPTAN SchemaVersion="2.1"><StopPoints>
          <StopPoint><AtcoCode>0590BCE01L</AtcoCode><CommonName>Queensgate Bus Stn</CommonName><StopType>BCE</StopType><StopAreaRef>0590B0001</StopAreaRef><Location><Latitude>52.5700</Latitude><Longitude>-0.2500</Longitude></Location></StopPoint>
          <StopPoint><AtcoCode>0590BCS01L</AtcoCode><CommonName>Queensgate Bus Stn</CommonName><StopType>BCS</StopType><StopAreaRef>0590B0001</StopAreaRef><Location><Latitude>52.5701</Latitude><Longitude>-0.2500</Longitude></Location></StopPoint>
        </StopPoints><StopAreas><StopArea><StopAreaCode>0590B0001</StopAreaCode><Name>Queensgate Bus Station</Name><StopAreaType>GBCS</StopAreaType><StopPointRef>0590BCE01L</StopPointRef><StopPointRef>0590BCS01L</StopPointRef></StopArea></StopAreas></NaPTAN>'''
        root = Path(__file__).parents[2] / "tmp" / "bus-domain-grouping-test"
        root.mkdir(parents=True, exist_ok=True)
        path = root / "naptan.xml"
        try:
            path.write_text(xml, encoding="utf-8")
            parsed = V2.parse_naptan_xml(path)
        finally:
            path.unlink(missing_ok=True)
            root.rmdir()
        group = parsed.groups["naptan:0590B0001"]
        self.assertEqual(group["memberStopPointIds"], ["0590BCE01L", "0590BCS01L"])
        self.assertFalse(parsed.stops["0590BCE01L"]["timetableCallEligible"])

    def test_endpoint_evidence_keeps_exact_identity_and_source_metadata(self):
        identifiers = {"atco": {"ATCO-1": "ATCO-1", "atco-1": "ATCO-1"}, "naptan": {"naptan-code-1": "ATCO-1"}}
        stop = {
            "id": "ATCO-1", "naptanCode": "naptan-code-1", "name": "Bus Station",
            "indicator": "Stop C", "stopType": "BCS", "busStopType": "MKD",
            "status": "active", "transportMode": "bus", "busPreparedEligible": True,
            "nptgLocalityCode": "E-WAL", "nptgLocality": {"code": "E-WAL", "name": "Waltham Cross"},
            "parentLocalityId": "nptg:E-WAL-P", "parentLocalityEvidence": {"id": "nptg:E-WAL-P", "name": "Broxbourne"},
            "logicalGroupRefs": [{"id": "naptan:GA", "status": "active"}],
        }
        evidence = BUILDER.endpoint_evidence(
            [{
                "gtfs_stop_id": "ATCO-1", "gtfs_stop_code": "naptan-code-1", "gtfs_stop_name": "Bus Station",
                "match_method": "gtfs-stop-id-equals-atco-code", "resolved_stop": stop,
            }, {
                "gtfs_stop_id": "ATCO-2", "gtfs_stop_code": "naptan-code-2", "gtfs_stop_name": "Town End",
                "match_method": "unresolved", "resolved_stop": None,
            }],
            0,
            {"naptan:GA": {"id": "naptan:GA", "name": "Bus Station", "type": "GBCS", "status": "active", "provenance": {"source": "NaPTAN"}}},
            {"route_id": "r1", "trip_id": "t1", "trip_headsign": "Waltham Cross"},
            {"route_short_name": "13", "route_long_name": "Hertford - Waltham Cross", "route_desc": "Fixture route"},
            "east_anglia",
        )
        self.assertEqual(BUILDER.resolve_exact_gtfs_stop("ATCO-1", {"stop_code": "wrong"}, identifiers), ("ATCO-1", "gtfs-stop-id-equals-atco-code"))
        self.assertEqual(BUILDER.resolve_exact_gtfs_stop("unknown", {"stop_code": "naptan-code-1"}, identifiers), ("ATCO-1", "gtfs-stop-code-equals-naptan-code"))
        self.assertEqual(BUILDER.resolve_exact_gtfs_stop("unknown", {"stop_code": "unknown"}, identifiers), (None, "unresolved"))
        self.assertEqual(evidence["rawGtfsStopId"], "ATCO-1")
        self.assertEqual(evidence["rawGtfsStopCode"], "naptan-code-1")
        self.assertEqual(evidence["rawGtfsStopName"], "Bus Station")
        self.assertEqual(evidence["nptgLocalityCode"], "E-WAL")
        self.assertEqual(evidence["nptgLocalityName"], "Waltham Cross")
        self.assertEqual(evidence["parentLocalityName"], "Broxbourne")
        self.assertEqual(evidence["stopAreas"][0]["id"], "naptan:GA")
        self.assertEqual(evidence["provenance"]["tripHeadsign"], "Waltham Cross")
        self.assertEqual(evidence["provenance"]["routeLongName"], "Hertford - Waltham Cross")
        self.assertEqual(evidence["provenance"]["routeDescription"], "Fixture route")

    def build_record(
        self,
        *,
        route_id: str,
        first_name: str,
        last_name: str,
        first_locality: str,
        last_locality: str,
        first_id: str | None,
        last_id: str | None,
        include_intermediate: bool = False,
    ) -> dict:
        first_gtfs = f"{route_id}-first"
        last_gtfs = f"{route_id}-last"
        middle_gtfs = f"{route_id}-middle"
        gtfs_stops = {
            first_gtfs: {"stop_name": first_name},
            last_gtfs: {"stop_name": last_name},
        }
        rows = [
            {"stop_sequence": "1", "stop_id": first_gtfs, "departure_time": "08:00:00"},
            {"stop_sequence": "2", "stop_id": last_gtfs, "departure_time": "08:10:00"},
        ]
        identifiers = {"atco": {}, "naptan": {}}
        naptan_stops = {}
        if include_intermediate:
            gtfs_stops[middle_gtfs] = {"stop_name": "Intermediate stop"}
            rows = [
                {"stop_sequence": "1", "stop_id": first_gtfs, "departure_time": "08:00:00"},
                {"stop_sequence": "2", "stop_id": middle_gtfs, "departure_time": "08:05:00"},
                {"stop_sequence": "3", "stop_id": last_gtfs, "departure_time": "08:10:00"},
            ]
            identifiers["atco"][middle_gtfs] = f"{route_id}-middle-id"
            naptan_stops[f"{route_id}-middle-id"] = {
                "id": f"{route_id}-middle-id", "name": "Intermediate stop", "locality": "Middle", "routes": set()
            }
        for gtfs_id, stop_id, name, locality in (
            (first_gtfs, first_id, first_name, first_locality),
            (last_gtfs, last_id, last_name, last_locality),
        ):
            if stop_id:
                identifiers["atco"][gtfs_id] = stop_id
                naptan_stops[stop_id] = {"id": stop_id, "name": name, "locality": locality, "routes": set()}
        services = {}
        BUILDER.process_trip(
            "fixture",
            rows,
            {"route_id": route_id, "direction_id": "outbound", "service_id": "weekday", "active_days": ["monday"], "trip_headsign": last_name},
            {"agency": "Fixture operator"},
            {route_id: {"route_short_name": route_id, "route_type": "3", "agency_id": "agency"}},
            gtfs_stops,
            {"weekday": {"start_date": "20260901", "end_date": "20260930"}},
            {},
            naptan_stops,
            identifiers,
            services,
        )
        return next(iter(services.values()))

    def test_identifier_namespace_collision_cannot_mislabel_a_naptan_match(self):
        identifiers = {
            "atco": {"ATCO-A": "ATCO-A", "atco-a": "ATCO-A"},
            "naptan": {"shared-code": "NAPTAN-B"},
        }
        self.assertEqual(BUILDER.resolve_exact_gtfs_stop("not-an-atco", {"stop_code": "shared-code"}, identifiers), ("NAPTAN-B", "gtfs-stop-code-equals-naptan-code"))
        self.assertEqual(BUILDER.resolve_exact_gtfs_stop("shared-code", {"stop_code": "not-used"}, {"atco": {"shared-code": "ATCO-A"}, "naptan": {"shared-code": "NAPTAN-B"}}), ("ATCO-A", "gtfs-stop-id-equals-atco-code"))

    def test_repeated_endpoint_preserves_unique_headsign_provenance_deterministically(self):
        rows = [
            {"stop_sequence": "1", "stop_id": "first", "departure_time": "08:00:00"},
            {"stop_sequence": "2", "stop_id": "last", "departure_time": "08:10:00"},
        ]
        gtfs_stops = {"first": {"stop_name": "Bus Station"}, "last": {"stop_name": "The Talbot"}}
        naptan_stops = {
            "FIRST": {"id": "FIRST", "name": "Bus Station", "locality": "Waltham Cross", "routes": set()},
            "LAST": {"id": "LAST", "name": "The Talbot", "locality": "North Weald", "routes": set()},
        }
        identifiers = {"atco": {"first": "FIRST", "last": "LAST"}, "naptan": {}}
        routes = {"r1": {"route_short_name": "13", "route_long_name": "Fixture route", "route_type": "3", "agency_id": "agency"}}
        services = {}
        for trip_id, headsign in (("trip-b", "Waltham Cross Bus Station"), ("trip-a", "The Talbot")):
            BUILDER.process_trip("fixture", rows, {"route_id": "r1", "direction_id": "0", "service_id": "weekday", "trip_id": trip_id, "active_days": ["monday"], "trip_headsign": headsign}, {"agency": "Fixture operator"}, routes, gtfs_stops, {"weekday": {"start_date": "20260901", "end_date": "20260930"}}, {}, naptan_stops, identifiers, services)
        evidence = services["fixture:r1:0:7f3e56c7c1b3"]["endpointEvidence"]["destination"] if "fixture:r1:0:7f3e56c7c1b3" in services else next(iter(services.values()))["endpointEvidence"]["destination"]
        item = evidence["LAST"]
        self.assertEqual(item["provenance"]["tripHeadsigns"], ["The Talbot", "Waltham Cross Bus Station"])
        self.assertEqual([identity["tripHeadsign"] for identity in item["provenance"]["sourceIdentities"]], ["The Talbot", "Waltham Cross Bus Station"])

    def test_route_pattern_preserves_stop_sequence_repeats_and_traceable_unmatched_calls(self):
        rows = [
            {"stop_sequence": "3", "stop_id": "first", "departure_time": "08:20:00"},
            {"stop_sequence": "1", "stop_id": "first", "departure_time": "08:00:00"},
            {"stop_sequence": "2", "stop_id": "missing-gtfs", "departure_time": "08:10:00"},
        ]
        gtfs_stops = {
            "first": {"stop_name": "Loop origin"},
            "missing-gtfs": {"stop_name": "Unmatched call"},
        }
        naptan_stops = {
            "490000001A": {"id": "490000001A", "name": "Loop origin", "locality": "Fixture", "routes": set()}
        }
        services = {}
        BUILDER.process_trip(
            "frozen_region",
            rows,
            {"route_id": "loop", "direction_id": "0", "service_id": "weekday", "trip_id": "trip-loop", "active_days": ["monday"], "trip_headsign": "Loop origin"},
            {"agency": "Fixture operator"},
            {"loop": {"route_short_name": "LOOP", "route_type": "3", "agency_id": "agency"}},
            gtfs_stops,
            {"weekday": {"start_date": "20260901", "end_date": "20260930"}},
            {},
            naptan_stops,
            {"atco": {"first": "490000001A"}, "naptan": {}},
            services,
        )
        record = next(iter(services.values()))
        self.assertNotIn("routePatternStopIds", record)
        self.assertEqual(record["circularPatternStopIds"], ["490000001A", "gtfs:frozen_region:missing-gtfs", "490000001A"])
        self.assertEqual(record["source"]["orderedPatternEndpoints"], ["490000001A", "490000001A"])
        self.assertEqual(record["circularPatternStopIds"][0], record["circularPatternStopIds"][-1])

    def test_route_310_distinct_bus_station_endpoints_are_not_circular(self):
        record = self.build_record(
            route_id="310",
            first_name="Bus Station",
            last_name="Bus Station",
            first_locality="Hertford",
            last_locality="Waltham Cross",
            first_id="HERTFORD-BS",
            last_id="WALTHAM-CROSS-BS",
        )
        self.assertFalse(record["circular"])
        self.assertEqual(record["originStopPointId"], "HERTFORD-BS")
        self.assertEqual(record["destinationStopPointId"], "WALTHAM-CROSS-BS")
        self.assertEqual(set(record["stopSchedules"]), {"HERTFORD-BS", "WALTHAM-CROSS-BS"})

    def test_same_name_different_identity_and_locality_is_not_circular(self):
        for index, name in enumerate(("Railway Station", "Bus Station", "High Street"), start=1):
            with self.subTest(name=name):
                record = self.build_record(
                    route_id=f"same-name-{index}",
                    first_name=name,
                    last_name=name,
                    first_locality="First locality",
                    last_locality="Second locality",
                    first_id=f"FIRST-{index}",
                    last_id=f"LAST-{index}",
                )
                self.assertFalse(record["circular"])

    def test_same_resolved_stop_point_remains_a_genuine_circular_service(self):
        record = self.build_record(
            route_id="230",
            first_name="Lyons Community Centre",
            last_name="Lyons Community Centre",
            first_locality="Lyons",
            last_locality="Lyons",
            first_id="LYONS-CC",
            last_id="LYONS-CC",
            include_intermediate=True,
        )
        self.assertTrue(record["circular"])
        self.assertEqual(record["originStopPointId"], record["destinationStopPointId"])

    def test_unresolved_specific_same_locality_can_use_conservative_fallback(self):
        self.assertTrue(BUILDER.circular_identity([
            {"name": "Lyons Community Centre", "locality": "Lyons"},
            {"name": "Lyons Community Centre", "locality": "Lyons"},
        ]))
        self.assertFalse(BUILDER.circular_identity([
            {"name": "Bus Station", "locality": "Same locality"},
            {"name": "Bus Station", "locality": "Same locality"},
        ]))


class PreparedDataV2ParserTests(unittest.TestCase):
    def test_bearing_compass_point_supports_authoritative_nested_and_legacy_scalar_forms(self):
        nested = ET.fromstring(
            '<StopPoint xmlns="http://www.naptan.org.uk/">'
            '<AtcoCode>999000001</AtcoCode><Descriptor><CommonName>Nested</CommonName>'
            '<Bearing><CompassPoint>SW</CompassPoint><Degrees>225</Degrees></Bearing></Descriptor>'
            '<Place><Location><Translation><Latitude>51</Latitude><Longitude>-1</Longitude></Translation></Location></Place>'
            '<StopClassification><StopType>BCT</StopType></StopClassification></StopPoint>'
        )
        legacy = ET.fromstring(
            '<StopPoint><AtcoCode>999000002</AtcoCode><Descriptor><CommonName>Scalar</CommonName>'
            '<Bearing>N</Bearing></Descriptor><Place><Location><Translation><Latitude>51</Latitude>'
            '<Longitude>-1</Longitude></Translation></Location></Place><StopClassification>'
            '<StopType>BCT</StopType></StopClassification></StopPoint>'
        )
        nested_result, nested_issue = V2._parse_stop_point(nested, "2.4")
        legacy_result, legacy_issue = V2._parse_stop_point(legacy, "2.1")
        self.assertIsNone(nested_issue)
        self.assertIsNone(legacy_issue)
        self.assertEqual(nested_result["direction"], "SW")
        self.assertEqual(legacy_result["direction"], "N")

    def test_bng_fallback_and_modification_attribute_match_v1_semantics(self):
        v2 = V2.parse_naptan_xml(FIXTURES / "naptan-bng-2.1.xml")
        v1, _, excluded = BUILDER.load_naptan(FIXTURES / "naptan-bng-v1.csv")
        self.assertEqual(excluded, 0)
        self.assertEqual(v2.qa["malformed_stop_point"], 0)
        self.assertEqual(v2.qa["invalidOrMissingCoordinateCount"], 1)
        self.assertEqual(v2.stops["999000001"]["modifiedAt"], "2026-09-15T16:00:00+01:00")
        self.assertEqual(v2.stops["999000001"]["coordinateMethod"], "NaPTAN British National Grid converted to WGS84")
        self.assertEqual((v2.stops["999000001"]["latitude"], v2.stops["999000001"]["longitude"]), (v1["999000001"]["latitude"], v1["999000001"]["longitude"]))

    def test_cli_schema_contract_does_not_require_legacy_naptan_for_v2(self):
        python = sys.executable
        builder = str(BUILDER_PATH)
        v2 = subprocess.run([python, builder, "--schema", "atlas-prepared-bus-data-v2", "--naptan-xml", str(FIXTURES / "naptan-2.1.xml"), "--nptg-xml", str(FIXTURES / "nptg-2.1.xml"), "--gtfs-dir", str(FIXTURES), "--output", str(FIXTURES / "not-an-output"), "--snapshot-date", "2026-09-01"], capture_output=True, text=True)
        self.assertNotIn("the following arguments are required: --naptan", v2.stderr)
        v1 = subprocess.run([python, builder, "--gtfs-dir", str(FIXTURES), "--output", str(FIXTURES / "not-an-output"), "--snapshot-date", "2026-09-01"], capture_output=True, text=True)
        self.assertIn("prepared-data v1 requires --naptan", v1.stderr)

    def test_namespace_and_schema_version_variants_normalise_deterministically(self):
        first = V2.parse_naptan_xml(FIXTURES / "naptan-2.1.xml")
        second = V2.parse_naptan_xml(FIXTURES / "naptan-2.4.xml")
        self.assertEqual(first.metadata["schemaVersion"], "2.1")
        self.assertEqual(second.metadata["schemaVersion"], "2.4")
        self.assertEqual(first.stops["490006381N"]["logicalGroupRefs"][0]["id"], "naptan:490G00006381")
        self.assertEqual(first.groups["naptan:490G00006381"]["memberStopPointIds"], ["490006381N", "490006381S"])
        self.assertEqual(first.qa["inactiveGroupCount"], 1)
        self.assertEqual(second.qa["multipleGroupStopCount"], 1)
        self.assertEqual(second.groups["naptan:210G432"]["parentGroupId"], "naptan:210G900")
        self.assertEqual(second.groups["naptan:210G11368"]["qa"]["multipleMembershipMemberCount"], 1)
        self.assertEqual(second.groups["naptan:210G1828"]["qa"]["multipleMembershipMemberCount"], 1)

    def test_nptg_parent_district_and_cycle_qa_are_retained(self):
        result = V2.parse_nptg_xml(FIXTURES / "nptg-2.1.xml")
        self.assertEqual(result.localities["E0014000"]["parentLocalityId"], "nptg:E0013720")
        self.assertEqual(result.localities["E0013720"]["districtId"], "nptg:26")
        self.assertEqual(result.localities["E0013720"]["districtName"], "Broxbourne")
        self.assertEqual(result.qa["cyclicLocalityCount"], 2)
        self.assertEqual(len(result.districts), 2)

    def test_unknown_structure_fails_closed(self):
        with self.assertRaises(V2.SourceParseError):
            V2.parse_naptan_xml(FIXTURES / "malformed-root.xml")

    def test_v2_builder_emits_bounded_sidecars_and_reuses_service_semantics(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parents[2]) as temporary:
            root = Path(temporary)
            gtfs = root / "gtfs"
            gtfs.mkdir()
            archive_path = gtfs / "fixture.zip"
            files = {
                "agency.txt": "agency_id,agency_name\na,Fixture operator\n",
                "routes.txt": "route_id,route_short_name,route_type,agency_id\nr1,1,3,a\n",
                "stops.txt": "stop_id,stop_code,stop_name\n490006381N,490006381N,East View\n490006381S,490006381S,East View\n",
                "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nweekday,1,1,1,1,1,0,0,20260901,20260930\n",
                "trips.txt": "route_id,service_id,trip_id,direction_id,trip_headsign\nr1,weekday,t1,0,East View\n",
                "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nt1,08:00:00,08:00:00,490006381N,1\nt1,08:10:00,08:10:00,490006381S,2\n",
                "feed_info.txt": "feed_publisher_name,feed_start_date,feed_end_date\nFixture,20260901,20260930\n",
            }
            with zipfile.ZipFile(archive_path, "w") as archive:
                for name, content in files.items():
                    archive.writestr(name, content)
            output = root / "prepared"
            args = type("Args", (), {
                "naptan_xml": FIXTURES / "naptan-2.1.xml", "nptg_xml": FIXTURES / "nptg-2.1.xml",
                "gtfs_dir": gtfs, "output": output, "snapshot_date": "2026-09-01", "generated_at": "2026-09-01T00:00:00Z",
                "grid_size": 0.25, "service_shard_key_length": 5,
            })()
            result = BUILDER.build_v2(args)
            manifest = json.loads((output / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(result["schema"], "atlas-prepared-bus-data-v2")
            self.assertEqual(manifest["schema"], "atlas-prepared-bus-data-v2")
            self.assertTrue(manifest["groupShards"])
            self.assertTrue(manifest["localityShards"])
            self.assertTrue(manifest["serviceShards"])
            self.assertFalse(list(output.rglob("*.xml")))
            self.assertNotIn("downloadedAt", manifest["sources"]["naptan"])
            self.assertNotIn("downloadedAt", manifest["sources"]["nptg"])
            self.assertNotIn("downloadedAt", manifest["sources"]["bods"])
            self.assertEqual(manifest["sources"]["naptan"]["sourceCreationDateTime"], "2026-09-15T16:46:50+01:00")
            v1_output = root / "prepared-v1"
            v1_args = type("V1Args", (), {"naptan": FIXTURES / "naptan-v1.csv", "gtfs_dir": gtfs, "output": v1_output, "snapshot_date": "2026-09-01", "generated_at": "2026-09-01T00:00:00Z", "grid_size": 0.25, "service_shard_key_length": 5})()
            BUILDER.build(v1_args)
            v1_manifest = json.loads((v1_output / "manifest.json").read_text(encoding="utf-8"))
            def read_stops(prepared_root, prepared_manifest):
                records = {}
                for relative in prepared_manifest["stopShards"].values():
                    payload = json.loads(gzip.open(prepared_root / relative, "rt", encoding="utf-8").read())
                    for record in payload["stops"]:
                        stop = dict(zip(prepared_manifest["stopFields"], record))
                        records[stop["id"]] = stop
                return records

            v1_stops = read_stops(v1_output, v1_manifest)
            v2_stops = read_stops(output, manifest)
            self.assertEqual(set(v1_stops), set(v2_stops), "complete active physical StopPoint ID set")
            self.assertEqual(len(v1_stops), len(v2_stops))
            legacy_stop_fields = ("id", "naptanCode", "name", "indicator", "direction", "latitude", "longitude", "stopType", "busStopType", "locality", "parentLocality", "areaCode", "modifiedAt", "routes")
            for stop_id in sorted(v1_stops):
                for field in legacy_stop_fields:
                    self.assertEqual(v1_stops[stop_id].get(field), v2_stops[stop_id].get(field), f"{stop_id}:{field}")
                self.assertEqual(set(v1_stops[stop_id].get("routes") or []), set(v2_stops[stop_id].get("routes") or []), f"{stop_id}:routes")
            v1_service_path = next(iter(v1_manifest["serviceShards"].values()))[0]
            v2_service_path = next(iter(manifest["serviceShards"].values()))[0]
            v1_services = json.loads(gzip.open(v1_output / v1_service_path, "rt", encoding="utf-8").read())["services"]
            v2_services = json.loads(gzip.open(output / v2_service_path, "rt", encoding="utf-8").read())["services"]
            self.assertEqual(manifest["version"], "2.1.0")
            self.assertIn("endpointEvidence", v2_services[0])
            self.assertEqual(v2_services[0]["circularPatternStopIds"], ["490006381N", "490006381S"])
            for legacy, enriched in zip(v1_services, v2_services):
                for field, value in legacy.items():
                    if field == "endpointEvidence":
                        continue
                    if field == "source":
                        self.assertEqual(value, {key: enriched["source"].get(key) for key in value}, "legacy source provenance remains stable")
                    else:
                        self.assertEqual(value, enriched.get(field), f"legacy service field remains stable: {field}")
                self.assertEqual(set(enriched["endpointEvidence"]), {"origin", "destination"})

    def test_real_v2_builder_output_materializes_independent_nptg_with_source_identity(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parents[2]) as temporary:
            root = Path(temporary)
            gtfs = root / "gtfs"
            gtfs.mkdir()
            archive_path = gtfs / "fixture.zip"
            files = {
                "agency.txt": "agency_id,agency_name\na,Fixture operator\n",
                "routes.txt": "route_id,route_short_name,route_type,agency_id\nr1,1,3,a\n",
                "stops.txt": "stop_id,stop_code,stop_name\n490006381N,490006381N,East View\n490006381S,490006381S,East View\n",
                "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nweekday,1,1,1,1,1,0,0,20260901,20260930\n",
                "trips.txt": "route_id,service_id,trip_id,direction_id,trip_headsign\nr1,weekday,t1,0,East View\n",
                "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nt1,08:00:00,08:00:00,490006381N,1\nt1,08:10:00,08:10:00,490006381S,2\n",
                "feed_info.txt": "feed_publisher_name,feed_start_date,feed_end_date\nFixture,20260901,20260930\n",
            }
            with zipfile.ZipFile(archive_path, "w") as archive:
                for name, content in files.items():
                    archive.writestr(name, content)
            bus_root = root / "site" / "atlas" / "data" / "bus"
            status_root = root / "site" / "atlas" / "data" / "status"
            args = type("Args", (), {"naptan_xml": FIXTURES / "naptan-2.1.xml", "nptg_xml": FIXTURES / "nptg-2.1.xml",
                "gtfs_dir": gtfs, "output": bus_root, "snapshot_date": "2026-09-01", "generated_at": "2026-09-01T00:00:00Z",
                "grid_size": 0.25, "service_shard_key_length": 5})()
            BUILDER.build_v2(args)
            bus_manifest = json.loads((bus_root / "manifest.json").read_text(encoding="utf-8"))
            nptg_source = bus_manifest["sources"]["nptg"]
            status_root.mkdir(parents=True)
            (status_root / "manifest.json").write_text(json.dumps({
                "schema": "atlas-bus-refresh-status-v1", "status": "validated", "validation": "passed",
                "candidateGeneratedAt": bus_manifest["generatedAt"], "workflowRun": "12345",
                "sources": {"nptg": {"identity": nptg_source["url"], "sourceHash": nptg_source["sha256"]}}
            }), encoding="utf-8")
            site_root = root / "site"
            node = shutil.which("node")
            self.assertIsNotNone(node, "Node.js is required for the production NPTG materializer contract test.")
            materializer = Path(__file__).with_name("materialize_nptg_candidate.mjs")
            passed = subprocess.run([node, str(materializer), str(site_root)], capture_output=True, text=True)
            self.assertEqual(passed.returncode, 0, passed.stderr)
            independent_root = site_root / "atlas/data/nptg"
            independent = json.loads((independent_root / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(independent["schema"], "atlas-prepared-nptg-v1")
            self.assertEqual(independent["source"]["sha256"], nptg_source["sha256"])
            self.assertEqual(independent["source"]["sourceHash"], nptg_source["sha256"])
            self.assertEqual(independent["source"]["sourceCreationDateTime"], nptg_source["sourceCreationDateTime"])
            self.assertEqual(independent["source"]["sourceModificationDateTime"], nptg_source["sourceModificationDateTime"])
            self.assertEqual(set(independent["shards"]), set(bus_manifest["localityShards"]))
            for key, descriptor in independent["shards"].items():
                payload = independent_root / descriptor["path"]
                self.assertEqual(payload.stat().st_size, descriptor["bytes"])
                self.assertEqual(hashlib.sha256(payload.read_bytes()).hexdigest(), descriptor["sha256"])

            conflict_site = root / "conflict-site"
            shutil.copytree(site_root, conflict_site)
            conflict_status_path = conflict_site / "atlas/data/status/manifest.json"
            conflict_status = json.loads(conflict_status_path.read_text(encoding="utf-8"))
            conflict_status["sources"]["nptg"]["sourceHash"] = "0" * 64
            conflict_status_path.write_text(json.dumps(conflict_status), encoding="utf-8")
            rejected = subprocess.run([node, str(materializer), str(conflict_site)], capture_output=True, text=True)
            self.assertNotEqual(rejected.returncode, 0)
            self.assertIn("source hashes conflict", rejected.stderr)


    def test_explicit_no_pickup_calls_are_retained_but_excluded_from_departures(self):
        stops = {
            "ORIGIN": {"id": "ORIGIN", "name": "Origin", "locality": "Town", "routes": set(), "timetableCallEligible": True},
            "TERMINUS": {"id": "TERMINUS", "name": "Terminus", "locality": "Town", "routes": set(), "timetableCallEligible": True},
        }
        services = {}
        rows = [
            {"stop_sequence": "1", "stop_id": "origin", "departure_time": "19:10:00"},
            {"stop_sequence": "2", "stop_id": "terminus", "arrival_time": "19:38:00", "departure_time": "19:38:00", "pickup_type": "1", "drop_off_type": "0"},
        ]
        BUILDER.process_trip(
            "fixture", rows,
            {"route_id": "r", "trip_id": "journey-1", "service_id": "daily", "direction_id": "0", "trip_headsign": "Terminus", "active_days": ["saturday"]},
            {"a": {"agency_name": "Fixture operator"}},
            {"r": {"route_short_name": "99", "route_type": "3", "agency_id": "a"}},
            {"origin": {"stop_name": "Origin"}, "terminus": {"stop_name": "Terminus"}}, {}, {}, stops,
            {"atco": {"origin": "ORIGIN", "terminus": "TERMINUS"}, "naptan": {}}, services, preserve_planner_evidence=True
        )
        record = next(iter(services.values()))
        self.assertEqual(record["stopSchedules"]["ORIGIN"]["saturday"], [19 * 60 + 10])
        self.assertNotIn("TERMINUS", record["stopSchedules"], "a set-down-only stop is not turned into a boardable scheduled departure")
        self.assertEqual(record["nonBoardingCalls"], [{"stopPointId": "TERMINUS", "minute": 19 * 60 + 38, "journeyIdentity": "journey-1", "stopSequence": 2, "pickupType": "1", "dropOffType": "0", "occurrenceRole": "arrival"}])

    def test_school_named_endpoint_does_not_infer_school_day_qualification(self):
        stops = {
            "ORIGIN": {"id": "ORIGIN", "name": "Bus Station", "locality": "Town", "routes": set(), "timetableCallEligible": True},
            "SCHOOL": {"id": "SCHOOL", "name": "Birchwood High School", "locality": "Town", "routes": set(), "timetableCallEligible": True},
        }
        services = {}
        rows = [
            {"stop_sequence": "1", "stop_id": "origin", "departure_time": "07:30:00"},
            {"stop_sequence": "2", "stop_id": "school", "departure_time": "08:00:00"},
        ]
        BUILDER.process_trip(
            "fixture", rows,
            {"route_id": "r", "trip_id": "trip", "service_id": "weekday", "direction_id": "0", "trip_headsign": "Birchwood High School", "active_days": ["monday"]},
            {"a": {"agency_name": "Fixture operator"}},
            {"r": {"route_short_name": "99", "route_type": "3", "agency_id": "a"}},
            {"origin": {"stop_name": "Bus Station"}, "school": {"stop_name": "Birchwood High School"}},
            {"weekday": {"monday": "1", "tuesday": "1", "wednesday": "1", "thursday": "1", "friday": "1", "saturday": "0", "sunday": "0", "start_date": "20260901", "end_date": "20270831"}},
            {"weekday": {date(2026, 12, 25): 2, date(2026, 12, 26): 1}}, stops,
            {"atco": {"origin": "ORIGIN", "school": "SCHOOL"}, "naptan": {}}, services, preserve_planner_evidence=True
        )
        record = next(iter(services.values()))
        self.assertNotIn("School-day or term-time service identified in the source timetable; check the assessment date before formal use.", record["qualifications"])
        calendar = record["calendarEvidence"][0]
        self.assertEqual(calendar["daysOfWeek"], ["monday", "tuesday", "wednesday", "thursday", "friday"])
        self.assertFalse(calendar.get("schoolDayOnly", False), "a school-named endpoint does not prove school-only operation")
        self.assertEqual(calendar["validFrom"], "2026-09-01")
        self.assertEqual(calendar["validTo"], "2027-08-31")
        self.assertEqual(calendar["dateExceptionDetails"], [
            {"date": "2026-12-25", "exceptionType": 2},
            {"date": "2026-12-26", "exceptionType": 1},
        ])



    def test_default_preparation_keeps_the_existing_production_contract(self):
        stops = {name: {"id": name, "name": name, "locality": "Town", "routes": set(), "timetableCallEligible": True}
                 for name in ("ORIGIN", "SCHOOL")}
        rows = [{"stop_sequence": "1", "stop_id": "origin", "departure_time": "07:30:00"},
                {"stop_sequence": "2", "stop_id": "school", "departure_time": "08:00:00", "pickup_type": "1"}]
        services = {}
        BUILDER.process_trip("fixture", rows,
            {"route_id": "r", "trip_id": "trip", "service_id": "weekday", "direction_id": "0", "trip_headsign": "High School", "active_days": ["monday"]},
            {"a": "Operator"}, {"r": {"route_short_name": "99", "route_type": "3", "agency_id": "a"}},
            {"origin": {"stop_name": "Origin"}, "school": {"stop_name": "High School"}}, {}, {}, stops,
            {"atco": {"origin": "ORIGIN", "school": "SCHOOL"}, "naptan": {}}, services)
        record = next(iter(services.values()))
        self.assertNotIn("calendarEvidence", record)
        self.assertNotIn("routePatternStops", record)
        self.assertNotIn("nonBoardingCalls", record)
        self.assertIn("SCHOOL", record["stopSchedules"])
        self.assertIn("School-day or term-time service identified in the source timetable; check the assessment date before formal use.", record["qualifications"])


if __name__ == "__main__":
    unittest.main()

"""Offline execution of the same preparation path used for national qualification."""
import argparse
import json
import os
from _test_environment import scoped_environment
import shutil
import tempfile
import unittest
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import refresh_bus_data as refresh
from source_snapshot import BODS_REGIONS, snapshot_from_staging
from test_tnds_trust_diagnostic import make_snapshot


class QualificationPreparationTests(unittest.TestCase):
    def test_identity_is_checked_before_staging_or_acquisition(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            args = argparse.Namespace(site_root=root / "site", previous_root=None, prepared_schema="v2")
            with patch.object(refresh, "acquire_prepared_data_v2_sources", side_effect=AssertionError("network")):
                with self.assertRaisesRegex(refresh.RefreshError, "release metadata"):
                    refresh.run(args)
            self.assertEqual(list(root.iterdir()), [])

    def test_original_acquisition_window_rejects_stale_future_and_missing(self):
        now = datetime.now(timezone.utc)
        def entry(time):
            return {"path": "sources/example", "acquiredAt": time}
        recent = (now - timedelta(days=1)).isoformat()
        self.assertEqual(refresh.source_acquisition_window({"sources": [entry(recent)]}, "test", now=now)["sourceCount"], 1)
        for invalid in ((now - timedelta(days=9)).isoformat(), (now + timedelta(minutes=1)).isoformat(),
                        "2026-12-15T12:00:00", None):
            with self.subTest(invalid=invalid), self.assertRaises(refresh.RefreshError):
                refresh.source_acquisition_window({"sources": [entry(invalid)]}, "test", now=now)

    def test_real_preparation_from_offline_snapshots_materializes_independent_nptg(self):
        fixtures = Path(__file__).resolve().parents[2] / "tests/fixtures/atlas-bus-data-v2"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            staging = root / "input"
            (staging / "gtfs").mkdir(parents=True)
            for name in ("naptan", "nptg"):
                shutil.copyfile(fixtures / f"{name}-2.1.xml", staging / f"{name}.xml")
            files = {
                "agency.txt": "agency_id,agency_name\na,Fixture operator\n",
                "routes.txt": "route_id,route_short_name,route_type,agency_id\nr1,1,3,a\n",
                "stops.txt": "stop_id,stop_code,stop_name\n490006381N,490006381N,East View\n490006381S,490006381S,East View\n",
                "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nweekday,1,1,1,1,1,0,0,20261201,20270131\n",
                "trips.txt": "route_id,service_id,trip_id,direction_id,trip_headsign\nr1,weekday,t1,0,East View\n",
                "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nt1,08:00:00,08:00:00,490006381N,1\nt1,08:10:00,08:10:00,490006381S,2\n",
                "feed_info.txt": "feed_publisher_name,feed_start_date,feed_end_date\nFixture,20261201,20270131\n",
            }
            for region in BODS_REGIONS:
                with zipfile.ZipFile(staging / "gtfs" / f"{region}.zip", "w") as archive:
                    for name, content in files.items():
                        archive.writestr(name, content)
            primary = root / "primary"
            snapshot_from_staging(staging, primary, xml_sources={
                "naptan": {"identity": "fixture:naptan"}, "nptg": {"identity": "fixture:nptg"},
            }, bods={"regions": [{"region": region, "identity": f"fixture:{region}"} for region in BODS_REGIONS]})
            tnds = make_snapshot(root)
            tnds_manifest = tnds / "manifest.json"
            data = json.loads(tnds_manifest.read_text(encoding="utf-8"))
            now = datetime.now(timezone.utc).isoformat()
            data["createdAt"] = now
            for entry in data["sources"]:
                entry["acquiredAt"] = now
            tnds_manifest.write_text(json.dumps(data), encoding="utf-8")
            site = root / "site"
            release = site / "atlas/config/atlas-release.json"
            release.parent.mkdir(parents=True)
            release.write_text(json.dumps({"version": "2.0.0-beta.2", "build": "ATLAS-2.0.0-beta.2-20261211"}), encoding="utf-8")
            args = argparse.Namespace(site_root=site, previous_root=None, prepared_schema="v2",
                source_snapshot=primary, tnds_source_snapshot=tnds, acquisition_disabled=True,
                require_fresh_sources=True, bus_only_diagnostic=False, review_only=False)
            with scoped_environment({"GITHUB_RUN_ID": "12345", "GITHUB_SHA": "a" * 40}), \
                 patch.object(refresh, "acquire_prepared_data_v2_sources", side_effect=AssertionError("network")), \
                 patch.object(refresh, "acquire_bods", side_effect=AssertionError("network")), \
                 patch.object(refresh, "acquire_tnds", side_effect=AssertionError("network")), \
                 patch.object(refresh, "download", side_effect=AssertionError("network")):
                status = refresh.run(args)
            self.assertEqual(status["version"], "2.0.0-beta.2")
            self.assertEqual(status["sources"]["sourceSnapshot"]["acquisitionWindow"]["sourceCount"], 11)
            self.assertFalse(status["sources"]["sourceSnapshot"]["currentSourceFreshnessClaimed"])
            self.assertTrue(status["sources"]["sourceSnapshot"]["reused"])
            self.assertEqual(status["sources"]["tnds"]["sourceSnapshot"]["acquisitionWindow"]["sourceCount"], 8)
            self.assertTrue((site / "atlas/data/nptg/manifest.json").is_file())
            self.assertTrue((site / "atlas/data/bus-tnds/manifest.json").is_file())


if __name__ == "__main__":
    unittest.main()

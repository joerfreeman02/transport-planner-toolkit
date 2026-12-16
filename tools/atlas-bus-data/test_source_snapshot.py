import json
import os
from _test_environment import scoped_environment
import shutil
import tempfile
import unittest
from unittest.mock import patch
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from source_freshness import probe_http, probe_tnds_metadata
from source_snapshot import REGIONS, SNAPSHOT_SCHEMA, SNAPSHOT_STATE, SourceSnapshotError, build_manifest, load_and_verify, mark_frozen_reuse, materialise_for_preparation, reuse_snapshot_if_unchanged, snapshot_from_staging, write_manifest


class Response:
    status = 200

    def __init__(self, headers):
        self.headers = headers

    def __enter__(self): return self
    def __exit__(self, *_args): return False
    def getcode(self): return self.status


class SnapshotTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="atlas-source-snapshot-test-"))
        (self.root / "sources/bods").mkdir(parents=True)
        for relative in ("sources/naptan.xml", "sources/nptg.xml"):
            (self.root / relative).write_text(relative, encoding="utf-8")
        for region in REGIONS:
            (self.root / "sources/bods" / f"{region}.zip").write_bytes(region.encode())
        entries = []
        from source_snapshot import _entry
        entries.append(_entry(self.root, "sources/naptan.xml", identity="naptan", fmt="xml", region=None, acquired_at="2026-09-25T00:00:00Z", remote_metadata={"reliable": True, "metadata": {"etag": "a"}}, acquisition="fresh"))
        entries.append(_entry(self.root, "sources/nptg.xml", identity="nptg", fmt="xml", region=None, acquired_at="2026-09-25T00:00:00Z", remote_metadata={"reliable": True, "metadata": {}}, acquisition="fresh"))
        entries.extend(_entry(self.root, f"sources/bods/{region}.zip", identity=region, fmt="gtfs-zip", region=region, acquired_at="2026-09-25T00:00:00Z", remote_metadata={"reliable": True, "metadata": {}}, acquisition="fresh") for region in REGIONS)
        write_manifest(self.root, build_manifest(self.root, source_entries=entries))

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_verified_snapshot_is_reusable_and_hash_addressed(self):
        value = load_and_verify(self.root)
        self.assertEqual(value["state"], SNAPSHOT_STATE)
        self.assertFalse(value["productionEligible"])
        self.assertEqual(len(value["sources"]), 11)

    def test_manifest_records_workflow_run_commit_and_acquisition_timestamp_from_environment(self):
        from source_snapshot import _entry
        entries = [_entry(self.root, "sources/naptan.xml", identity="naptan", fmt="xml", region=None, acquired_at="2026-09-25T00:00:00Z", remote_metadata={}, acquisition="fresh")]
        with scoped_environment({"GITHUB_WORKFLOW": "ATLAS reference data source", "GITHUB_RUN_ID": "987", "GITHUB_SHA": "abc123"}):
            manifest = build_manifest(self.root, source_entries=entries)
        self.assertEqual(manifest["producer"]["workflow"], "ATLAS reference data source")
        self.assertEqual(manifest["producer"]["runId"], "987")
        self.assertEqual(manifest["producer"]["repositoryCommitSha"], "abc123")
        self.assertEqual(manifest["producer"]["acquisitionTimestamp"], manifest["acquisitionTimestamp"])

    def test_snapshot_from_staging_persists_incident_manifest_and_is_verifiable(self):
        staging = self.root / "staging-input"
        (staging / "gtfs").mkdir(parents=True)
        (staging / "naptan.xml").write_text("<NaPTAN />", encoding="utf-8")
        (staging / "nptg.xml").write_text("<NPTG />", encoding="utf-8")
        for region in REGIONS:
            (staging / "gtfs" / f"{region}.zip").write_bytes(f"fixture-{region}".encode())
        destination = self.root / "acquired-snapshot"
        producer = {"naptan": {"identity": "naptan-fixture"}, "nptg": {"identity": "nptg-fixture"}}
        bods = {"regions": [{"region": region, "identity": f"bods-{region}"} for region in REGIONS]}
        returned = snapshot_from_staging(staging, destination, xml_sources=producer, bods=bods, producer_workflow="ATLAS reference data source", run_id="123", repository_commit_sha="abc123")
        manifest_path = destination / "manifest.json"
        self.assertTrue(manifest_path.is_file())
        self.assertEqual(returned["schema"], SNAPSHOT_SCHEMA)
        self.assertEqual(returned["state"], SNAPSHOT_STATE)
        self.assertEqual(returned["producer"]["workflow"], "ATLAS reference data source")
        self.assertEqual(returned["producer"]["runId"], "123")
        self.assertEqual(returned["producer"]["repositoryCommitSha"], "abc123")
        self.assertFalse(returned["productionEligible"])
        verified = load_and_verify(destination)
        self.assertEqual(verified["snapshotId"], returned["snapshotId"])
        self.assertTrue((destination / "sources/naptan.xml").is_file())
        self.assertTrue((destination / "sources/nptg.xml").is_file())
        self.assertEqual({item["path"] for item in verified["sources"]}, {"sources/naptan.xml", "sources/nptg.xml", *[f"sources/bods/{region}.zip" for region in REGIONS]})

    def test_corruption_fails_closed(self):
        (self.root / "sources/nptg.xml").write_text("changed", encoding="utf-8")
        with self.assertRaisesRegex(SourceSnapshotError, "hash/size"):
            load_and_verify(self.root)

    def test_raw_snapshot_verifier_requires_the_complete_nine_region_bods_set(self):
        manifest = json.loads((self.root / "manifest.json").read_text(encoding="utf-8"))
        manifest["sources"] = [item for item in manifest["sources"] if item["path"] != "sources/bods/london.zip"]
        manifest["sourceCount"] = len(manifest["sources"])
        write_manifest(self.root, manifest)
        with self.assertRaisesRegex(SourceSnapshotError, "incomplete; missing: sources/bods/london.zip"):
            load_and_verify(self.root)

    def test_preparation_materialises_verified_bytes_without_acquisition(self):
        staging = self.root / "staging"
        naptan, nptg, gtfs, _manifest = materialise_for_preparation(self.root, staging)
        self.assertTrue(naptan.is_file())
        self.assertTrue(nptg.is_file())
        self.assertEqual(sorted(path.stem for path in gtfs.glob("*.zip")), sorted(REGIONS))

    def test_reuse_requires_reliable_unchanged_metadata_and_preserves_hashes(self):
        freshness = {"naptan": {"reliable": True, "metadata": {"etag": "a"}}, "nptg": {"reliable": True, "metadata": {}}, "bods": {"regions": {region: {"reliable": True, "metadata": {}} for region in REGIONS}}}
        destination = self.root / "reused"
        (self.root / "freshness.json").write_text(json.dumps(freshness), encoding="utf-8")
        decision = reuse_snapshot_if_unchanged(self.root, self.root / "freshness.json", destination)
        self.assertTrue(decision["reuse"])
        self.assertTrue(load_and_verify(destination)["reuse"]["reused"])
        freshness["bods"]["regions"]["london"]["metadata"] = {"etag": "changed"}
        (self.root / "freshness-changed.json").write_text(json.dumps(freshness), encoding="utf-8")
        self.assertFalse(reuse_snapshot_if_unchanged(self.root, self.root / "freshness-changed.json", self.root / "not-reused")["reuse"])

    def test_http_metadata_is_a_discriminator_not_byte_identity(self):
        cases = [
            ({"ETag": '"abc"'}, True),
            ({"Last-Modified": "Thu, 25 Sep 2026 00:00:00 GMT", "Content-Length": "12"}, True),
            ({"Last-Modified": "Thu, 25 Sep 2026 00:00:00 GMT"}, False),
            ({"Content-Length": "12"}, False),
        ]
        for headers, expected in cases:
            with self.subTest(headers=headers):
                result = probe_http("https://example.invalid/source", opener=lambda *_args, **_kwargs: Response(headers))
                self.assertEqual(result["reliable"], expected)
                self.assertEqual(result["classification"], "RELIABLE_METADATA" if expected else "NO_RELIABLE_METADATA")

    def test_explicit_frozen_reuse_preserves_hashes_and_disclaims_freshness(self):
        destination = self.root / "frozen"
        manifest = mark_frozen_reuse(self.root, destination, "123456")
        self.assertEqual(manifest["reuseMode"], "FROZEN_DIAGNOSTIC_EXPLICIT")
        self.assertFalse(manifest["currentSourceFreshnessClaimed"])
        self.assertEqual(manifest["frozenReuseSourceRunId"], "123456")
        self.assertEqual(manifest["snapshotId"], load_and_verify(self.root)["snapshotId"])

    def test_artifact_root_restored_to_nested_destination_round_trips_frozen_snapshot(self):
        # upload-artifact from source-snapshot stores its contents at artifact root;
        # download-artifact path is the root into which those contents are extracted.
        upload_root = self.root / "source-snapshot"
        upload_root.mkdir()
        shutil.copy2(self.root / "manifest.json", upload_root / "manifest.json")
        shutil.copytree(self.root / "sources", upload_root / "sources")
        restored_root = self.root / "primary-restore" / "source-snapshot"
        restored_root.parent.mkdir(parents=True)
        shutil.copytree(upload_root, restored_root)

        self.assertTrue((restored_root / "manifest.json").is_file())
        self.assertTrue((restored_root / "sources/naptan.xml").is_file())
        marked_root = self.root / "verified-source-snapshot"
        marked = mark_frozen_reuse(restored_root, marked_root, "39217550518")
        verified = load_and_verify(marked_root)
        self.assertEqual(marked["snapshotId"], verified["snapshotId"])
        self.assertEqual(verified["frozenReuseSourceRunId"], "39217550518")
        self.assertFalse(verified["currentSourceFreshnessClaimed"])

    def test_tnds_probe_never_retrieves_archives(self):
        result = probe_tnds_metadata("", "")
        self.assertFalse(result["retrievalPerformed"])
        self.assertEqual(result["classification"], "AUTH_REQUIRED")

    def test_authoritative_source_snapshot_artifact_is_retained_for_90_days(self):
        workflow = (Path(__file__).parents[2] / ".github/workflows/atlas-reference-data-source.yml").read_text(encoding="utf-8")
        upload = workflow.split("- name: Upload immutable source snapshot for preparation reuse", 1)[1]
        self.assertIn("retention-days: 90", upload)
        self.assertIn("overwrite: false", upload)


if __name__ == "__main__":
    unittest.main()

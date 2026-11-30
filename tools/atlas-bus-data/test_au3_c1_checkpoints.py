"""AU-3-C1 checkpoint creation, content identity and restoration tests."""
import json
import hashlib
import tempfile
import unittest
from pathlib import Path

from au3_c1_checkpoints import create_checkpoint, verify_checkpoint, BODS_REGIONS


SHA = hashlib.sha256(b"structural-validation\n").hexdigest()
COMMIT = "b" * 40
REGIONS = ["EA", "EM", "NE", "NW", "SE", "SW", "WM", "Y"]


def write_json(root: Path, relative: str, value: dict) -> None:
    target = root / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(value, sort_keys=True) + "\n", encoding="utf-8")


def producer():
    return {"repository": "joerfreeman02/transport-planner-toolkit", "workflow": "AU-3-C1", "workflowId": "777",
            "runId": "888", "runAttempt": "1", "commitSha": COMMIT,
            "ref": "refs/heads/codex/atlas-auto-updater-au3-c1-20261130", "event": "push"}


def raw_artifacts():
    return [{"name": "primary-source", "artifactId": "101", "artifactDigest": f"sha256:{SHA}", "producerRunId": "45980750752"},
            {"name": "tnds-source", "artifactId": "102", "artifactDigest": f"sha256:{'c' * 64}", "producerRunId": "45980750752"}]


def review_eligibility():
    return {"plannerEligible": False, "publicationEligible": False, "productionEligible": False}


class AU3C1CheckpointTests(unittest.TestCase):
    def make_national_candidate(self, root: Path) -> Path:
        candidate = root / "candidate-site"
        release = {"version": "2.0.0-beta.1", "build": "ATLAS-2.0.0-beta.1-20261025"}
        generated = "2026-11-27T10:00:00Z"
        write_json(candidate, "atlas/config/atlas-release.json", release)
        write_json(candidate, "atlas/data/status/manifest.json", {
            "schema": "atlas-bus-refresh-status-v1", "status": "validated", "validation": "passed",
            "reviewOnly": True, "diagnosticOnly": True, "repositoryCommit": COMMIT, "workflowRun": "888",
            "plannerEligible": False, "publicationEligible": False, "productionEligible": False,
            "preparedCounts": {"bodsRegionCount": 9, "bodsServiceCount": 10}, "candidateGeneratedAt": generated,
            "sources": {"nptg": {"sourceHash": hashlib.sha256(b"nptg-source").hexdigest()}},
        })
        locality_bytes = b'{"schema":"atlas-prepared-nptg-localities-v1","shardKey":"E00","localities":[{"id":"nptg:E001","name":"Fixture"}]}\n'
        locality_path = candidate / "atlas/data/bus/localities/E00.json"
        locality_path.parent.mkdir(parents=True, exist_ok=True)
        locality_path.write_bytes(locality_bytes)
        locality_hash = hashlib.sha256(locality_bytes).hexdigest()
        source_hash = hashlib.sha256(b"nptg-source").hexdigest()
        write_json(candidate, "atlas/data/bus/manifest.json", {
            "schema": "atlas-prepared-bus-data-v2", "generatedAt": generated,
            "sources": {"bods": {"regions": [{"region": region} for region in sorted(BODS_REGIONS)]},
                        "nptg": {"sha256": source_hash, "sourceHash": source_hash}},
            "localityShards": {"E00": "localities/E00.json"}, "localityShardHashes": {"E00": locality_hash}
        })
        independent = {"schema": "atlas-prepared-nptg-v1", "baseVersion": "fixture-v1",
                       "source": {"sha256": source_hash, "sourceHash": source_hash},
                       "localityShards": {"E00": "localities/E00.json"},
                       "shards": {"E00": {"path": "localities/E00.json", "bytes": len(locality_bytes), "sha256": locality_hash}}}
        write_json(candidate, "atlas/data/nptg/manifest.json", independent)
        (candidate / "atlas/data/nptg/localities").mkdir(parents=True)
        (candidate / "atlas/data/nptg/localities/E00.json").write_bytes(locality_bytes)
        write_json(candidate, "atlas/data/bus-tnds/manifest.json", {"generatedAt": generated, "regions": REGIONS})
        bus_path = candidate / "atlas/data/bus/manifest.json"
        tnds_path = candidate / "atlas/data/bus-tnds/manifest.json"
        status_path = candidate / "atlas/data/status/manifest.json"
        identity = {"repositoryCommit": COMMIT, "workflowRun": "888", "candidateGeneratedAt": generated,
                    "release": release, "busManifestSha256": hashlib.sha256(bus_path.read_bytes()).hexdigest(),
                    "tndsManifestSha256": hashlib.sha256(tnds_path.read_bytes()).hexdigest(),
                    "statusManifestSha256": hashlib.sha256(status_path.read_bytes()).hexdigest()}
        write_json(candidate, "structural-validation.json", {"candidateIdentity": identity})
        return candidate

    def national_metadata(self, candidate):
        validation_path = candidate / "structural-validation.json"
        structural_hash = hashlib.sha256(validation_path.read_bytes()).hexdigest()
        return {"stage": "B_NATIONAL_PREPARED", "state": "COMPLETE_NATIONAL_PREPARED_REVIEW_ONLY",
                "producer": producer(), "inputArtifacts": raw_artifacts(),
                "sourceValidity": [{"name": "primary", "retrievedAt": "2026-11-27T10:00:00Z"},
                                   {"name": "tnds", "retrievedAt": "2026-11-27T10:00:00Z"}],
                "assessmentDate": "2026-11-27", "preparationSchema": "v2",
                "structuralValidationSha256": structural_hash,
                "compatibility": {"applicationCommit": COMMIT, "release": {"version": "2.0.0-beta.1", "build": "ATLAS-2.0.0-beta.1-20261025"}},
                "completeness": {"state": "COMPLETE", "bodsRegions": 9, "tndsRegions": 8},
                "application": {"version": "2.0.0-beta.1", "build": "ATLAS-2.0.0-beta.1-20261025"},
                "eligibility": review_eligibility()}

    def test_prepared_national_checkpoint_restores_exact_tree_and_producer(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            candidate = self.make_national_candidate(root)
            manifest_path = root / "checkpoint.json"
            metadata = self.national_metadata(candidate)
            created = create_checkpoint(candidate, manifest_path, metadata)
            restored = verify_checkpoint(candidate, manifest_path, expected_stage="B_NATIONAL_PREPARED",
                                         expected_run_id="888", expected_commit_sha=COMMIT)
            self.assertEqual(restored["fingerprintSha256"], created["fingerprintSha256"])
            self.assertEqual(restored["contentBytes"], created["contentBytes"])
            self.assertFalse(restored["eligibility"]["productionEligible"])

    def test_b0_checkpoint_is_incomplete_and_restorable_before_nptg_materialization(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            candidate = self.make_national_candidate(root)
            import shutil
            shutil.rmtree(candidate / "atlas/data/nptg")
            metadata = self.national_metadata(candidate)
            metadata.update({"stage": "B0_PRE_NPTG", "state": "INCOMPLETE_FOR_PUBLICATION_REVIEW_ONLY",
                             "completeness": {"state": "PRE_NPTG_MATERIALISATION"}})
            manifest_path = root / "b0.json"
            created = create_checkpoint(candidate, manifest_path, metadata)
            restored = verify_checkpoint(candidate, manifest_path, expected_stage="B0_PRE_NPTG", expected_run_id="888", expected_commit_sha=COMMIT)
            self.assertEqual(created["state"], "INCOMPLETE_FOR_PUBLICATION_REVIEW_ONLY")
            self.assertEqual(restored["producer"]["commitSha"], COMMIT)
            self.assertFalse(restored["eligibility"]["publicationEligible"])
            metadata["state"] = "COMPLETE_NATIONAL_PREPARED_REVIEW_ONLY"
            with self.assertRaisesRegex(ValueError, "explicitly identified as incomplete"):
                create_checkpoint(candidate, root / "bad-b0.json", metadata)

    def test_b_checkpoint_requires_independent_nptg_manifest_and_all_shards_to_match(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            candidate = self.make_national_candidate(root)
            nptg_path = candidate / "atlas/data/nptg/manifest.json"
            manifest = json.loads(nptg_path.read_text(encoding="utf-8"))
            manifest["source"]["sourceHash"] = "0" * 64
            write_json(candidate, "atlas/data/nptg/manifest.json", manifest)
            with self.assertRaisesRegex(ValueError, "source identity disagrees"):
                create_checkpoint(candidate, root / "bad-b.json", self.national_metadata(candidate))

    def test_corrupted_or_missing_checkpoint_content_fails_restore(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            candidate = self.make_national_candidate(root)
            manifest_path = root / "checkpoint.json"
            create_checkpoint(candidate, manifest_path, self.national_metadata(candidate))
            (candidate / "atlas/data/bus/manifest.json").write_text("{}\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "file set or SHA-256"):
                verify_checkpoint(candidate, manifest_path, expected_stage="B_NATIONAL_PREPARED", expected_run_id="888", expected_commit_sha=COMMIT)
            (candidate / "atlas/data/bus/manifest.json").unlink()
            with self.assertRaises((FileNotFoundError, ValueError)):
                verify_checkpoint(candidate, manifest_path, expected_stage="B_NATIONAL_PREPARED", expected_run_id="888", expected_commit_sha=COMMIT)

    def test_wrong_producer_or_commit_cannot_restore(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            candidate = self.make_national_candidate(root)
            manifest_path = root / "checkpoint.json"
            create_checkpoint(candidate, manifest_path, self.national_metadata(candidate))
            with self.assertRaisesRegex(ValueError, "producer run mismatch"):
                verify_checkpoint(candidate, manifest_path, expected_stage="B_NATIONAL_PREPARED", expected_run_id="999", expected_commit_sha=COMMIT)
            with self.assertRaisesRegex(ValueError, "producer commit mismatch"):
                verify_checkpoint(candidate, manifest_path, expected_stage="B_NATIONAL_PREPARED", expected_run_id="888", expected_commit_sha="d" * 40)

    def test_stale_validity_and_incomplete_source_artifact_identity_fail_closed(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            candidate = self.make_national_candidate(root)
            metadata = self.national_metadata(candidate)
            metadata["sourceValidity"][0].update({"validFrom": "2026-01-01", "validTo": "2026-11-26"})
            with self.assertRaisesRegex(ValueError, "outside source validity"):
                create_checkpoint(candidate, root / "stale.json", metadata)
            metadata = self.national_metadata(candidate)
            metadata["inputArtifacts"][0].pop("artifactDigest")
            with self.assertRaisesRegex(ValueError, "input artifact identity"):
                create_checkpoint(candidate, root / "bad-artifact.json", metadata)

    def test_review_only_incomplete_ibus_evidence_is_checkpointable_but_never_eligible(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            evidence = root / "ibus-evidence"
            write_json(evidence, "source-quality-review.json", {
                "schema": "atlas-tfl-ibus-source-quality-review-v2", "baseVersion": "20261127",
                "validFrom": "2026-11-26T00:00:00", "validTo": "2026-12-22T00:00:00",
                "sourceContractResult": "INCOMPLETE_UNRESOLVED_PATTERN_EVIDENCE", "runtimeUse": "NONE_REVIEW_ONLY",
                "plannerEligible": False, "publicationEligible": False, "productionEligible": False,
                "patterns": [{"patternIdx": "5329", "orderedReferenceCount": 52, "unresolvedReferenceCount": 1}],
                "sourceObjects": {"Stop_Point_20261127.zip": {"bytes": len(b"raw-ibus"), "sha256": hashlib.sha256(b"raw-ibus").hexdigest()}},
            })
            raw = evidence / "raw/Stop_Point_20261127.zip"
            raw.parent.mkdir(parents=True, exist_ok=True)
            raw.write_bytes(b"raw-ibus")
            metadata = {"stage": "C_IBUS_SOURCE_REVIEW", "state": "INCOMPLETE_REVIEW_ONLY",
                        "producer": producer(), "sourceObjects": {"Stop_Point_20261127.zip": {"bytes": len(b"raw-ibus"), "sha256": hashlib.sha256(b"raw-ibus").hexdigest()}},
                        "sourceValidity": [{"name": "TfL iBus", "validFrom": "2026-11-26", "validTo": "2026-12-22"}],
                        "assessmentDate": "2026-11-30", "completeness": {"state": "INCOMPLETE", "unresolvedReferences": 1},
                        "eligibility": review_eligibility()}
            manifest = root / "ibus-checkpoint.json"
            created = create_checkpoint(evidence, manifest, metadata)
            restored = verify_checkpoint(evidence, manifest, expected_stage="C_IBUS_SOURCE_REVIEW",
                                         expected_run_id="888", expected_commit_sha=COMMIT)
            self.assertEqual(created["state"], "INCOMPLETE_REVIEW_ONLY")
            self.assertEqual(restored["completeness"]["state"], "INCOMPLETE")
            self.assertFalse(restored["eligibility"]["plannerEligible"])

    def test_eligible_flags_are_rejected_at_checkpoint_boundary(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            candidate = self.make_national_candidate(root)
            metadata = self.national_metadata(candidate)
            metadata["eligibility"]["plannerEligible"] = True
            with self.assertRaisesRegex(ValueError, "must remain ineligible"):
                create_checkpoint(candidate, root / "checkpoint.json", metadata)


if __name__ == "__main__":
    unittest.main()

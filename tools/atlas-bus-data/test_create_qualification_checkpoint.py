"""Exact-run and integrity controls for the isolated main qualification checkpoint."""
import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from create_qualification_checkpoint import create_checkpoint


COMMIT = "a" * 40
RUN = "123456789"


def write_json(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, sort_keys=True) + "\n", encoding="utf-8")


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class QualificationCheckpointTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.site = self.root / "site"
        self.evidence = self.root / "evidence"
        self.banks_path = self.root / "banks.json"
        self.release = {"version": "2.0.0-alpha.15", "build": "ATLAS-2.0.0-alpha.15-20260914"}
        generated = "2026-12-14T10:00:00Z"
        self.bus_manifest = self.site / "atlas/data/bus/manifest.json"
        self.tnds_manifest = self.site / "atlas/data/bus-tnds/manifest.json"
        self.nptg_manifest = self.site / "atlas/data/nptg/manifest.json"
        self.status_path = self.site / "atlas/data/status/manifest.json"
        self.release_path = self.site / "atlas/config/atlas-release.json"
        write_json(self.bus_manifest, {"schema": "atlas-prepared-bus-data-v2", "generatedAt": generated})
        write_json(self.tnds_manifest, {"schema": "atlas-prepared-bus-tnds-v1", "generatedAt": generated})
        write_json(self.nptg_manifest, {"schema": "atlas-prepared-nptg-v1", "generatedAt": generated})
        (self.site / "atlas/data/bus/stops.json").write_text("bus", encoding="utf-8")
        (self.site / "atlas/data/bus-tnds/service.json").write_text("tnds", encoding="utf-8")
        (self.site / "atlas/data/nptg/localities.json").write_text("nptg", encoding="utf-8")
        write_json(self.release_path, self.release)
        self.evidence.mkdir(parents=True)
        (self.evidence / "deterministic-atlas-suite.log").write_text("ATLAS Alpha.15 deterministic suite passed.\n", encoding="utf-8")
        original_status = {"schema": "atlas-bus-refresh-status-v1", "status": "validated", "validation": "passed",
                           "candidateGeneratedAt": generated, "repositoryCommit": COMMIT, "workflowRun": RUN,
                           "diagnosticOnly": False, "reviewOnly": False, "productionEligible": True,
                           "publicationEligible": True, "plannerEligible": True}
        write_json(self.status_path, original_status)
        self.validation = self.evidence / "candidate-validation.json"
        validation = {"candidateIdentity": {"repositoryCommit": COMMIT, "workflowRun": RUN,
                      "candidateGeneratedAt": generated, "release": self.release,
                      "busManifestSha256": sha256(self.bus_manifest), "tndsManifestSha256": sha256(self.tnds_manifest),
                      "statusManifestSha256": sha256(self.status_path)}}
        write_json(self.validation, validation)
        self.github = self.evidence / "github-run-evidence.json"
        write_json(self.github, {"state": "passed", "repository": "joerfreeman02/transport-planner-toolkit",
                   "commitSha": COMMIT, "ref": "refs/heads/main", "runId": RUN, "runAttempt": "1",
                   "event": "workflow_dispatch", "workflowPath": ".github/workflows/atlas-bus-production-qualification.yml",
                   "workflowId": "99", "stepName": "Run deterministic ATLAS checks", "stepConclusion": "success",
                   "testLogSha256": sha256(self.evidence / "deterministic-atlas-suite.log")})
        config = {"schema": "atlas-qualification-five-root-bank-config-v1", "banks": []}
        for bank_id in ("A", "B"):
            roots = []
            for index in range(1, 6):
                root_id = f"{bank_id}{index}"
                slug = f"atlas-tnds-{root_id.lower()}"
                roots.append({"id": root_id, "repository": f"joerfreeman02/{slug}", "siteUrl": f"https://joerfreeman02.github.io/{slug}/"})
            config["banks"].append({"id": bank_id, "roots": roots})
        write_json(self.banks_path, config)
        write_json(self.evidence / "root-health.json", {"schema": "atlas-qualification-root-health-v1", "state": "passed", "rootCount": 10,
                   "roots": [{**root, "state": "healthy"} for bank in config["banks"] for root in bank["roots"]]})
        shared_tnds = "c" * 64
        self.primary = self.evidence / "capacity-primary-bank.json"
        self.alternate = self.evidence / "capacity-alternate-bank.json"
        for output, bank_id in ((self.primary, "A"), (self.alternate, "B")):
            write_json(output, {"diagnosticSchema": "atlas-publication-capacity-diagnostic-v3",
                "tnds": {"coverage": "complete-national-region-set", "candidateBankId": bank_id, "sha256": shared_tnds},
                "proposedPublication": {"allocationMode": "service-shard-balanced-v1", "bankRootCount": 5,
                    "allRootsFitSafeLimit": True, "roots": [{"id": f"{bank_id}{index}", "fit": True} for index in range(1, 6)]}})
        eligibility = {"state": "passed", "mode": "production", "checks": {
            "sourceAndStructuralValidation": {"reportSha256": sha256(self.validation), "candidateIdentity": validation["candidateIdentity"]},
            "deterministicAtlasSuite": {"evidenceSha256": sha256(self.github), "testLogSha256": sha256(self.evidence / "deterministic-atlas-suite.log")},
            "boundedPublicationCapacity": {"reportSha256": sha256(self.primary), "alternateBankReportSha256": sha256(self.alternate), "candidateBanks": ["A", "B"]}}}
        write_json(self.evidence / "eligibility-evidence.json", eligibility)
        final_status = {**original_status, "eligibilityEvidence": eligibility}
        write_json(self.status_path, final_status)

    def tearDown(self):
        self.temp.cleanup()

    def test_checkpoint_binds_main_candidate_and_two_balanced_banks(self):
        result = create_checkpoint(self.site, self.evidence, self.banks_path, run_id=RUN,
                                   run_attempt="1", commit_sha=COMMIT, ref="refs/heads/main")
        self.assertEqual(result["schema"], "atlas-main-production-qualification-checkpoint-v1")
        self.assertEqual(result["state"], "technically-qualified")
        self.assertEqual(result["publicationAuthority"], "not-authorized")
        self.assertEqual(result["qualification"]["banks"], ["A", "B"])

    def test_rejects_retry_and_non_main_candidates(self):
        for kwargs in ({"run_attempt": "2", "ref": "refs/heads/main"},
                       {"run_attempt": "1", "ref": "refs/heads/feature"}):
            with self.subTest(kwargs=kwargs), self.assertRaisesRegex(ValueError, "exact main-ref run identity"):
                create_checkpoint(self.site, self.evidence, self.banks_path, run_id=RUN,
                                  commit_sha=COMMIT, **kwargs)

    def test_rejects_mismatched_alternate_capacity_hash(self):
        report = json.loads(self.alternate.read_text(encoding="utf-8"))
        report["proposedPublication"]["roots"][0]["fit"] = False
        write_json(self.alternate, report)
        with self.assertRaisesRegex(ValueError, "balanced, same-payload five-root capacity"):
            create_checkpoint(self.site, self.evidence, self.banks_path, run_id=RUN,
                              run_attempt="1", commit_sha=COMMIT, ref="refs/heads/main")


if __name__ == "__main__":
    unittest.main()

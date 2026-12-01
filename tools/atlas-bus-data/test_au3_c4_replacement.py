from __future__ import annotations

import copy
import unittest

from au3_c4_replacement import (
    BRANCH, ORIGINAL_COMMIT_SHA, ORIGINAL_RESERVATION_DIGEST, ORIGINAL_RESERVATION_ID,
    PRIMARY_SOURCE_DIGEST, REPLAY_MARKER, REPLACEMENT_MARKER, REPOSITORY, TNDS_SOURCE_DIGEST,
    validate_replacement_authorization,
)

INTEGRATION_SHA = "b" * 40
CURRENT_SHA = "c" * 40
REPO_ID = 6789
AUTH = {
    "schema": "atlas-au3-c4-replacement-authorization-v1",
    "authorizationId": "AU-3-C4-REPLACEMENT-2026-12-01-01",
    "state": "CONSUMED_SINGLE_USE", "branch": BRANCH, "expectedParentSha": INTEGRATION_SHA,
    "integrationRunId": "77777", "integrationCommitSha": INTEGRATION_SHA,
    "originalReservationArtifactId": ORIGINAL_RESERVATION_ID,
    "originalReservationDigest": ORIGINAL_RESERVATION_DIGEST,
    "originalRunId": "46652126883", "originalCommitSha": ORIGINAL_COMMIT_SHA,
    "originalRunAttempt": "1", "sourceWorkflowRunId": "45980750752",
    "primaryArtifactId": "15189771956", "primaryArtifactDigest": PRIMARY_SOURCE_DIGEST,
    "tndsArtifactId": "15191935225", "tndsArtifactDigest": TNDS_SOURCE_DIGEST,
    "approval": "Joint TD and Product Owner instruction dated 2026-12-01",
    "admissionDecision": "one zero-cost attempt; technical storage admission remains unverified",
}


def integration_run() -> dict:
    return {"id": 77777, "head_sha": INTEGRATION_SHA, "head_branch": BRANCH, "status": "completed",
            "conclusion": "success", "run_attempt": 1,
            "repository": {"full_name": REPOSITORY, "id": REPO_ID}}


def original_run() -> dict:
    return {"id": 46652126883, "head_sha": ORIGINAL_COMMIT_SHA, "head_branch": BRANCH,
            "status": "completed", "conclusion": "failure", "run_attempt": 1,
            "repository": {"full_name": REPOSITORY, "id": REPO_ID}}


def original_artifact() -> dict:
    return {"id": int(ORIGINAL_RESERVATION_ID), "name": "atlas-au3-c3-national-replay-reservation",
            "digest": ORIGINAL_RESERVATION_DIGEST, "size_in_bytes": 454, "expired": False,
            "workflow_run": {"id": 46652126883, "repository_id": REPO_ID, "head_repository_id": REPO_ID,
                             "head_branch": BRANCH, "head_sha": ORIGINAL_COMMIT_SHA}}


def integration_jobs() -> list[dict]:
    names = ("exact-sha-regression", "provisioned-storage-preflight", "pinned-historical-source-integrity",
             "b0-create-and-upload", "b0-independent-restore-and-b-verify",
             "c4-artifact-identity-integration", "c4-artifact-identity-restore")
    return [{"name": name, "conclusion": "success"} for name in names]


def original_jobs() -> list[dict]:
    return [{"name": "c3-national-replay-reservation", "conclusion": "failure"},
            {"name": "c3-national-historical-replay", "conclusion": "skipped"},
            {"name": "c3-national-independent-restore", "conclusion": "skipped"}]


def validate(**overrides):
    values = {
        "manifest": copy.deepcopy(AUTH),
        "commit_message": f"{REPLACEMENT_MARKER} {REPLAY_MARKER}",
        "current_branch": BRANCH, "current_commit_sha": CURRENT_SHA,
        "commit_parent_sha": INTEGRATION_SHA, "event_before_sha": INTEGRATION_SHA,
        "run_attempt": 1, "repository_id": REPO_ID,
        "integration_run": integration_run(), "integration_jobs": integration_jobs(),
        "original_run": original_run(), "original_jobs": original_jobs(),
        "original_reservation_artifact": original_artifact(),
    }
    values.update(overrides)
    return validate_replacement_authorization(**values)


class ReplacementAuthorizationTests(unittest.TestCase):
    def test_accepts_exact_single_use_lineage(self):
        result = validate()
        self.assertEqual(result["singleUseParentSha"], INTEGRATION_SHA)
        self.assertEqual(result["originalReservationArtifactId"], ORIGINAL_RESERVATION_ID)

    def test_absent_replacement_approval_blocks_even_with_ordinary_c3_markers(self):
        with self.assertRaisesRegex(ValueError, "markers"):
            validate(commit_message="[AU-3-C3-CONTROLLED-REPLAY] [AU-3-C3-ZERO-COST-ATTEMPT-APPROVED]")

    def test_wrong_branch_attempt_or_parent_blocks(self):
        with self.assertRaisesRegex(ValueError, "branch"):
            validate(current_branch="main")
        with self.assertRaisesRegex(ValueError, "attempt 1"):
            validate(run_attempt=2)
        with self.assertRaisesRegex(ValueError, "parent checkpoint"):
            validate(event_before_sha="d" * 40)
        with self.assertRaisesRegex(ValueError, "parent checkpoint"):
            validate(commit_parent_sha="d" * 40)

    def test_original_reservation_mismatch_blocks(self):
        manifest = copy.deepcopy(AUTH)
        manifest["originalReservationArtifactId"] = "999"
        with self.assertRaisesRegex(ValueError, "preserved lineage"):
            validate(manifest=manifest)
        artifact = original_artifact()
        artifact["id"] = 999
        with self.assertRaisesRegex(ValueError, "artifact ID"):
            validate(original_reservation_artifact=artifact)

    def test_incomplete_integration_run_or_jobs_blocks(self):
        run = integration_run()
        run["conclusion"] = "failure"
        with self.assertRaisesRegex(ValueError, "integration run"):
            validate(integration_run=run)
        jobs = integration_jobs()
        jobs[0]["conclusion"] = "failure"
        with self.assertRaisesRegex(ValueError, "integration evidence"):
            validate(integration_jobs=jobs)

    def test_original_attempt_must_prove_national_preparation_never_started(self):
        jobs = original_jobs()
        jobs[1]["conclusion"] = "failure"
        with self.assertRaisesRegex(ValueError, "not confirmed"):
            validate(original_jobs=jobs)

    def test_missing_or_altered_manifest_identity_fails_closed(self):
        manifest = copy.deepcopy(AUTH)
        del manifest["authorizationId"]
        with self.assertRaisesRegex(ValueError, "missing or unexpected"):
            validate(manifest=manifest)
        manifest = copy.deepcopy(AUTH)
        manifest["unexpected"] = True
        with self.assertRaisesRegex(ValueError, "missing or unexpected"):
            validate(manifest=manifest)


if __name__ == "__main__":
    unittest.main()

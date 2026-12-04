from __future__ import annotations

import copy
import unittest

from au3_c4_replacement import (
    BRANCH, FAILED_AUTHORIZED_ATTEMPT_COMMIT_SHA, FAILED_AUTHORIZED_ATTEMPT_RUN_ID,
    ORIGINAL_COMMIT_SHA, ORIGINAL_RESERVATION_DIGEST, ORIGINAL_RESERVATION_ID,
    PREVIOUS_NATIONAL_ATTEMPT_COMMIT_SHA, PREVIOUS_NATIONAL_ATTEMPT_RUN_ID,
    PREVIOUS_REST_AUTHORIZATION_ID, REST_NATIONAL_MARKER,
    PRIMARY_SOURCE_DIGEST, REPOSITORY, REST_AUTHORIZATION_ID,
    REST_REHEARSAL_ARTIFACT_DIGEST, REST_REHEARSAL_ARTIFACT_ID, TNDS_SOURCE_DIGEST,
    validate_rest_admission_authorization,
)

REPO_ID = 6789
PARENT = "b" * 40
CURRENT = "c" * 40
REHEARSAL_RUN_ID = "88888"


def workflow_run(run_id: str, sha: str, conclusion: str) -> dict:
    return {
        "id": int(run_id), "head_sha": sha, "head_branch": BRANCH, "status": "completed",
        "conclusion": conclusion, "run_attempt": 1,
        "repository": {"full_name": REPOSITORY, "id": REPO_ID},
    }


def artifact(artifact_id: str, name: str, digest: str, run_id: str, sha: str) -> dict:
    return {
        "id": int(artifact_id), "name": name, "digest": digest, "size_in_bytes": 696, "expired": False,
        "workflow_run": {
            "id": int(run_id), "repository_id": REPO_ID, "head_repository_id": REPO_ID,
            "head_branch": BRANCH, "head_sha": sha,
        },
    }


def jobs(rows: dict[str, str]) -> list[dict]:
    return [{"name": name, "conclusion": conclusion} for name, conclusion in rows.items()]


def fixture() -> dict:
    manifest = {
        "schema": "atlas-au3-c4-rest-admission-authorization-v1",
        "authorizationId": REST_AUTHORIZATION_ID,
        "state": "CONSUMED_SINGLE_USE",
        "branch": BRANCH,
        "expectedParentSha": PARENT,
        "rehearsalRunId": REHEARSAL_RUN_ID,
        "rehearsalCommitSha": PARENT,
        "recoveredArtifactId": REST_REHEARSAL_ARTIFACT_ID,
        "recoveredArtifactDigest": REST_REHEARSAL_ARTIFACT_DIGEST,
        "recoveredArtifactRunId": FAILED_AUTHORIZED_ATTEMPT_RUN_ID,
        "recoveredArtifactCommitSha": FAILED_AUTHORIZED_ATTEMPT_COMMIT_SHA,
        "priorAuthorizationId": "AU-3-C4-REPLACEMENT-2026-12-04-01",
        "priorAttemptRunId": FAILED_AUTHORIZED_ATTEMPT_RUN_ID,
        "priorAttemptCommitSha": FAILED_AUTHORIZED_ATTEMPT_COMMIT_SHA,
        "priorAttemptOutcome": "reservation uploaded and API-verified; immediate actions/download-artifact restore returned Not Found; replay skipped",
        "previousNationalAuthorizationId": PREVIOUS_REST_AUTHORIZATION_ID,
        "previousNationalAttemptRunId": PREVIOUS_NATIONAL_ATTEMPT_RUN_ID,
        "previousNationalAttemptCommitSha": PREVIOUS_NATIONAL_ATTEMPT_COMMIT_SHA,
        "previousNationalAttemptOutcome": "one-use admission passed; pinned primary restored; candidate stopped on missing artifact_identity import; no TNDS preparation or national B0/B; replay and capacity unavailable",
        "originalRunId": "46652126883",
        "originalCommitSha": ORIGINAL_COMMIT_SHA,
        "originalReservationArtifactId": ORIGINAL_RESERVATION_ID,
        "originalReservationDigest": ORIGINAL_RESERVATION_DIGEST,
        "sourceWorkflowRunId": "45980750752",
        "primaryArtifactId": "15189771956",
        "primaryArtifactDigest": PRIMARY_SOURCE_DIGEST,
        "tndsArtifactId": "15191935225",
        "tndsArtifactDigest": TNDS_SOURCE_DIGEST,
        "approval": "Product Owner and Technical Director national pipeline completion instruction dated 2026-12-04",
        "admissionDecision": "one exact corrected national historical execution; existing free infrastructure only; no retry authorized",
    }
    return {
        "manifest": manifest,
        "commit_message": REST_NATIONAL_MARKER + " [AU-3-C4-CONTROLLED-REPLAY]",
        "current_branch": BRANCH, "current_commit_sha": CURRENT, "commit_parent_sha": PARENT,
        "event_before_sha": PARENT, "run_attempt": 1, "repository_id": REPO_ID,
        "rehearsal_run": workflow_run(REHEARSAL_RUN_ID, PARENT, "success"),
        "rehearsal_jobs": jobs({
            "exact-sha-regression": "success", "provisioned-storage-preflight": "success",
            "pinned-historical-source-integrity": "success", "c4-rest-admission-rehearsal": "success",
        }),
        "original_run": workflow_run("46652126883", ORIGINAL_COMMIT_SHA, "failure"),
        "original_jobs": jobs({
            "c3-national-replay-reservation": "failure", "c3-national-historical-replay": "skipped",
            "c3-national-independent-restore": "skipped",
        }),
        "original_reservation_artifact": artifact(
            ORIGINAL_RESERVATION_ID, "atlas-au3-c3-national-replay-reservation",
            ORIGINAL_RESERVATION_DIGEST, "46652126883", ORIGINAL_COMMIT_SHA,
        ),
        "previous_c4_run": workflow_run("46676153059", "8e658bf1bae227c9e41443d01002e09173f44425", "failure"),
        "previous_c4_jobs": jobs({
            "c4-replacement-reservation": "failure", "c4-national-historical-replay": "skipped",
            "c4-national-independent-restore": "skipped",
        }),
        "previous_c4_artifacts": {"artifacts": []},
        "recovered_attempt_run": workflow_run(
            FAILED_AUTHORIZED_ATTEMPT_RUN_ID, FAILED_AUTHORIZED_ATTEMPT_COMMIT_SHA, "failure",
        ),
        "recovered_attempt_jobs": jobs({
            "c4-replacement-reservation": "failure", "c4-national-historical-replay": "skipped",
            "c4-national-independent-restore": "skipped",
        }),
        "recovered_attempt_artifact": artifact(
            REST_REHEARSAL_ARTIFACT_ID,
            "atlas-au3-c4-replacement-reservation-" + FAILED_AUTHORIZED_ATTEMPT_RUN_ID,
            REST_REHEARSAL_ARTIFACT_DIGEST, FAILED_AUTHORIZED_ATTEMPT_RUN_ID,
            FAILED_AUTHORIZED_ATTEMPT_COMMIT_SHA,
        ),
        "previous_national_attempt_run": workflow_run(
            PREVIOUS_NATIONAL_ATTEMPT_RUN_ID, PREVIOUS_NATIONAL_ATTEMPT_COMMIT_SHA, "failure",
        ),
        "previous_national_attempt_jobs": jobs({
            "c4-replacement-reservation": "success",
            "c4-national-historical-replay / Compose or restore immutable review candidate": "failure",
            "c4-national-independent-restore": "failure",
        }),
        "previous_national_attempt_artifacts": {"artifacts": [
            {"name": "atlas-au3-readonly-preflight-47309800362"},
            {"name": "atlas-au3-c3-b0-rehearsal-47309800362"},
            {"name": "atlas-au3-c3-b-rehearsal-47309800362"},
        ]},
    }


def validate(**overrides):
    values = fixture()
    values.update(overrides)
    return validate_rest_admission_authorization(**values)


class RestAdmissionTests(unittest.TestCase):
    def test_accepts_only_exact_reviewed_rehearsal_parent_and_closed_history(self):
        result = validate()
        self.assertEqual(result["authorizationId"], REST_AUTHORIZATION_ID)
        self.assertEqual(result["singleUseParentSha"], PARENT)
        self.assertTrue(result["nationalReplayAuthorized"])

    def test_wrong_marker_parent_or_attempt_cannot_consume_authorization(self):
        with self.assertRaisesRegex(ValueError, "markers"):
            validate(commit_message="[AU-3-C4-FRIDAY-REPLAY-APPROVED] [AU-3-C4-CONTROLLED-REPLAY]")
        with self.assertRaisesRegex(ValueError, "parent"):
            validate(event_before_sha="d" * 40)
        with self.assertRaisesRegex(ValueError, "attempt 1"):
            validate(run_attempt=2)

    def test_failed_or_mismatched_rest_admission_blocks(self):
        run = workflow_run(REHEARSAL_RUN_ID, PARENT, "failure")
        with self.assertRaisesRegex(ValueError, "REST artifact rehearsal"):
            validate(rehearsal_run=run)
        rows = jobs({
            "exact-sha-regression": "success", "provisioned-storage-preflight": "success",
            "pinned-historical-source-integrity": "success", "c4-rest-admission-rehearsal": "failure",
        })
        with self.assertRaisesRegex(ValueError, "required source/regression"):
            validate(rehearsal_jobs=rows)

    def test_wrong_or_expired_recovered_archive_blocks(self):
        bad = copy.deepcopy(fixture()["recovered_attempt_artifact"])
        bad["digest"] = "sha256:" + ("0" * 64)
        with self.assertRaisesRegex(ValueError, "digest"):
            validate(recovered_attempt_artifact=bad)
        bad = copy.deepcopy(fixture()["recovered_attempt_artifact"])
        bad["expired"] = True
        with self.assertRaisesRegex(ValueError, "expired"):
            validate(recovered_attempt_artifact=bad)

    def test_prior_failed_attempts_must_remain_closed(self):
        rows = fixture()["recovered_attempt_jobs"]
        rows[1]["conclusion"] = "success"
        with self.assertRaisesRegex(ValueError, "not confirmed without replay"):
            validate(recovered_attempt_jobs=rows)

    def test_previous_consumed_national_attempt_must_be_terminal_and_without_national_checkpoint(self):
        rows = fixture()["previous_national_attempt_jobs"]
        rows[1]["conclusion"] = "success"
        with self.assertRaisesRegex(ValueError, "candidate runtime gate"):
            validate(previous_national_attempt_jobs=rows)
        artifacts = {"artifacts": [{"name": "atlas-au3-c3-b0-national-47309800362"}]}
        with self.assertRaisesRegex(ValueError, "national B0 or B checkpoint"):
            validate(previous_national_attempt_artifacts=artifacts)

    def test_manifest_rejects_scope_expansion(self):
        manifest = copy.deepcopy(fixture()["manifest"])
        manifest["admissionDecision"] = "retry until it works"
        with self.assertRaisesRegex(ValueError, "overstates"):
            validate(manifest=manifest)


if __name__ == "__main__":
    unittest.main()

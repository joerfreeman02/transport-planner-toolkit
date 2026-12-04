"""Fail-closed admission checks for the Friday AU-3-C4 replacement attempt."""
from __future__ import annotations

from collections.abc import Mapping, Sequence

from artifact_identity import normalize_sha256, verify_artifact_identity

BRANCH = "codex/atlas-auto-updater-au3-c3-20261130"
REPOSITORY = "joerfreeman02/transport-planner-toolkit"
ORIGINAL_RESERVATION_ID = "15491061602"
ORIGINAL_RESERVATION_NAME = "atlas-au3-c3-national-replay-reservation"
ORIGINAL_RESERVATION_DIGEST = "sha256:178a09de8f70eb4c2d24edab5ef3e5def8d0832f7414d4c0f5e35336b274a817"
ORIGINAL_RUN_ID = "46652126883"
ORIGINAL_COMMIT_SHA = "94e92595c6d4db8da188b5f477251791cd72f516"
PRIMARY_SOURCE_ID = "15189771956"
PRIMARY_SOURCE_DIGEST = "sha256:0ce5d2e363e1ac44786bc5f384a9f71f809940207bd7cb1e91dff8a9c5c1fe5c"
TNDS_SOURCE_ID = "15191935225"
TNDS_SOURCE_DIGEST = "sha256:201c2b47e2ee8c817f48ddc21b843528e5d62f76c386659d2d0196b4c09e482d"
PREVIOUS_C4_AUTHORIZATION_ID = "AU-3-C4-REPLACEMENT-2026-12-01-01"
PREVIOUS_C4_RUN_ID = "46676153059"
PREVIOUS_C4_COMMIT_SHA = "8e658bf1bae227c9e41443d01002e09173f44425"
REPLACEMENT_MARKER = "[AU-3-C4-FRIDAY-REPLAY-APPROVED]"
REPLAY_MARKER = "[AU-3-C4-CONTROLLED-REPLAY]"
REST_REHEARSAL_MARKER = "[AU-3-C4-REST-ADMISSION-REHEARSAL]"
REST_REPLACEMENT_MARKER = "[AU-3-C4-REST-REPLAY-APPROVED]"
REST_AUTHORIZATION_ID = "AU-3-C4-REST-REPLACEMENT-2026-12-04-03"
REST_REHEARSAL_ARTIFACT_ID = "15825491457"
REST_REHEARSAL_ARTIFACT_DIGEST = "sha256:c27587500dafc935e644895fff713639d88d042a73cb40cecaac9269494d136f"
FAILED_AUTHORIZED_ATTEMPT_RUN_ID = "47301404851"
FAILED_AUTHORIZED_ATTEMPT_COMMIT_SHA = "a2af14e3a3fe4ba107ebf3edbc405710fab52c01"
PREVIOUS_REST_AUTHORIZATION_ID = "AU-3-C4-REST-REPLACEMENT-2026-12-04-02"
PREVIOUS_NATIONAL_ATTEMPT_RUN_ID = "47309800362"
PREVIOUS_NATIONAL_ATTEMPT_COMMIT_SHA = "445e4db79f6c3243d571e3446b01c3a9f412d379"
REST_NATIONAL_MARKER = "[AU-3-C4-NATIONAL-COMPLETION-APPROVED]"

_REQUIRED_INTEGRATION_JOBS = {
    "exact-sha-regression", "provisioned-storage-preflight", "pinned-historical-source-integrity",
    "b0-create-and-upload", "b0-independent-restore-and-b-verify",
    "c4-artifact-identity-integration", "c4-artifact-identity-restore",
}


def _successful_run(run: Mapping[str, object], *, run_id: str, sha: str, branch: str, repo: str, repo_id: str, attempt: str) -> bool:
    repository = run.get("repository")
    return (str(run.get("id")) == run_id and run.get("head_sha") == sha and run.get("head_branch") == branch
            and run.get("status") == "completed" and run.get("conclusion") == "success"
            and str(run.get("run_attempt")) == attempt and isinstance(repository, Mapping)
            and repository.get("full_name") == repo and str(repository.get("id")) == repo_id)


def _job_conclusions(jobs: Sequence[Mapping[str, object]]) -> dict[str, str | None]:
    return {str(job.get("name")): job.get("conclusion") for job in jobs}


def validate_replacement_authorization(
    manifest: Mapping[str, object], *,
    commit_message: str,
    current_branch: str,
    current_commit_sha: str,
    commit_parent_sha: str,
    event_before_sha: str,
    run_attempt: object,
    repository_id: object,
    integration_run: Mapping[str, object],
    integration_jobs: Sequence[Mapping[str, object]],
    original_run: Mapping[str, object],
    original_jobs: Sequence[Mapping[str, object]],
    original_reservation_artifact: Mapping[str, object],
    previous_c4_run: Mapping[str, object],
    previous_c4_jobs: Sequence[Mapping[str, object]],
    previous_c4_artifacts: Mapping[str, object],
) -> dict[str, object]:
    """Validate the new Friday authorization and both closed attempts."""
    required = {
        "schema", "authorizationId", "state", "branch", "expectedParentSha", "integrationRunId",
        "integrationCommitSha", "originalReservationArtifactId", "originalReservationDigest",
        "originalRunId", "originalCommitSha", "originalRunAttempt", "sourceWorkflowRunId",
        "primaryArtifactId", "primaryArtifactDigest", "tndsArtifactId", "tndsArtifactDigest",
        "previousC4AuthorizationId", "previousC4RunId", "previousC4CommitSha", "previousC4Outcome",
        "approval", "admissionDecision",
    }
    if not isinstance(manifest, Mapping) or set(manifest) != required:
        raise ValueError("C4 replacement authorization manifest has missing or unexpected fields.")
    if (manifest.get("schema") != "atlas-au3-c4-replacement-authorization-v2"
            or manifest.get("state") != "CONSUMED_SINGLE_USE"
            or manifest.get("authorizationId") != "AU-3-C4-REPLACEMENT-2026-12-04-01"
            or manifest.get("approval") != "Joint TD and Product Owner instruction dated 2026-12-04"):
        raise ValueError("Friday C4 replacement approval identity is missing or unexpected.")
    if manifest.get("admissionDecision") != "one new controlled national historical attempt; free infrastructure only; no further attempt authorized":
        raise ValueError("C4 replacement admission decision overstates or changes the approved risk.")
    previous_fixed = {
        "previousC4AuthorizationId": PREVIOUS_C4_AUTHORIZATION_ID,
        "previousC4RunId": PREVIOUS_C4_RUN_ID,
        "previousC4CommitSha": PREVIOUS_C4_COMMIT_SHA,
        "previousC4Outcome": "reservation step failed before upload; national jobs skipped",
    }
    for key, value in previous_fixed.items():
        if manifest.get(key) != value:
            raise ValueError(f"C4 Friday manifest has incorrect closed-attempt lineage: {key}.")
    if manifest.get("branch") != BRANCH or current_branch != BRANCH:
        raise ValueError("C4 replacement branch is not the approved branch.")
    if str(run_attempt) != "1":
        raise ValueError("C4 replacement is restricted to workflow attempt 1.")
    expected_parent = str(manifest.get("expectedParentSha") or "")
    if (not expected_parent or expected_parent != event_before_sha or expected_parent != commit_parent_sha
            or manifest.get("integrationCommitSha") != expected_parent):
        raise ValueError("C4 single-use parent checkpoint does not match the exact pushed event and integration head.")
    if not current_commit_sha or current_commit_sha == expected_parent:
        raise ValueError("C4 replacement trigger commit identity is invalid.")
    if REPLACEMENT_MARKER not in commit_message or REPLAY_MARKER not in commit_message:
        raise ValueError("C4 replacement-specific approval markers are missing.")
    if "[AU-3-C3-CONTROLLED-REPLAY]" in commit_message or "[AU-3-C3-ZERO-COST-ATTEMPT-APPROVED]" in commit_message:
        raise ValueError("Ordinary C3 markers cannot authorize the C4 replacement attempt.")

    fixed = {
        "originalReservationArtifactId": ORIGINAL_RESERVATION_ID,
        "originalReservationDigest": ORIGINAL_RESERVATION_DIGEST,
        "originalRunId": ORIGINAL_RUN_ID,
        "originalCommitSha": ORIGINAL_COMMIT_SHA,
        "originalRunAttempt": "1",
        "sourceWorkflowRunId": "45980750752",
        "primaryArtifactId": PRIMARY_SOURCE_ID,
        "primaryArtifactDigest": PRIMARY_SOURCE_DIGEST,
        "tndsArtifactId": TNDS_SOURCE_ID,
        "tndsArtifactDigest": TNDS_SOURCE_DIGEST,
    }
    for key, value in fixed.items():
        if manifest.get(key) != value:
            raise ValueError(f"C4 replacement manifest has incorrect preserved lineage: {key}.")
    for key in ("originalReservationDigest", "primaryArtifactDigest", "tndsArtifactDigest"):
        if normalize_sha256(manifest.get(key), field=key) != fixed[key]:
            raise ValueError(f"C4 replacement manifest has invalid pinned digest: {key}.")

    repo_id = str(repository_id)
    integration_run_id = str(manifest.get("integrationRunId") or "")
    if not integration_run_id or not _successful_run(
        integration_run, run_id=integration_run_id, sha=expected_parent, branch=BRANCH,
        repo=REPOSITORY, repo_id=repo_id, attempt="1",
    ):
        raise ValueError("Exact-head hosted artifact integration run is not a successful attempt-1 run.")
    integration_conclusions = _job_conclusions(integration_jobs)
    if any(integration_conclusions.get(name) != "success" for name in _REQUIRED_INTEGRATION_JOBS):
        raise ValueError("Exact-head hosted integration evidence is incomplete or contains a failed job.")

    if (not isinstance(original_run, Mapping) or str(original_run.get("id")) != ORIGINAL_RUN_ID
            or original_run.get("head_sha") != ORIGINAL_COMMIT_SHA or original_run.get("status") != "completed"
            or original_run.get("conclusion") != "failure" or str(original_run.get("run_attempt")) != "1"
            or original_run.get("head_branch") != BRANCH):
        raise ValueError("Original C3 failure run identity or terminal status mismatch.")
    original_repository = original_run.get("repository")
    if (not isinstance(original_repository, Mapping) or original_repository.get("full_name") != REPOSITORY
            or str(original_repository.get("id")) != repo_id):
        raise ValueError("Original C3 failure repository identity mismatch.")
    original_conclusions = _job_conclusions(original_jobs)
    if (original_conclusions.get("c3-national-replay-reservation") != "failure"
            or original_conclusions.get("c3-national-historical-replay") != "skipped"
            or original_conclusions.get("c3-national-independent-restore") != "skipped"):
        raise ValueError("Original C3 reservation failure and skipped national jobs are not confirmed.")

    if (not isinstance(previous_c4_run, Mapping) or str(previous_c4_run.get("id")) != PREVIOUS_C4_RUN_ID
            or previous_c4_run.get("head_sha") != PREVIOUS_C4_COMMIT_SHA
            or previous_c4_run.get("status") != "completed" or previous_c4_run.get("conclusion") != "failure"
            or str(previous_c4_run.get("run_attempt")) != "1" or previous_c4_run.get("head_branch") != BRANCH):
        raise ValueError("Previous C4 failure run identity or terminal status mismatch.")
    previous_repository = previous_c4_run.get("repository")
    if (not isinstance(previous_repository, Mapping) or previous_repository.get("full_name") != REPOSITORY
            or str(previous_repository.get("id")) != repo_id):
        raise ValueError("Previous C4 failure repository identity mismatch.")
    previous_conclusions = _job_conclusions(previous_c4_jobs)
    if (previous_conclusions.get("c4-replacement-reservation") != "failure"
            or previous_conclusions.get("c4-national-historical-replay") != "skipped"
            or previous_conclusions.get("c4-national-independent-restore") != "skipped"):
        raise ValueError("Previous C4 reservation failure and skipped national jobs are not confirmed.")
    previous_artifacts = previous_c4_artifacts.get("artifacts")
    if not isinstance(previous_artifacts, list) or any(
        isinstance(item, Mapping) and str(item.get("name", "")).startswith("atlas-au3-c4-replacement-reservation-")
        for item in previous_artifacts
    ):
        raise ValueError("Previous C4 attempt must remain recorded without a durable replacement reservation.")

    verify_artifact_identity(
        original_reservation_artifact, original_run,
        expected_id=ORIGINAL_RESERVATION_ID, expected_name=ORIGINAL_RESERVATION_NAME,
        expected_digest=ORIGINAL_RESERVATION_DIGEST, expected_run_id=ORIGINAL_RUN_ID,
        expected_commit_sha=ORIGINAL_COMMIT_SHA, expected_branch=BRANCH,
        expected_repository=REPOSITORY, expected_repository_id=repo_id, expected_attempt="1",
    )
    return {
        "authorizationId": manifest["authorizationId"],
        "singleUseParentSha": expected_parent,
        "integrationRunId": integration_run_id,
        "originalReservationArtifactId": ORIGINAL_RESERVATION_ID,
        "originalRunId": ORIGINAL_RUN_ID,
        "previousC4AuthorizationId": PREVIOUS_C4_AUTHORIZATION_ID,
        "previousC4RunId": PREVIOUS_C4_RUN_ID,
    }


def validate_rest_admission_authorization(
    manifest: Mapping[str, object], *, commit_message: str, current_branch: str,
    current_commit_sha: str, commit_parent_sha: str, event_before_sha: str,
    run_attempt: object, repository_id: object, rehearsal_run: Mapping[str, object],
    rehearsal_jobs: Sequence[Mapping[str, object]], original_run: Mapping[str, object],
    original_jobs: Sequence[Mapping[str, object]], original_reservation_artifact: Mapping[str, object],
    previous_c4_run: Mapping[str, object], previous_c4_jobs: Sequence[Mapping[str, object]],
    previous_c4_artifacts: Mapping[str, object], recovered_attempt_run: Mapping[str, object],
    recovered_attempt_jobs: Sequence[Mapping[str, object]], recovered_attempt_artifact: Mapping[str, object],
    previous_national_attempt_run: Mapping[str, object],
    previous_national_attempt_jobs: Sequence[Mapping[str, object]],
    previous_national_attempt_artifacts: Mapping[str, object],
) -> dict[str, object]:
    """Admit one new run from a REST-verified historical artifact and fresh approval."""
    required = {
        "schema", "authorizationId", "state", "branch", "expectedParentSha", "rehearsalRunId",
        "rehearsalCommitSha", "recoveredArtifactId", "recoveredArtifactDigest", "recoveredArtifactRunId",
        "recoveredArtifactCommitSha", "priorAuthorizationId", "priorAttemptRunId", "priorAttemptCommitSha",
        "priorAttemptOutcome", "originalRunId", "originalCommitSha", "originalReservationArtifactId",
        "originalReservationDigest", "sourceWorkflowRunId", "primaryArtifactId", "primaryArtifactDigest",
        "tndsArtifactId", "tndsArtifactDigest", "previousNationalAuthorizationId",
        "previousNationalAttemptRunId", "previousNationalAttemptCommitSha", "previousNationalAttemptOutcome",
        "approval", "admissionDecision",
    }
    if not isinstance(manifest, Mapping) or set(manifest) != required:
        raise ValueError("REST C4 authorization manifest has missing or unexpected fields.")
    if (manifest.get("schema") != "atlas-au3-c4-rest-admission-authorization-v1"
            or manifest.get("authorizationId") != REST_AUTHORIZATION_ID
            or manifest.get("state") != "CONSUMED_SINGLE_USE"
            or manifest.get("approval") != "Product Owner and Technical Director national pipeline completion instruction dated 2026-12-04"):
        raise ValueError("New REST-admission approval identity is missing or unexpected.")
    if manifest.get("admissionDecision") != "one exact corrected national historical execution; existing free infrastructure only; no retry authorized":
        raise ValueError("REST C4 admission decision overstates or changes the approved risk.")
    fixed = {
        "branch": BRANCH,
        "priorAuthorizationId": "AU-3-C4-REPLACEMENT-2026-12-04-01",
        "priorAttemptRunId": FAILED_AUTHORIZED_ATTEMPT_RUN_ID,
        "priorAttemptCommitSha": FAILED_AUTHORIZED_ATTEMPT_COMMIT_SHA,
        "priorAttemptOutcome": "reservation uploaded and API-verified; immediate actions/download-artifact restore returned Not Found; replay skipped",
        "originalRunId": ORIGINAL_RUN_ID,
        "originalCommitSha": ORIGINAL_COMMIT_SHA,
        "originalReservationArtifactId": ORIGINAL_RESERVATION_ID,
        "originalReservationDigest": ORIGINAL_RESERVATION_DIGEST,
        "sourceWorkflowRunId": "45980750752",
        "primaryArtifactId": PRIMARY_SOURCE_ID,
        "primaryArtifactDigest": PRIMARY_SOURCE_DIGEST,
        "tndsArtifactId": TNDS_SOURCE_ID,
        "tndsArtifactDigest": TNDS_SOURCE_DIGEST,
        "recoveredArtifactId": REST_REHEARSAL_ARTIFACT_ID,
        "recoveredArtifactDigest": REST_REHEARSAL_ARTIFACT_DIGEST,
        "recoveredArtifactRunId": FAILED_AUTHORIZED_ATTEMPT_RUN_ID,
        "recoveredArtifactCommitSha": FAILED_AUTHORIZED_ATTEMPT_COMMIT_SHA,
        "previousNationalAuthorizationId": PREVIOUS_REST_AUTHORIZATION_ID,
        "previousNationalAttemptRunId": PREVIOUS_NATIONAL_ATTEMPT_RUN_ID,
        "previousNationalAttemptCommitSha": PREVIOUS_NATIONAL_ATTEMPT_COMMIT_SHA,
        "previousNationalAttemptOutcome": "one-use admission passed; pinned primary restored; candidate stopped on missing artifact_identity import; no TNDS preparation or national B0/B; replay and capacity unavailable",
    }
    for key, expected in fixed.items():
        if manifest.get(key) != expected:
            raise ValueError(f"REST C4 manifest has incorrect preserved lineage: {key}.")
    for key in ("recoveredArtifactDigest", "originalReservationDigest", "primaryArtifactDigest", "tndsArtifactDigest"):
        normalize_sha256(manifest.get(key), field=key)

    if current_branch != BRANCH or manifest.get("branch") != BRANCH:
        raise ValueError("REST C4 execution is outside the approved branch.")
    if str(run_attempt) != "1":
        raise ValueError("REST C4 execution is restricted to workflow attempt 1.")
    parent = str(manifest.get("expectedParentSha") or "")
    if (not parent or parent != commit_parent_sha or parent != event_before_sha
            or manifest.get("rehearsalCommitSha") != parent):
        raise ValueError("REST C4 single-use parent does not match the review rehearsal and pushed event.")
    if not current_commit_sha or current_commit_sha == parent:
        raise ValueError("REST C4 execution commit identity is invalid.")
    if REST_NATIONAL_MARKER not in commit_message or REPLAY_MARKER not in commit_message:
        raise ValueError("New national-completion Product Owner approval markers are missing.")
    forbidden = (REST_REPLACEMENT_MARKER, REPLACEMENT_MARKER, REST_REHEARSAL_MARKER,
                 "[AU-3-C3-CONTROLLED-REPLAY]", "[AU-3-C3-ZERO-COST-ATTEMPT-APPROVED]")
    if any(marker in commit_message for marker in forbidden):
        raise ValueError("A closed or rehearsal marker cannot authorize the national execution.")

    repo_id = str(repository_id)
    rehearsal_run_id = str(manifest.get("rehearsalRunId") or "")
    if not rehearsal_run_id or not _successful_run(
        rehearsal_run, run_id=rehearsal_run_id, sha=parent, branch=BRANCH,
        repo=REPOSITORY, repo_id=repo_id, attempt="1",
    ):
        raise ValueError("The exact-head REST artifact rehearsal run did not succeed on the single-use parent.")
    required_jobs = {"exact-sha-regression", "provisioned-storage-preflight",
                     "pinned-historical-source-integrity", "c4-rest-admission-rehearsal"}
    if any(_job_conclusions(rehearsal_jobs).get(name) != "success" for name in required_jobs):
        raise ValueError("REST artifact rehearsal or required source/regression gates did not pass.")

    def check_run(run: Mapping[str, object], *, run_id: str, sha: str, conclusion: str, label: str) -> None:
        repo = run.get("repository")
        if (str(run.get("id")) != run_id or run.get("head_sha") != sha or run.get("head_branch") != BRANCH
                or run.get("status") != "completed" or run.get("conclusion") != conclusion
                or str(run.get("run_attempt")) != "1" or not isinstance(repo, Mapping)
                or repo.get("full_name") != REPOSITORY or str(repo.get("id")) != repo_id):
            raise ValueError(f"{label} workflow identity or terminal outcome is not confirmed.")

    check_run(original_run, run_id=ORIGINAL_RUN_ID, sha=ORIGINAL_COMMIT_SHA, conclusion="failure", label="Original C3")
    original_outcomes = _job_conclusions(original_jobs)
    if (original_outcomes.get("c3-national-replay-reservation") != "failure"
            or original_outcomes.get("c3-national-historical-replay") != "skipped"
            or original_outcomes.get("c3-national-independent-restore") != "skipped"):
        raise ValueError("Original C3 attempt is not confirmed closed before national preparation.")
    verify_artifact_identity(original_reservation_artifact, original_run,
        expected_id=ORIGINAL_RESERVATION_ID, expected_name=ORIGINAL_RESERVATION_NAME,
        expected_digest=ORIGINAL_RESERVATION_DIGEST, expected_run_id=ORIGINAL_RUN_ID,
        expected_commit_sha=ORIGINAL_COMMIT_SHA, expected_branch=BRANCH,
        expected_repository=REPOSITORY, expected_repository_id=repo_id, expected_attempt="1")

    check_run(previous_c4_run, run_id=PREVIOUS_C4_RUN_ID, sha=PREVIOUS_C4_COMMIT_SHA,
        conclusion="failure", label="1 December C4")
    previous_outcomes = _job_conclusions(previous_c4_jobs)
    if (previous_outcomes.get("c4-replacement-reservation") != "failure"
            or previous_outcomes.get("c4-national-historical-replay") != "skipped"
            or previous_outcomes.get("c4-national-independent-restore") != "skipped"):
        raise ValueError("1 December C4 authorization is not confirmed closed.")
    prior_artifacts = previous_c4_artifacts.get("artifacts")
    if not isinstance(prior_artifacts, list) or any(
        isinstance(item, Mapping) and str(item.get("name", "")).startswith("atlas-au3-c4-replacement-reservation-")
        for item in prior_artifacts
    ):
        raise ValueError("1 December C4 attempt unexpectedly has a replacement reservation artifact.")

    check_run(recovered_attempt_run, run_id=FAILED_AUTHORIZED_ATTEMPT_RUN_ID, sha=FAILED_AUTHORIZED_ATTEMPT_COMMIT_SHA,
        conclusion="failure", label="Closed 4 December C4 attempt")
    failed_outcomes = _job_conclusions(recovered_attempt_jobs)
    if (failed_outcomes.get("c4-replacement-reservation") != "failure"
            or failed_outcomes.get("c4-national-historical-replay") != "skipped"
            or failed_outcomes.get("c4-national-independent-restore") != "skipped"):
        raise ValueError("Closed 4 December C4 attempt is not confirmed without replay.")
    verify_artifact_identity(recovered_attempt_artifact, recovered_attempt_run,
        expected_id=REST_REHEARSAL_ARTIFACT_ID,
        expected_name="atlas-au3-c4-replacement-reservation-" + FAILED_AUTHORIZED_ATTEMPT_RUN_ID,
        expected_digest=REST_REHEARSAL_ARTIFACT_DIGEST,
        expected_run_id=FAILED_AUTHORIZED_ATTEMPT_RUN_ID, expected_commit_sha=FAILED_AUTHORIZED_ATTEMPT_COMMIT_SHA,
        expected_branch=BRANCH, expected_repository=REPOSITORY,
        expected_repository_id=repo_id, expected_attempt="1")
    check_run(previous_national_attempt_run, run_id=PREVIOUS_NATIONAL_ATTEMPT_RUN_ID,
        sha=PREVIOUS_NATIONAL_ATTEMPT_COMMIT_SHA, conclusion="failure", label="Previous one-use national attempt")
    previous_national_outcomes = _job_conclusions(previous_national_attempt_jobs)
    if (previous_national_outcomes.get("c4-replacement-reservation") != "success"
            or previous_national_outcomes.get("c4-national-historical-replay / Compose or restore immutable review candidate") != "failure"
            or previous_national_outcomes.get("c4-national-independent-restore") != "failure"):
        raise ValueError("Previous single-use national attempt is not confirmed terminal at the candidate runtime gate.")
    national_artifacts = previous_national_attempt_artifacts.get("artifacts")
    national_names = {f"atlas-au3-c3-b0-national-{PREVIOUS_NATIONAL_ATTEMPT_RUN_ID}",
                      f"atlas-au3-c1-national-prepared-{PREVIOUS_NATIONAL_ATTEMPT_RUN_ID}"}
    if not isinstance(national_artifacts, list) or any(
        isinstance(row, Mapping) and row.get("name") in national_names for row in national_artifacts
    ):
        raise ValueError("Previous failed attempt unexpectedly retained a national B0 or B checkpoint.")
    return {
        "authorizationId": REST_AUTHORIZATION_ID, "singleUseParentSha": parent,
        "rehearsalRunId": rehearsal_run_id, "historicalArtifactId": REST_REHEARSAL_ARTIFACT_ID,
        "closedAttemptRunId": FAILED_AUTHORIZED_ATTEMPT_RUN_ID,
        "previousNationalAttemptRunId": PREVIOUS_NATIONAL_ATTEMPT_RUN_ID, "nationalReplayAuthorized": True,
    }

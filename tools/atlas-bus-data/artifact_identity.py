"""Strict identity checks for GitHub Actions artifacts and their producer runs."""
from __future__ import annotations

import re
from collections.abc import Mapping

_DIGEST = re.compile(r"^(?:sha256:)?([0-9a-fA-F]{64})$")
_COMMIT = re.compile(r"^[0-9a-fA-F]{40}$")
_POSITIVE_ID = re.compile(r"^[1-9][0-9]*$")


def normalize_sha256(value: object, *, field: str = "SHA-256 digest") -> str:
    """Return the one canonical representation, rejecting ambiguous inputs."""
    if not isinstance(value, str):
        raise ValueError(f"{field} must be a string.")
    match = _DIGEST.fullmatch(value)
    if not match:
        raise ValueError(f"{field} must be 64 hexadecimal characters, optionally prefixed by 'sha256:'.")
    return f"sha256:{match.group(1).lower()}"


def verify_artifact_identity(
    artifact: Mapping[str, object],
    producer_run: Mapping[str, object],
    *,
    expected_id: object,
    expected_name: str,
    expected_digest: object,
    expected_run_id: object,
    expected_commit_sha: str,
    expected_branch: str,
    expected_repository: str,
    expected_repository_id: object,
    expected_attempt: object,
) -> dict[str, object]:
    """Verify API artifact metadata and the producing workflow run as one identity."""
    artifact_id = str(expected_id)
    run_id = str(expected_run_id)
    repository_id = str(expected_repository_id)
    attempt = str(expected_attempt)
    if not _POSITIVE_ID.fullmatch(artifact_id):
        raise ValueError("Expected artifact ID must be a positive integer.")
    if not _POSITIVE_ID.fullmatch(run_id) or not _POSITIVE_ID.fullmatch(repository_id) or not _POSITIVE_ID.fullmatch(attempt):
        raise ValueError("Expected producer run, repository and attempt identities must be positive integers.")
    if not isinstance(expected_name, str) or not expected_name:
        raise ValueError("Expected artifact name is required.")
    if not isinstance(expected_branch, str) or not expected_branch:
        raise ValueError("Expected producer branch is required.")
    if not isinstance(expected_repository, str) or not expected_repository:
        raise ValueError("Expected producer repository is required.")
    if not isinstance(expected_commit_sha, str) or not _COMMIT.fullmatch(expected_commit_sha):
        raise ValueError("Expected producer commit SHA is invalid.")

    if not isinstance(artifact, Mapping) or str(artifact.get("id")) != artifact_id:
        raise ValueError("GitHub artifact ID mismatch.")
    if artifact.get("name") != expected_name:
        raise ValueError("GitHub artifact name mismatch.")
    actual_digest = normalize_sha256(artifact.get("digest"), field="GitHub artifact API digest")
    supplied_digest = normalize_sha256(expected_digest, field="Artifact upload output or pinned digest")
    if actual_digest != supplied_digest:
        raise ValueError("GitHub artifact API digest differs from the supplied or pinned digest.")
    if artifact.get("expired") is not False:
        raise ValueError("GitHub artifact is expired or has no explicit non-expiry state.")
    size = artifact.get("size_in_bytes")
    if not isinstance(size, int) or isinstance(size, bool) or size < 1:
        raise ValueError("GitHub artifact size is missing or invalid.")

    producer = artifact.get("workflow_run")
    if not isinstance(producer, Mapping):
        raise ValueError("GitHub artifact producer metadata is missing.")
    if str(producer.get("id")) != run_id:
        raise ValueError("GitHub artifact producer run ID mismatch.")
    if str(producer.get("repository_id")) != repository_id or str(producer.get("head_repository_id")) != repository_id:
        raise ValueError("GitHub artifact producer repository identity mismatch.")
    if producer.get("head_branch") != expected_branch:
        raise ValueError("GitHub artifact producer branch mismatch.")
    if producer.get("head_sha") != expected_commit_sha:
        raise ValueError("GitHub artifact producer commit mismatch.")

    if not isinstance(producer_run, Mapping) or str(producer_run.get("id")) != run_id:
        raise ValueError("GitHub producer workflow run ID mismatch.")
    if producer_run.get("head_sha") != expected_commit_sha:
        raise ValueError("GitHub producer workflow commit mismatch.")
    if producer_run.get("head_branch") != expected_branch:
        raise ValueError("GitHub producer workflow branch mismatch.")
    if str(producer_run.get("run_attempt")) != attempt:
        raise ValueError("GitHub producer workflow attempt mismatch.")
    repository = producer_run.get("repository")
    if not isinstance(repository, Mapping) or repository.get("full_name") != expected_repository:
        raise ValueError("GitHub producer workflow repository mismatch.")
    if str(repository.get("id")) != repository_id:
        raise ValueError("GitHub producer workflow repository ID mismatch.")

    return {
        "artifactId": artifact_id,
        "artifactName": expected_name,
        "artifactDigest": actual_digest,
        "sizeInBytes": size,
        "expired": False,
        "producerRepository": expected_repository,
        "producerRunId": run_id,
        "producerCommitSha": expected_commit_sha.lower(),
        "producerBranch": expected_branch,
        "producerAttempt": attempt,
    }


def verify_reservation_payload(actual: object, expected: Mapping[str, object]) -> None:
    """Require exact reservation content; extra or missing lineage fields fail closed."""
    if not isinstance(actual, Mapping) or dict(actual) != dict(expected):
        raise ValueError("Replacement reservation content or source lineage mismatch.")

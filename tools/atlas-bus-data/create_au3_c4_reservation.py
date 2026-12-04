"""Create a bounded rehearsal or one admitted Friday C4 reservation."""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Mapping

from au3_c4_replacement import (
    BRANCH, REPLAY_MARKER, REPLACEMENT_MARKER, REPOSITORY,
    validate_replacement_authorization, validate_rest_admission_authorization,
)

INTEGRATION_MARKER = "[AU-3-C4-RESERVATION-INTEGRATION]"
AUTHORIZATION_PATH = "docs/atlas/AU-3-C4-REPLACEMENT-AUTHORIZATION-2026-12-04.json"
REST_AUTHORIZATION_PATH = "docs/atlas/AU-3-C4-REST-ADMISSION-AUTHORIZATION-2026-12-04-03.json"


def _workflow_context(environ: Mapping[str, str]) -> tuple[dict[str, object], str, str, str]:
    required = ("GITHUB_RUN_ID", "GITHUB_RUN_ATTEMPT", "GITHUB_SHA", "GITHUB_REF_NAME",
                "GITHUB_REPOSITORY", "EXPECTED_REPOSITORY_ID", "GITHUB_EVENT_PATH")
    missing = [key for key in required if not environ.get(key)]
    if missing:
        raise ValueError("Required GitHub workflow environment is missing: " + ", ".join(missing))
    event = json.loads(Path(environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))
    if not isinstance(event, dict):
        raise ValueError("GitHub push event must be a JSON object.")
    head = event.get("head_commit")
    if not isinstance(head, dict) or head.get("id") != environ["GITHUB_SHA"]:
        raise ValueError("GitHub push event head commit does not match GITHUB_SHA.")
    if environ["GITHUB_REPOSITORY"] != REPOSITORY or environ["GITHUB_REF_NAME"] != BRANCH:
        raise ValueError("Reservation workflow is outside the approved repository or branch.")
    if str(environ["GITHUB_RUN_ATTEMPT"]) != "1":
        raise ValueError("Reservation creation is restricted to workflow attempt 1.")
    before = event.get("before")
    if not isinstance(before, str) or len(before) != 40:
        raise ValueError("GitHub push event is missing a valid before commit SHA.")
    return event, str(head.get("message", "")), before, str(head["id"])


def create_reservation(mode: str, *, environ: Mapping[str, str], evidence_root: Path,
                       manifest_path: Path) -> dict[str, object]:
    """Use GitHub's actual push-event/environment contract to make a reservation."""
    event, message, before, current_sha = _workflow_context(environ)
    run_id = str(environ["GITHUB_RUN_ID"])
    attempt = str(environ["GITHUB_RUN_ATTEMPT"])
    branch = str(environ["GITHUB_REF_NAME"])

    if mode == "rehearsal":
        if INTEGRATION_MARKER not in message or REPLACEMENT_MARKER in message or REPLAY_MARKER in message:
            raise ValueError("Non-consuming reservation rehearsal requires only its integration marker.")
        return {
            "schema": "atlas-au3-c4-reservation-probe-v1",
            "purpose": "bounded-reservation-admission-integration-only",
            "authorizationId": f"AU-3-C4-PROBE-{run_id}",
            "runId": run_id,
            "runAttempt": attempt,
            "commitSha": current_sha,
            "branch": branch,
            "eventBeforeSha": before,
            "nationalReplayAuthorized": False,
            "consumesAuthorization": False,
        }

    if mode != "national":
        raise ValueError(f"Unsupported reservation mode: {mode}")
    parent = subprocess.check_output(["git", "rev-parse", "HEAD^"], text=True).strip()
    if parent != before:
        raise ValueError("GitHub event.before does not match the checked-out commit's direct parent.")
    evidence = lambda name: json.loads((evidence_root / name).read_text(encoding="utf-8"))
    jobs = lambda name: evidence(name).get("jobs", [])
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if manifest.get("schema") == "atlas-au3-c4-rest-admission-authorization-v1":
        result = validate_rest_admission_authorization(
            manifest,
            commit_message=message,
            current_branch=branch,
            current_commit_sha=current_sha,
            commit_parent_sha=parent,
            event_before_sha=before,
            run_attempt=attempt,
            repository_id=environ["EXPECTED_REPOSITORY_ID"],
            rehearsal_run=evidence("c4-rest-rehearsal-run.json"),
            rehearsal_jobs=jobs("c4-rest-rehearsal-jobs.json"),
            original_run=evidence("c4-original-run.json"),
            original_jobs=jobs("c4-original-jobs.json"),
            original_reservation_artifact=evidence("c4-original-reservation.json"),
            previous_c4_run=evidence("c4-previous-c4-run.json"),
            previous_c4_jobs=jobs("c4-previous-c4-jobs.json"),
            previous_c4_artifacts=evidence("c4-previous-c4-artifacts.json"),
            recovered_attempt_run=evidence("c4-recovered-attempt-run.json"),
            recovered_attempt_jobs=jobs("c4-recovered-attempt-jobs.json"),
            recovered_attempt_artifact=evidence("c4-recovered-attempt-artifact.json"),
            previous_national_attempt_run=evidence("c4-previous-national-attempt-run.json"),
            previous_national_attempt_jobs=jobs("c4-previous-national-attempt-jobs.json"),
            previous_national_attempt_artifacts=evidence("c4-previous-national-attempt-artifacts.json"),
        )
        return {
            "schema": "atlas-au3-c4-rest-admission-consumption-v1",
            "authorizationId": result["authorizationId"],
            "state": "CONSUMED_SINGLE_USE",
            "branch": branch,
            "executionRunId": run_id,
            "executionAttempt": attempt,
            "executionCommitSha": current_sha,
            "expectedParentSha": before,
            "restAdmissionRunId": result["rehearsalRunId"],
            "historicalArtifactId": result["historicalArtifactId"],
            "historicalArtifactDigest": manifest["recoveredArtifactDigest"],
            "nationalReplayAuthorized": True,
            "noRetryAuthorized": True,
        }
    result = validate_replacement_authorization(
        manifest,
        commit_message=message,
        current_branch=branch,
        current_commit_sha=current_sha,
        commit_parent_sha=parent,
        event_before_sha=before,
        run_attempt=attempt,
        repository_id=environ["EXPECTED_REPOSITORY_ID"],
        integration_run=evidence("c4-integration-run.json"),
        integration_jobs=jobs("c4-integration-jobs.json"),
        original_run=evidence("c4-original-run.json"),
        original_jobs=jobs("c4-original-jobs.json"),
        original_reservation_artifact=evidence("c4-original-reservation.json"),
        previous_c4_run=evidence("c4-previous-c4-run.json"),
        previous_c4_jobs=jobs("c4-previous-c4-jobs.json"),
        previous_c4_artifacts=evidence("c4-previous-c4-artifacts.json"),
    )
    return {
        "schema": "atlas-au3-c4-replacement-reservation-v2",
        "authorizationId": result["authorizationId"],
        "state": "CONSUMED_SINGLE_USE",
        "branch": branch,
        "replacementRunId": run_id,
        "replacementAttempt": attempt,
        "replacementCommitSha": current_sha,
        "expectedParentSha": before,
        "integrationRunId": result["integrationRunId"],
        "integrationCommitSha": before,
        "previousC4AuthorizationId": result["previousC4AuthorizationId"],
        "previousC4RunId": result["previousC4RunId"],
        "originalReservationArtifactId": result["originalReservationArtifactId"],
        "originalRunId": result["originalRunId"],
        "sourceWorkflowRunId": manifest["sourceWorkflowRunId"],
        "primaryArtifactId": manifest["primaryArtifactId"],
        "primaryArtifactDigest": manifest["primaryArtifactDigest"],
        "tndsArtifactId": manifest["tndsArtifactId"],
        "tndsArtifactDigest": manifest["tndsArtifactDigest"],
        "nationalReplayAuthorized": True,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=("rehearsal", "national"), required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--evidence-root", type=Path, default=Path(os.environ.get("RUNNER_TEMP", ".")))
    parser.add_argument("--manifest", type=Path, default=None)
    args = parser.parse_args()
    try:
        manifest_path = args.manifest or Path(REST_AUTHORIZATION_PATH if args.mode == "national" else AUTHORIZATION_PATH)
        payload = create_reservation(args.mode, environ=os.environ, evidence_root=args.evidence_root,
                                     manifest_path=manifest_path)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(payload, sort_keys=True, indent=2) + "\n", encoding="utf-8")
        print(json.dumps({"reservation": payload, "output": str(args.output)}, sort_keys=True))
        return 0
    except (OSError, KeyError, ValueError, json.JSONDecodeError, subprocess.CalledProcessError) as exc:
        print(f"Reservation creation blocked: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

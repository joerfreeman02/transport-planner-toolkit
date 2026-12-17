#!/usr/bin/env python3
"""Authenticate a retained national candidate and its separate qualification run."""
import argparse
import hashlib
import json
import os
import subprocess
import urllib.request
from pathlib import Path

from verify_github_candidate_evidence import fetch_json

REPOSITORY = "joerfreeman02/transport-planner-toolkit"
WORKFLOW = ".github/workflows/atlas-bus-production-qualification.yml"
PRODUCER_RUN = "49762622801"
PRODUCER_SHA = "bbaba2bf15e1230d3c1ed1014c340f8490b8e3c6"
ARTIFACTS = {
    "16993115726": ("atlas-prepared-candidate-49762622801-1", "8b6cf20cb8e560dd2d765a923f5a6380f1248c5b4cfdeb1d64f7394822eeb488"),
    "16992996349": ("atlas-preparation-failure-49762622801-1", "4fa2a465c06757d284f8c7422203facb9c6e68c0665a144e9e9c38e050cc0cf2"),
}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def main():
    global PRODUCER_RUN, PRODUCER_SHA, ARTIFACTS
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["authenticate", "execution"])
    parser.add_argument("--producer-run", required=True)
    parser.add_argument("--evidence-root", type=Path, default=Path("qualification-evidence"))
    args = parser.parse_args()
    if args.producer_run == '49819470700':
        PRODUCER_RUN = '49819470700'
        PRODUCER_SHA = 'e0f193f39b9877a6f087ee09cfda121fff804afc'
        ARTIFACTS = {
            '17019933624': ('atlas-prepared-candidate-49819470700-1', '5dfe75eb4d4251403b064caa985876dde0a9f67fa8a5bc4a0b3b9fa48efee67d'),
            '17022240313': ('atlas-qualification-input-49819470700-1', '956f1761768e346791027c735e412bba2e7987d3e8b6010d4214d6026da9c76d'),
        }
    if args.producer_run != PRODUCER_RUN or os.environ.get("GITHUB_REPOSITORY") != REPOSITORY:
        raise SystemExit("Only the reviewed retained national candidate is authorised.")
    token = os.environ["GH_READ_TOKEN"]
    base = os.environ.get("GITHUB_API_URL", "https://api.github.com").rstrip("/")
    root = f"{base}/repos/{REPOSITORY}/actions"
    get = lambda url: fetch_json(url, token)
    producer = get(f"{root}/runs/{PRODUCER_RUN}")
    if (producer.get("head_sha") != PRODUCER_SHA or producer.get("head_branch") != "main"
            or producer.get("path") != WORKFLOW or producer.get("event") != "workflow_dispatch"
            or producer.get("run_attempt") != 1 or producer.get("status") != "completed"):
        raise SystemExit("Retained producer identity does not match the reviewed run.")
    subprocess.run(["git", "merge-base", "--is-ancestor", PRODUCER_SHA, os.environ["GITHUB_SHA"]], check=True)
    jobs = get(f"{root}/runs/{PRODUCER_RUN}/jobs?per_page=100")["jobs"]
    matches = [job for job in jobs if job["name"] == "Production qualification only"]
    required = {"Validate complete prepared candidate and record exact identity", "Run deterministic ATLAS checks",
                "Retain prepared national candidate before downstream qualification"}
    if PRODUCER_RUN == '49819470700':
        required |= {'Measure both five-root balanced publication banks', 'Finalize candidate technical eligibility',
                     'Retain finalized qualification inputs for isolated lifecycle job',
                     'Exercise Sprint 18 Browser and Word outputs against acquired candidate'}
    if len(matches) != 1:
        raise SystemExit("Retained producer job is ambiguous.")
    succeeded = {s["name"] for s in matches[0]["steps"] if s.get("status") == "completed" and s.get("conclusion") == "success"}
    if not required <= succeeded:
        raise SystemExit("Original preparation gates did not complete successfully.")
    for artifact_id, (name, sha) in ARTIFACTS.items():
        artifact = get(f"{root}/artifacts/{artifact_id}")
        run = artifact.get("workflow_run") or {}
        if (artifact.get("name") != name or artifact.get("digest") != "sha256:" + sha
                or artifact.get("expired") is not False or str(run.get("id")) != PRODUCER_RUN
                or run.get("head_sha") != PRODUCER_SHA):
            raise SystemExit(f"Retained artifact {artifact_id} has changed or expired.")
    if args.mode == "authenticate":
        print(f"Authenticated retained producer {PRODUCER_RUN} at {PRODUCER_SHA} and both artifact digests.")
        return
    current_id, current_sha = os.environ["GITHUB_RUN_ID"], os.environ["GITHUB_SHA"]
    current = get(f"{root}/runs/{current_id}")
    if (current.get("head_sha") != current_sha or current.get("head_branch") != "main"
            or current.get("path") != WORKFLOW or current.get("event") != "workflow_dispatch"
            or current.get("run_attempt") != 1 or current_id == PRODUCER_RUN):
        raise SystemExit("Qualification execution identity is invalid.")
    jobs = get(f"{root}/runs/{current_id}/jobs?per_page=100")["jobs"]
    matches = [job for job in jobs if job["name"] == "Production qualification only"]
    required = {"Run deterministic ATLAS checks",
                "Exercise Sprint 18 Browser and Word outputs against acquired candidate",
                "Finalize candidate technical eligibility"}
    if len(matches) != 1:
        raise SystemExit("Resumed qualification job is ambiguous.")
    succeeded = {s["name"] for s in matches[0]["steps"] if s.get("status") == "completed" and s.get("conclusion") == "success"}
    if PRODUCER_RUN == '49819470700':
        required.discard('Finalize candidate technical eligibility')
        required.add('Verify retained technical eligibility')
    if not required <= succeeded:
        raise SystemExit("Resumed qualification gates are not independently confirmed.")
    historical = [job for job in jobs if job["name"] == "Protected Run 75 application regression"]
    if (len(historical) != 1 or historical[0].get("conclusion") != "success"
            or not any(s.get("name") == "Run final Sprint 18 application and runtime regression suite"
                       and s.get("conclusion") == "success" for s in historical[0]["steps"])):
        raise SystemExit("The separate immutable Run 75 application regression did not pass.")
    evidence = args.evidence_root
    original = read(evidence / "candidate-validation.json")["candidateIdentity"]
    if original.get("repositoryCommit") != PRODUCER_SHA or str(original.get("workflowRun")) != PRODUCER_RUN:
        raise SystemExit("Retained candidate producer does not match the original validation.")
    current_evidence = read(evidence / "current-github-run-evidence.json")
    if (current_evidence.get("runId") != current_id or current_evidence.get("commitSha") != current_sha
            or current_evidence.get("state") != "passed"
            or current_evidence.get("testLogSha256") != digest(evidence / "current-deterministic-atlas-suite.log")):
        raise SystemExit("Current deterministic evidence is not bound to the resumed execution.")
    if PRODUCER_RUN == '49819470700':
        current_eligibility = read(evidence / 'current-eligibility-revalidation.json')
        if (current_eligibility.get('schema') != 'atlas-retained-eligibility-revalidation-v1'
                or current_eligibility.get('state') != 'passed'
                or current_eligibility.get('originalEvidenceSha256') != digest(evidence / 'eligibility-evidence.json')
                or current_eligibility.get('producerRunId') != PRODUCER_RUN):
            raise SystemExit('Current retained-candidate eligibility was not independently revalidated.')
    result = {"schema": "atlas-resumed-qualification-execution-v1", "state": "passed",
              "repository": REPOSITORY, "runId": current_id, "runAttempt": "1", "commitSha": current_sha,
              "ref": "refs/heads/main", "jobId": str(matches[0]["id"]),
              "producerRunId": PRODUCER_RUN, "producerCommitSha": PRODUCER_SHA,
              "applicationCommitSha": os.environ["SPRINT18_APPLICATION_COMMIT_SHA"],
              "historicalRegressionJobId": str(historical[0]["id"]),
              "candidateValidationSha256": digest(evidence / "candidate-validation.json"),
              "applicationSuiteSha256": digest(evidence / "sprint18-application-suite.log"),
              "applicationAuditSha256": digest(evidence / "sprint18-app-candidate-adapter-runtime-audit.json"),
              "currentGithubEvidenceSha256": digest(evidence / "current-github-run-evidence.json"),
              "currentDeterministicLogSha256": digest(evidence / "current-deterministic-atlas-suite.log")}
    if PRODUCER_RUN == '49819470700':
        result['currentEligibilitySha256'] = digest(evidence / 'current-eligibility-revalidation.json')
    (evidence / "qualification-execution.json").write_text(json.dumps(result, sort_keys=True, indent=2) + "\n", encoding="utf-8")
    print(f"Bound resumed qualification {current_id} at {current_sha} to producer {PRODUCER_RUN}.")


if __name__ == "__main__":
    main()

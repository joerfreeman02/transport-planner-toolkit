#!/usr/bin/env python3
"""Verify deterministic-suite success from the exact GitHub Actions run."""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import urllib.parse
import urllib.request
from pathlib import Path


def fetch_json(url: str, token: str, opener=urllib.request.urlopen) -> dict:
    request = urllib.request.Request(url, headers={
        "Accept": "application/vnd.github+json",
        "Authorization": f"Bearer {token}",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "ATLAS-candidate-evidence-verifier/1",
    })
    with opener(request, timeout=30) as response:
        value = json.loads(response.read())
    if not isinstance(value, dict):
        raise ValueError("GitHub Actions API returned a non-object response.")
    return value


def verify_run_evidence(*, api_url: str, repository: str, token: str, run_id: str, attempt: str,
                        expected_sha: str, expected_ref: str, test_log: Path,
                        expected_workflow_path: str = ".github/workflows/atlas-bus-data-refresh.yml",
                        expected_job_name: str = "Build and validate Bus/TNDS candidate",
                        opener=urllib.request.urlopen) -> dict:
    if not token:
        raise ValueError("GitHub Actions read token is required for independent regression evidence.")
    if not run_id.isdigit() or not attempt.isdigit() or len(expected_sha) != 40:
        raise ValueError("Exact GitHub run identity is malformed.")
    encoded_repo = urllib.parse.quote(repository, safe="/")
    root = api_url.rstrip("/") + f"/repos/{encoded_repo}/actions/runs/{run_id}"
    run = fetch_json(root, token, opener)
    if (str(run.get("id")) != run_id or str(run.get("run_attempt")) != attempt
            or run.get("head_sha") != expected_sha or run.get("head_branch") != expected_ref.removeprefix("refs/heads/")
            or run.get("path") != expected_workflow_path
            or run.get("status") not in {"in_progress", "completed"}
            or run.get("event") not in {"workflow_dispatch", "schedule"}):
        raise ValueError("GitHub workflow run identity is not the exact active candidate run.")
    jobs_url = root + "/jobs?per_page=100"
    jobs = fetch_json(jobs_url, token, opener).get("jobs", [])
    matching_jobs = [job for job in jobs if job.get("name") == expected_job_name]
    if len(matching_jobs) != 1:
        raise ValueError("GitHub Actions does not report exactly one candidate validation job.")
    job = matching_jobs[0]
    step = next((item for item in job.get("steps", []) if item.get("name") == "Run deterministic ATLAS checks"), None)
    if not step or step.get("status") != "completed" or step.get("conclusion") != "success":
        raise ValueError("GitHub Actions does not independently prove the exact deterministic ATLAS step succeeded.")
    if not test_log.is_file() or test_log.stat().st_size == 0:
        raise ValueError("Deterministic suite log is missing; GitHub step success alone is not retained as the local evidence digest.")
    if "ATLAS Alpha.15 deterministic suite passed." not in test_log.read_text(encoding="utf-8", errors="replace"):
        raise ValueError("Deterministic suite log is missing the exact successful-suite completion marker.")
    return {
        "schema": "atlas-github-deterministic-run-evidence-v1",
        "state": "passed",
        "repository": repository,
        "workflow": str(run.get("name") or expected_workflow_path),
        "workflowPath": run["path"],
        "workflowId": str(run.get("workflow_id")),
        "runId": run_id,
        "runAttempt": attempt,
        "commitSha": expected_sha,
        "ref": expected_ref,
        "event": run["event"],
        "jobId": str(job.get("id")),
        "jobName": job["name"],
        "stepName": step["name"],
        "stepNumber": step.get("number"),
        "stepStatus": step["status"],
        "stepConclusion": step["conclusion"],
        "testLogSha256": hashlib.sha256(test_log.read_bytes()).hexdigest(),
        "verifiedAt": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--api-url", required=True)
    parser.add_argument("--repository", required=True)
    parser.add_argument("--token", required=True)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--run-attempt", required=True)
    parser.add_argument("--commit-sha", required=True)
    parser.add_argument("--ref", required=True)
    parser.add_argument("--test-log", type=Path, required=True)
    parser.add_argument("--workflow-path", default=".github/workflows/atlas-bus-data-refresh.yml")
    parser.add_argument("--job-name", default="Build and validate Bus/TNDS candidate")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    result = verify_run_evidence(api_url=args.api_url, repository=args.repository, token=args.token,
                                 run_id=args.run_id, attempt=args.run_attempt, expected_sha=args.commit_sha,
                                 expected_ref=args.ref, test_log=args.test_log,
                                 expected_workflow_path=args.workflow_path, expected_job_name=args.job_name)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, sort_keys=True, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({key: result[key] for key in ("schema", "state", "runId", "runAttempt", "commitSha", "jobId", "stepName", "stepConclusion", "testLogSha256")}, sort_keys=True))


if __name__ == "__main__":
    main()

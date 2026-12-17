#!/usr/bin/env python3
"""Bind a technically qualified production candidate to its exact main-run evidence."""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path

COMMIT = re.compile(r"^[a-f0-9]{40}$")
SHA256 = re.compile(r"^[a-f0-9]{64}$")


def read_json(path: Path) -> dict:
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise ValueError(f"Expected a JSON object in {path}.")
    return value


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def tree_identity(root: Path) -> dict:
    files = sorted(item for item in root.rglob("*") if item.is_file())
    digest = hashlib.sha256()
    total = 0
    for item in files:
        relative = item.relative_to(root).as_posix()
        file_hash = sha256(item)
        size = item.stat().st_size
        total += size
        digest.update(f"{relative}:{file_hash}\n".encode("utf-8"))
    if not files:
        raise ValueError(f"Candidate tree is empty: {root}.")
    return {"fileCount": len(files), "bytes": total, "sha256": digest.hexdigest()}


def create_checkpoint(site: Path, evidence_root: Path, banks_path: Path, *, run_id: str,
                      run_attempt: str, commit_sha: str, application_commit_sha: str, ref: str) -> dict:
    if not run_id.isdigit() or run_attempt != "1" or not COMMIT.fullmatch(commit_sha) or ref != "refs/heads/main":
        raise ValueError("Qualification checkpoint requires exact main-ref run identity and first attempt.")
    if not COMMIT.fullmatch(application_commit_sha):
        raise ValueError("Qualification checkpoint requires the exact Sprint 18 application commit identity.")
    evidence_root.mkdir(parents=True, exist_ok=True)
    status_path = site / "atlas/data/status/manifest.json"
    bus_path = site / "atlas/data/bus/manifest.json"
    tnds_path = site / "atlas/data/bus-tnds/manifest.json"
    nptg_path = site / "atlas/data/nptg/manifest.json"
    release_path = site / "atlas/config/atlas-release.json"
    status, release = read_json(status_path), read_json(release_path)
    validation = read_json(evidence_root / "candidate-validation.json")
    github = read_json(evidence_root / "github-run-evidence.json")
    application_audit = read_json(evidence_root / "sprint18-app-candidate-runtime-audit.json")
    primary = read_json(evidence_root / "capacity-primary-bank.json")
    alternate = read_json(evidence_root / "capacity-alternate-bank.json")
    root_health = read_json(evidence_root / "root-health.json")
    bank_config = read_json(banks_path)

    if (status.get("schema") != "atlas-bus-refresh-status-v1" or status.get("status") != "validated"
            or status.get("validation") != "passed" or status.get("repositoryCommit") != commit_sha
            or str(status.get("workflowRun")) != run_id or status.get("diagnosticOnly") is not False
            or status.get("reviewOnly") is not False or status.get("productionEligible") is not True
            or status.get("publicationEligible") is not True or status.get("plannerEligible") is not True):
        raise ValueError("Candidate status is not a production-schema, exact-run technically eligible candidate.")
    eligibility = status.get("eligibilityEvidence") or {}
    if eligibility.get("state") != "passed" or eligibility.get("mode") != "production":
        raise ValueError("Production finalizer evidence is absent or did not pass.")
    application_suite_log = evidence_root / "sprint18-application-suite.log"
    browser = application_audit.get("browser") or {}
    release_identity = browser.get("releaseIdentity") or {}
    word = browser.get("wordExport") or {}
    map_export = browser.get("standaloneMap") or {}
    runtime = application_audit.get("runtimeQualification") or {}
    if (application_audit.get("schema") != "atlas-s2d1-real-candidate-runtime-audit-v1"
            or application_audit.get("readiness", {}).get("outcome") != "READY_FOR_TECHNICAL_DIRECTOR_REVIEW_BEFORE_MANUAL_ACCEPTANCE"
            or application_audit.get("readiness", {}).get("failureCount") != 0
            or application_audit.get("sourceAcquisition") is not False
            or application_audit.get("publicationAttempted") is not False
            or application_audit.get("deploymentAttempted") is not False
            or runtime.get("applicationCommitSha") != application_commit_sha or runtime.get("isolatedOnly") is not True
            or release_identity.get("sourceRevision") != application_commit_sha or release_identity.get("worktreeDirty") is not False
            or browser.get("siteConfirmedThroughUi") is not True or browser.get("assessmentSettingsReachedThroughUi") is not True
            or browser.get("sourcesAndChecksVisible") is not True or browser.get("pageErrors") != []
            or word.get("validDocxArchive") is not True or not isinstance(word.get("serviceRows"), int) or word["serviceRows"] < 1
            or map_export.get("validPdf") is not True or map_export.get("page") != "A3 landscape"
            or not application_suite_log.is_file()
            or "ATLAS Alpha.15 deterministic suite passed." not in application_suite_log.read_text(encoding="utf-8", errors="replace")):
        raise ValueError("Exact Sprint 18 application runtime audit or completed application regression suite is missing or failed.")
    test_log = evidence_root / "deterministic-atlas-suite.log"
    if (eligibility.get("checks", {}).get("sourceAndStructuralValidation", {}).get("reportSha256") != sha256(evidence_root / "candidate-validation.json")
            or eligibility.get("checks", {}).get("deterministicAtlasSuite", {}).get("evidenceSha256") != sha256(evidence_root / "github-run-evidence.json")
            or eligibility.get("checks", {}).get("deterministicAtlasSuite", {}).get("testLogSha256") != sha256(test_log)
            or github.get("testLogSha256") != sha256(test_log)):
        raise ValueError("Finalizer evidence hashes do not match the retained validation, GitHub evidence and deterministic test log.")
    identity = validation.get("candidateIdentity") or {}
    expected_identity = {
        "repositoryCommit": commit_sha, "workflowRun": run_id,
        "candidateGeneratedAt": status.get("candidateGeneratedAt"), "release": release,
        "busManifestSha256": sha256(bus_path), "tndsManifestSha256": sha256(tnds_path),
        "statusManifestSha256": eligibility.get("checks", {}).get("sourceAndStructuralValidation", {}).get("candidateIdentity", {}).get("statusManifestSha256"),
    }
    if identity != expected_identity:
        raise ValueError("Validation evidence does not bind to the exact prepared candidate manifests and original status.")
    if (github.get("state") != "passed" or github.get("repository") != "joerfreeman02/transport-planner-toolkit"
            or github.get("commitSha") != commit_sha or github.get("ref") != ref or github.get("runId") != run_id
            or github.get("runAttempt") != run_attempt or github.get("event") != "workflow_dispatch"
            or github.get("workflowPath") != ".github/workflows/atlas-bus-production-qualification.yml"
            or github.get("stepName") != "Run deterministic ATLAS checks"
            or github.get("stepConclusion") != "success"):
        raise ValueError("GitHub deterministic evidence does not match this exact qualification-only main run.")
    if bank_config.get("schema") != "atlas-qualification-five-root-bank-config-v1":
        raise ValueError("Five-root qualification bank configuration schema is invalid.")
    if root_health.get("schema") != "atlas-qualification-root-health-v1" or root_health.get("state") != "passed" or root_health.get("rootCount") != 10:
        raise ValueError("Read-only health evidence for all ten publication roots is absent or incomplete.")
    configured = {str(bank.get("id")): {str(root.get("id")): (root.get("repository"), root.get("siteUrl"))
                  for root in bank.get("roots", [])} for bank in bank_config.get("banks", [])}
    if set(configured) != {"A", "B"} or any(len(roots) != 5 for roots in configured.values()):
        raise ValueError("Qualification configuration must define exactly five roots in each of banks A and B.")
    healthy_roots = {str(root.get("id")): root for root in root_health.get("roots", [])}
    all_configured = {key: value for roots in configured.values() for key, value in roots.items()}
    if set(healthy_roots) != set(all_configured) or any(
            root.get("state") != "healthy" or (root.get("repository"), root.get("siteUrl")) != all_configured[root_id]
            for root_id, root in healthy_roots.items()):
        raise ValueError("Read-only root-health evidence does not match each configured repository and Pages URL.")
    reports = [primary, alternate]
    bank_ids = {str(report.get("tnds", {}).get("candidateBankId", "")) for report in reports}
    if bank_ids != {"A", "B"}:
        raise ValueError("Capacity reports do not cover both bank identities.")
    for report in reports:
        proposed = report.get("proposedPublication") or {}
        bank_id = str(report.get("tnds", {}).get("candidateBankId", ""))
        roots = proposed.get("roots", [])
        if (report.get("diagnosticSchema") != "atlas-publication-capacity-diagnostic-v3"
                or report.get("tnds", {}).get("coverage") != "complete-national-region-set"
                or report.get("proposedPublication", {}).get("allocationMode") != "service-shard-balanced-v1"
                or proposed.get("bankRootCount") != 5 or proposed.get("allRootsFitSafeLimit") is not True
                or {str(root.get("id")) for root in roots} != set(configured[bank_id])
                or len(roots) != 5 or any(root.get("fit") is not True for root in roots)
                or report.get("tnds", {}).get("sha256") != reports[0].get("tnds", {}).get("sha256")):
            raise ValueError(f"Bank {bank_id} does not have complete, balanced, same-payload five-root capacity evidence.")
    bounded_capacity = eligibility.get("checks", {}).get("boundedPublicationCapacity", {})
    if (bounded_capacity.get("reportSha256") != sha256(evidence_root / "capacity-primary-bank.json")
            or bounded_capacity.get("alternateBankReportSha256") != sha256(evidence_root / "capacity-alternate-bank.json")
            or set(bounded_capacity.get("candidateBanks", [])) != {"A", "B"}):
        raise ValueError("Finalizer capacity evidence does not hash-bind both retained five-root bank reports.")
    for filename in ("candidate-validation.json", "github-run-evidence.json", "capacity-primary-bank.json", "capacity-alternate-bank.json", "root-health.json", "deterministic-atlas-suite.log", "sprint18-app-candidate-runtime-audit.json", "sprint18-application-suite.log"):
        item = evidence_root / filename
        if not item.is_file() or item.stat().st_size == 0:
            raise ValueError(f"Required retained qualification evidence is missing: {filename}.")
    execution_path = evidence_root / "qualification-execution.json"
    execution = None
    if run_id in ('49819470700', '49762622801') and not execution_path.is_file():
        raise ValueError('Resumed qualification requires independently verified current execution evidence.')
    if execution_path.exists():
        execution = read_json(execution_path)
        if run_id == '49819470700':
            current_path = evidence_root / 'current-eligibility-revalidation.json'
            current = read_json(current_path)
            if (current.get('schema') != 'atlas-retained-eligibility-revalidation-v1' or current.get('state') != 'passed'
                    or current.get('producerRunId') != run_id or current.get('originalEvidenceSha256') != sha256(evidence_root / 'eligibility-evidence.json')
                    or execution.get('currentEligibilitySha256') != sha256(current_path)):
                raise ValueError('Current retained eligibility is not bound to this checkpoint.')
        if (execution.get("schema") != "atlas-resumed-qualification-execution-v1"
                or execution.get("state") != "passed"
                or execution.get("repository") != "joerfreeman02/transport-planner-toolkit"
                or execution.get("producerRunId") != run_id
                or execution.get("producerCommitSha") != commit_sha
                or execution.get("applicationCommitSha") != application_commit_sha
                or execution.get("ref") != ref or execution.get("runAttempt") != "1"
                or not str(execution.get("runId", "")).isdigit()
                or execution["runId"] == run_id or not COMMIT.fullmatch(str(execution.get("commitSha", "")))
                or execution.get("candidateValidationSha256") != sha256(evidence_root / "candidate-validation.json")
                or execution.get("applicationSuiteSha256") != sha256(application_suite_log)
                or execution.get("applicationAuditSha256") != sha256(evidence_root / "sprint18-app-candidate-adapter-runtime-audit.json")
                or execution.get("currentGithubEvidenceSha256") != sha256(evidence_root / "current-github-run-evidence.json")
                or execution.get("currentDeterministicLogSha256") != sha256(evidence_root / "current-deterministic-atlas-suite.log")):
            raise ValueError("Resumed qualification execution is not bound to the retained candidate and exact test evidence.")
    result = {
        "schema": "atlas-main-production-qualification-checkpoint-v1",
        "state": "technically-qualified",
        "publicationAuthority": "not-authorized",
        "identity": {"repository": "joerfreeman02/transport-planner-toolkit", "ref": ref,
                     "commitSha": commit_sha, "workflowPath": github["workflowPath"],
                     "workflowId": github["workflowId"], "runId": run_id,
                     "runAttempt": run_attempt, "event": github["event"],
                     "candidateGeneratedAt": status["candidateGeneratedAt"], "release": release,
                     "applicationCommitSha": application_commit_sha},
        "candidate": {"completeData": tree_identity(site / "atlas/data"),
                      "bus": tree_identity(site / "atlas/data/bus"),
                      "tnds": tree_identity(site / "atlas/data/bus-tnds"),
                      "nptg": tree_identity(site / "atlas/data/nptg"),
                      "statusManifestSha256": sha256(status_path),
                      "releaseConfigSha256": sha256(release_path),
                      "busManifestSha256": sha256(bus_path),
                      "tndsManifestSha256": sha256(tnds_path),
                      "nptgManifestSha256": sha256(nptg_path)},
        "qualification": {"eligibilityEvidenceSha256": sha256(evidence_root / "eligibility-evidence.json"),
                          "validationReportSha256": sha256(evidence_root / "candidate-validation.json"),
                          "githubRunEvidenceSha256": sha256(evidence_root / "github-run-evidence.json"),
                          "primaryCapacitySha256": sha256(evidence_root / "capacity-primary-bank.json"),
                          "alternateCapacitySha256": sha256(evidence_root / "capacity-alternate-bank.json"),
                          "rootHealthSha256": sha256(evidence_root / "root-health.json"),
                          "sprint18ApplicationAuditSha256": sha256(evidence_root / "sprint18-app-candidate-runtime-audit.json"),
                          "sprint18ApplicationSuiteLogSha256": sha256(application_suite_log),
                          "testLogSha256": sha256(test_log),
                          "banks": sorted(bank_ids), "allocationMode": "service-shard-balanced-v1"},
        "limitations": ["Technical candidate eligibility does not authorize publication, pointer activation, application deployment, or schedule changes."],
    }
    if execution is not None:
        result["qualification"]["executionEvidenceSha256"] = sha256(execution_path)
        result["qualificationExecution"] = {key: execution[key] for key in ("runId", "runAttempt", "commitSha", "jobId")}
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--site-root", type=Path, required=True)
    parser.add_argument("--evidence-root", type=Path, required=True)
    parser.add_argument("--banks-file", type=Path, required=True)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--run-attempt", required=True)
    parser.add_argument("--commit-sha", required=True)
    parser.add_argument("--application-commit-sha", required=True)
    parser.add_argument("--application-runtime-audit", type=Path, required=True)
    parser.add_argument("--application-suite-log", type=Path, required=True)
    parser.add_argument("--ref", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    # Normalize workflow-supplied paths into the retained evidence directory
    # under the exact names the checkpoint validator hashes.
    evidence_root = args.evidence_root.resolve()
    application_audit = args.application_runtime_audit.resolve()
    application_suite_log = args.application_suite_log.resolve()
    if application_audit != evidence_root / "sprint18-app-candidate-runtime-audit.json":
        (evidence_root / "sprint18-app-candidate-runtime-audit.json").write_bytes(application_audit.read_bytes())
    if application_suite_log != evidence_root / "sprint18-application-suite.log":
        (evidence_root / "sprint18-application-suite.log").write_bytes(application_suite_log.read_bytes())
    result = create_checkpoint(args.site_root.resolve(), args.evidence_root.resolve(), args.banks_file.resolve(),
                               run_id=args.run_id, run_attempt=args.run_attempt,
                               commit_sha=args.commit_sha.lower(), application_commit_sha=args.application_commit_sha.lower(), ref=args.ref)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, sort_keys=True, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"schema": result["schema"], "state": result["state"],
                      "runId": result["identity"]["runId"], "commitSha": result["identity"]["commitSha"],
                      "publicationAuthority": result["publicationAuthority"]}, sort_keys=True))


if __name__ == "__main__":
    main()

"""GitHub run/step evidence must match the exact candidate producer."""
import json
import tempfile
import unittest
from pathlib import Path

from verify_github_candidate_evidence import verify_run_evidence


SHA = "a" * 40


class Response:
    def __init__(self, value):
        self.value = value

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def read(self):
        return json.dumps(self.value).encode()


class GithubEvidenceTests(unittest.TestCase):
    def fixture(self, *, conclusion="success", commit=SHA, attempt=1, branch="main",
                workflow_path=".github/workflows/atlas-bus-data-refresh.yml",
                job_name="Build and validate Bus/TNDS candidate"):
        run = {"id": 99, "run_attempt": attempt, "head_sha": commit, "head_branch": branch,
               "path": workflow_path, "status": "in_progress",
               "event": "workflow_dispatch", "workflow_id": 123}
        jobs = {"jobs": [{"id": 456, "name": job_name, "steps": [
            {"name": "Run deterministic ATLAS checks", "number": 8, "status": "completed", "conclusion": conclusion}
        ]}]}

        def opener(request, timeout=30):
            return Response(run if request.full_url.endswith("/runs/99") else jobs)
        return opener

    def test_requires_exact_hosted_run_attempt_sha_and_successful_step(self):
        with tempfile.TemporaryDirectory() as temp:
            log = Path(temp) / "suite.log"
            log.write_text("ATLAS Alpha.15 deterministic suite passed.\n", encoding="utf-8")
            evidence = verify_run_evidence(api_url="https://api.github.com", repository="joerfreeman02/transport-planner-toolkit",
                                           token="read-only", run_id="99", attempt="1", expected_sha=SHA,
                                           expected_ref="refs/heads/main", test_log=log, opener=self.fixture())
            self.assertEqual(evidence["stepConclusion"], "success")
            self.assertEqual(evidence["commitSha"], SHA)
            self.assertEqual(evidence["jobId"], "456")

    def test_fails_if_github_step_failed_or_sha_does_not_match(self):
        with tempfile.TemporaryDirectory() as temp:
            log = Path(temp) / "suite.log"
            log.write_text("non-empty is not proof\n", encoding="utf-8")
            common = {"api_url": "https://api.github.com", "repository": "joerfreeman02/transport-planner-toolkit",
                      "token": "read-only", "run_id": "99", "attempt": "1", "expected_sha": SHA,
                      "expected_ref": "refs/heads/main", "test_log": log}
            with self.assertRaisesRegex(ValueError, "does not independently prove"):
                verify_run_evidence(**common, opener=self.fixture(conclusion="failure"))
            with self.assertRaisesRegex(ValueError, "exact active candidate run"):
                verify_run_evidence(**common, opener=self.fixture(commit="c" * 40))

    def test_requires_log_digest_after_github_step_success(self):
        with tempfile.TemporaryDirectory() as temp:
            log = Path(temp) / "missing.log"
            with self.assertRaisesRegex(ValueError, "log is missing"):
                verify_run_evidence(api_url="https://api.github.com", repository="joerfreeman02/transport-planner-toolkit",
                                    token="read-only", run_id="99", attempt="1", expected_sha=SHA,
                                    expected_ref="refs/heads/main", test_log=log, opener=self.fixture())

    def test_requires_exact_completion_marker_even_when_log_is_nonempty(self):
        with tempfile.TemporaryDirectory() as temp:
            log = Path(temp) / "suite.log"
            log.write_text("Tests failed, but tee kept this file non-empty.\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "exact successful-suite completion marker"):
                verify_run_evidence(api_url="https://api.github.com", repository="joerfreeman02/transport-planner-toolkit",
                                    token="read-only", run_id="99", attempt="1", expected_sha=SHA,
                                    expected_ref="refs/heads/main", test_log=log, opener=self.fixture())

    def test_supports_exact_qualification_workflow_identity(self):
        with tempfile.TemporaryDirectory() as temp:
            log = Path(temp) / "suite.log"
            log.write_text("ATLAS Alpha.15 deterministic suite passed.\n", encoding="utf-8")
            evidence = verify_run_evidence(
                api_url="https://api.github.com", repository="joerfreeman02/transport-planner-toolkit",
                token="read-only", run_id="99", attempt="1", expected_sha=SHA,
                expected_ref="refs/heads/main", test_log=log,
                expected_workflow_path=".github/workflows/atlas-bus-production-qualification.yml",
                expected_job_name="Production qualification only",
                opener=self.fixture(workflow_path=".github/workflows/atlas-bus-production-qualification.yml",
                                    job_name="Production qualification only"))
            self.assertEqual(evidence["workflowPath"], ".github/workflows/atlas-bus-production-qualification.yml")
            self.assertEqual(evidence["jobName"], "Production qualification only")
            with self.assertRaisesRegex(ValueError, "exact active candidate run"):
                verify_run_evidence(
                    api_url="https://api.github.com", repository="joerfreeman02/transport-planner-toolkit",
                    token="read-only", run_id="99", attempt="1", expected_sha=SHA,
                    expected_ref="refs/heads/main", test_log=log,
                    expected_workflow_path=".github/workflows/atlas-bus-production-qualification.yml",
                    expected_job_name="Production qualification only", opener=self.fixture())


if __name__ == "__main__":
    unittest.main()

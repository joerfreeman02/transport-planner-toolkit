from __future__ import annotations

import copy
import unittest

from artifact_identity import normalize_sha256, verify_artifact_identity, verify_reservation_payload


HEX = "a" * 64
COMMIT = "b" * 40


def producer_run() -> dict:
    return {
        "id": 12345, "head_sha": COMMIT, "head_branch": "codex/atlas-auto-updater-au3-c3-20261130",
        "run_attempt": 1, "repository": {"full_name": "joerfreeman02/transport-planner-toolkit", "id": 6789},
    }


def artifact() -> dict:
    return {
        "id": 24680, "name": "atlas-test-artifact", "digest": f"sha256:{HEX}",
        "expired": False, "size_in_bytes": 15,
        "workflow_run": {
            "id": 12345, "repository_id": 6789, "head_repository_id": 6789,
            "head_branch": "codex/atlas-auto-updater-au3-c3-20261130", "head_sha": COMMIT,
        },
    }


def verify(api_artifact: dict | None = None, run: dict | None = None, **expected):
    return verify_artifact_identity(
        api_artifact if api_artifact is not None else artifact(),
        run if run is not None else producer_run(),
        expected_id=expected.get("expected_id", "24680"),
        expected_name=expected.get("expected_name", "atlas-test-artifact"),
        expected_digest=expected.get("expected_digest", HEX),
        expected_run_id=expected.get("expected_run_id", "12345"),
        expected_commit_sha=expected.get("expected_commit_sha", COMMIT),
        expected_branch=expected.get("expected_branch", "codex/atlas-auto-updater-au3-c3-20261130"),
        expected_repository=expected.get("expected_repository", "joerfreeman02/transport-planner-toolkit"),
        expected_repository_id=expected.get("expected_repository_id", 6789),
        expected_attempt=expected.get("expected_attempt", 1),
    )


class ArtifactDigestTests(unittest.TestCase):
    def test_bare_and_prefixed_digests_canonicalize_identically(self):
        self.assertEqual(normalize_sha256(HEX), f"sha256:{HEX}")
        self.assertEqual(normalize_sha256(f"sha256:{HEX.upper()}"), f"sha256:{HEX}")
        self.assertEqual(normalize_sha256(HEX.upper()), f"sha256:{HEX}")

    def test_rejects_missing_malformed_or_ambiguous_digest_representations(self):
        for value in (None, "", " " + HEX, HEX + " ", "a" * 63, "a" * 65,
                      "g" + "a" * 63, "SHA256:" + HEX, "sha1:" + HEX,
                      "sha256", "sha256:sha256:" + HEX, "sha256: " + HEX):
            with self.subTest(value=value):
                with self.assertRaises(ValueError):
                    normalize_sha256(value)

    def test_rejects_conflicting_valid_digests(self):
        with self.assertRaisesRegex(ValueError, "differs"):
            verify(expected_digest="c" * 64)


class ArtifactIdentityTests(unittest.TestCase):
    def test_accepts_actual_api_prefix_and_bare_upload_output(self):
        actual = verify(expected_digest=HEX)
        self.assertEqual(actual["artifactDigest"], f"sha256:{HEX}")
        self.assertEqual(actual["producerAttempt"], "1")

    def test_accepts_case_only_digest_representation_difference(self):
        api_artifact = artifact()
        api_artifact["digest"] = f"sha256:{HEX.upper()}"
        self.assertEqual(verify(api_artifact, expected_digest=HEX.upper())["artifactDigest"], f"sha256:{HEX}")

    def test_rejects_wrong_artifact_id(self):
        with self.assertRaisesRegex(ValueError, "ID mismatch"):
            verify(expected_id="24681")

    def test_rejects_wrong_name(self):
        with self.assertRaisesRegex(ValueError, "name mismatch"):
            verify(expected_name="other-name")

    def test_rejects_missing_or_expired_artifact(self):
        for state in (None, True):
            actual = artifact()
            actual["expired"] = state
            with self.subTest(state=state), self.assertRaisesRegex(ValueError, "expired"):
                verify(actual)

    def test_rejects_wrong_producer_run(self):
        actual = artifact()
        actual["workflow_run"]["id"] = 54321
        with self.assertRaisesRegex(ValueError, "artifact producer run ID"):
            verify(actual)

    def test_rejects_wrong_producer_commit(self):
        actual = artifact()
        actual["workflow_run"]["head_sha"] = "c" * 40
        with self.assertRaisesRegex(ValueError, "producer commit"):
            verify(actual)

    def test_rejects_wrong_attempt_repository_or_branch(self):
        run = producer_run()
        run["run_attempt"] = 2
        with self.assertRaisesRegex(ValueError, "attempt mismatch"):
            verify(run=run)
        run = producer_run()
        run["repository"]["id"] = 9999
        with self.assertRaisesRegex(ValueError, "repository ID mismatch"):
            verify(run=run)
        with self.assertRaisesRegex(ValueError, "branch mismatch"):
            verify(expected_branch="main")

    def test_rejects_invalid_size_or_missing_producer(self):
        actual = artifact()
        actual["size_in_bytes"] = 0
        with self.assertRaisesRegex(ValueError, "size"):
            verify(actual)
        with self.assertRaisesRegex(ValueError, "producer workflow run ID"):
            verify(run={"id": 54321})


class ReservationPayloadTests(unittest.TestCase):
    def test_requires_exact_replacement_and_source_lineage(self):
        expected = {"schema": "atlas-au3-c4-replacement-reservation-v1", "originalRunId": "46652126883",
                    "replacementRunId": "12345", "replacementAttempt": "1", "primaryArtifactId": "15189771956"}
        verify_reservation_payload(copy.deepcopy(expected), expected)
        changed = copy.deepcopy(expected)
        changed["originalRunId"] = "wrong"
        with self.assertRaisesRegex(ValueError, "content or source lineage"):
            verify_reservation_payload(changed, expected)
        changed = copy.deepcopy(expected)
        changed["unexpected"] = "extra"
        with self.assertRaisesRegex(ValueError, "content or source lineage"):
            verify_reservation_payload(changed, expected)


if __name__ == "__main__":
    unittest.main()

"""Hosted reservation workflow must bind admission to GitHub's real event context."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = (ROOT / ".github/workflows/atlas-au3-c3-validation.yml").read_text(encoding="utf-8")
RESERVATION = (ROOT / "tools/atlas-bus-data/create_au3_c4_reservation.py").read_text(encoding="utf-8")


def job(name: str) -> str:
    match = re.search(rf"(?ms)^  {re.escape(name)}:\n(.*?)(?=^  [A-Za-z0-9_-]+:\s*$|\Z)", WORKFLOW)
    if not match:
        raise AssertionError(f"Missing workflow job {name}")
    return match.group(1)


class ReservationWorkflowContractTests(unittest.TestCase):
    def test_non_consuming_rehearsal_uses_actual_event_context_and_restores_probe(self):
        integration = job("c4-artifact-identity-integration")
        self.assertIn("[AU-3-C4-RESERVATION-INTEGRATION]", integration)
        self.assertIn("create_au3_c4_reservation.py --mode rehearsal", integration)
        self.assertNotIn("EVENT_BEFORE", integration)
        self.assertIn('"GITHUB_EVENT_PATH"', RESERVATION)
        self.assertIn('event.get("before")', RESERVATION)
        restore = job("c4-artifact-identity-restore")
        self.assertIn("artifact-ids: ${{ needs.c4-artifact-identity-integration.outputs.reservation_id }}", restore)
        self.assertIn("atlas-au3-c4-reservation-probe-v1", restore)
        self.assertIn("bounded-reservation-admission-integration-only", restore)
        self.assertIn("'consumesAuthorization':False", restore)

    def test_non_consuming_rest_rehearsal_checks_exact_historical_archive(self):
        rehearsal = job("c4-rest-admission-rehearsal")
        self.assertIn("[AU-3-C4-REST-ADMISSION-REHEARSAL]", rehearsal)
        self.assertIn("/actions/artifacts/15825491457/zip", rehearsal)
        self.assertIn("c27587500dafc935e644895fff713639d88d042a73cb40cecaac9269494d136f", rehearsal)
        self.assertIn("unzip -tq", rehearsal)
        self.assertIn("c4-replacement-reservation.json", rehearsal)
        self.assertIn('"$attempt" -lt 4', rehearsal)
        self.assertNotIn("actions: write", rehearsal)
        self.assertNotIn("upload-artifact@v4", rehearsal)

    def test_single_national_authorization_is_exact_head_and_does_not_need_new_archive(self):
        reservation = job("c4-replacement-reservation")
        self.assertIn("[AU-3-C4-NATIONAL-COMPLETION-APPROVED]", reservation)
        self.assertIn("[AU-3-C4-CONTROLLED-REPLAY]", reservation)
        self.assertIn("run_attempt == 1", reservation)
        self.assertIn("create_au3_c4_reservation.py --mode national", reservation)
        self.assertNotIn("EVENT_BEFORE", reservation)
        self.assertNotIn("EVENT_BEFORE", RESERVATION)
        self.assertIn("c4-rest-rehearsal-run.json", reservation)
        self.assertIn("c4-recovered-attempt-artifact.json", reservation)
        self.assertIn("c4-previous-national-attempt-run.json", reservation)
        self.assertIn("AU-3-C4-REST-ADMISSION-AUTHORIZATION-2026-12-04-03.json", reservation)
        self.assertIn("durable admission record", reservation)
        self.assertNotIn("actions/upload-artifact", reservation)
        self.assertNotIn("actions/download-artifact", reservation)
        replay = job("c4-national-historical-replay")
        self.assertIn("c4-replacement-reservation", replay)
        self.assertIn("[AU-3-C4-NATIONAL-COMPLETION-APPROVED]", replay)
        self.assertIn("primary_artifact_digest: 'sha256:0ce5d2e363e1ac44786bc5f384a9f71f809940207bd7cb1e91dff8a9c5c1fe5c'", replay)
        self.assertIn("tnds_artifact_digest: 'sha256:201c2b47e2ee8c817f48ddc21b843528e5d62f76c386659d2d0196b4c09e482d'", replay)


if __name__ == "__main__":
    unittest.main()

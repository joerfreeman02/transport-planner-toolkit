import hashlib
import os
from _test_environment import scoped_environment
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from restore_authenticated_qualification_artifact import download_restore, restore


class RestoreAuthenticatedArtifactTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.archive = self.root / "artifact.zip"
        self.destination = self.root / "restored"

    def tearDown(self):
        self.temp.cleanup()

    def archive_with(self, name):
        with zipfile.ZipFile(self.archive, "w") as archive:
            archive.writestr(name, b"verified payload")
        return hashlib.sha256(self.archive.read_bytes()).hexdigest(), self.archive.stat().st_size

    def test_verified_payload_is_restored_without_overwriting(self):
        digest, size = self.archive_with("candidate-site/data.json")
        restore(self.archive, self.destination, digest, size, ["candidate-site"])
        self.assertEqual((self.destination / "candidate-site/data.json").read_bytes(), b"verified payload")
        with self.assertRaisesRegex(ValueError, "destination already exists"):
            restore(self.archive, self.destination, digest, size, ["candidate-site"])

    def test_mismatched_digest_and_unsafe_members_fail_before_writing(self):
        digest, size = self.archive_with("candidate-site/data.json")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            restore(self.archive, self.destination, "0" * 64, size, ["candidate-site"])
        self.assertFalse(self.destination.exists())
        for name in ("../outside", "candidate-site/../../outside", "other/data.json"):
            with self.subTest(name=name):
                digest, size = self.archive_with(name)
                with self.assertRaisesRegex(ValueError, "Unsafe"):
                    restore(self.archive, self.destination, digest, size, ["candidate-site"])
                self.assertFalse(self.destination.exists())

    def test_download_restores_only_pinned_bytes_and_never_overwrites(self):
        digest, size = self.archive_with("candidate-site/data.json")
        spec = (123, digest, size, "restored", ["candidate-site"])
        calls = []

        def download(command, *, stdout, check):
            self.assertTrue(check)
            self.assertEqual(command, ["gh", "api", "repos/joerfreeman02/transport-planner-toolkit/actions/artifacts/123/zip"])
            calls.append(123)
            stdout.write(self.archive.read_bytes())

        with patch.dict("restore_authenticated_qualification_artifact.ARTIFACTS", {"fixture": spec}), \
                scoped_environment({"GH_TOKEN": "fixture"}), \
                patch("restore_authenticated_qualification_artifact.subprocess.run", side_effect=download):
            download_restore("fixture", self.root, destination_root=self.root)
            self.assertEqual(calls, [123])
            self.assertEqual((self.destination / "candidate-site/data.json").read_bytes(), b"verified payload")
            with self.assertRaisesRegex(ValueError, "already exists"):
                download_restore("fixture", self.root, destination_root=self.root)
            self.assertEqual(calls, [123])
        self.assertFalse(list(self.root.glob("atlas-retained-*")))


if __name__ == "__main__":
    unittest.main()

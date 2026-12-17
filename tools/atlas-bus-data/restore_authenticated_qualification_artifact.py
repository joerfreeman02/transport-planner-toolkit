#!/usr/bin/env python3
"""Expand an authenticated retained Actions ZIP into a new, bounded directory."""
import argparse
import hashlib
import os
import shutil
import stat
import subprocess
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

ARTIFACTS = {
    'qualified-prepared': (17019933624, '5dfe75eb4d4251403b064caa985876dde0a9f67fa8a5bc4a0b3b9fa48efee67d', 4198472261,
                           'retained-prepared', ['pages-site/atlas/data', 'pages-site/atlas/config/atlas-release.json', 'qualification-evidence/candidate-validation.json']),
    'qualified-input': (17022240313, '956f1761768e346791027c735e412bba2e7987d3e8b6010d4214d6026da9c76d', 9629959,
                        'retained-qualified-input', ['pages-site/atlas/data/status/manifest.json', 'qualification-evidence']),
    "run75": (12275615359, "5cad24e0a47a4c77a8ec8616d746bf9f538404420fcb9505f297607632e1a471", 2549732499,
              "retained-run75", ["candidate-site", "review-checkpoint"]),
    "prepared": (16993115726, "8b6cf20cb8e560dd2d765a923f5a6380f1248c5b4cfdeb1d64f7394822eeb488", 4045760039,
                 "retained-prepared", ["pages-site/atlas/data", "pages-site/atlas/config/atlas-release.json", "qualification-evidence/candidate-validation.json"]),
    "diagnostics": (16992996349, "4fa2a465c06757d284f8c7422203facb9c6e68c0665a144e9e9c38e050cc0cf2", 38402,
                    "retained-diagnostics", ["candidate-validation.json", "deterministic-atlas-suite.log", "primary-source-checkpoint.json",
                                             "python-national-suite.log", "root-health.json", "sprint18-application-suite.log", "sprint18-python-national-suite.log"]),
}


def download_restore(kind, runner_temp, *, destination_root=None, download=None):
    artifact_id, sha, size, destination, prefixes = ARTIFACTS[kind]
    target = (destination_root or Path.cwd()) / destination
    if target.exists():
        raise ValueError("Retained artifact destination already exists.")
    if download is None:
        if not os.environ.get("GH_TOKEN"):
            raise ValueError("An authenticated GitHub token is required.")

        def download(artifact, stream):
            subprocess.run(["gh", "api", f"repos/joerfreeman02/transport-planner-toolkit/actions/artifacts/{artifact}/zip"],
                           stdout=stream, check=True)

    # Only this invocation's temporary transfer is removed after verification.
    with tempfile.TemporaryDirectory(prefix="atlas-retained-", dir=runner_temp) as temporary:
        archive = Path(temporary) / "artifact.zip"
        with archive.open("xb") as stream:
            download(artifact_id, stream)
        restore(archive, target, sha, size, prefixes)


def restore(archive, destination, expected_sha, expected_size, prefixes):
    archive, destination = archive.resolve(), destination.resolve()
    if destination.exists() or archive.stat().st_size != expected_size:
        raise ValueError("Archive size differs or destination already exists.")
    digest = hashlib.sha256()
    with archive.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    if digest.hexdigest() != expected_sha:
        raise ValueError("Retained artifact SHA-256 differs from the reviewed identity.")
    with zipfile.ZipFile(archive) as source:
        members = source.infolist()
        seen, total = set(), 0
        for item in members:
            name = PurePosixPath(item.filename)
            key = str(name).casefold()
            if (not name.parts or name.is_absolute() or ".." in name.parts
                    or "\\" in item.filename or ":" in item.filename or key in seen
                    or stat.S_ISLNK(item.external_attr >> 16)
                    or not any(str(name) == p or str(name).startswith(p + "/")
                               or (item.is_dir() and p.startswith(str(name) + "/")) for p in prefixes)):
                raise ValueError("Unsafe or unexpected retained artifact member.")
            seen.add(key)
            total += item.file_size
        if not members or total > 32 * 1024**3 or shutil.disk_usage(destination.parent).free < total + 1024**3:
            raise ValueError("Insufficient disk headroom for retained artifact expansion.")
        destination.mkdir()
        for item in members:
            target = destination.joinpath(*PurePosixPath(item.filename).parts)
            if item.is_dir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with source.open(item) as incoming, target.open("xb") as output:
                    shutil.copyfileobj(incoming, output, 1024 * 1024)
    print(f"Verified and restored {len(members)} members, {total} bytes.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--download-kind", choices=ARTIFACTS, required=True)
    args = parser.parse_args()
    runner_temp = os.environ.get("RUNNER_TEMP")
    if not runner_temp:
        parser.error("RUNNER_TEMP is required")
    download_restore(args.download_kind, Path(runner_temp))

#!/usr/bin/env python3
"""Expand an authenticated retained Actions ZIP into a new, bounded directory."""
import argparse
import hashlib
import shutil
import stat
import zipfile
from pathlib import Path, PurePosixPath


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
    parser.add_argument("archive", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("sha256")
    parser.add_argument("size", type=int)
    parser.add_argument("prefix", nargs="+")
    args = parser.parse_args()
    restore(args.archive, args.destination, args.sha256, args.size, args.prefix)

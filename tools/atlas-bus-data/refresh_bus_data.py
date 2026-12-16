#!/usr/bin/env python3
"""Headless authoritative Bus refresh used by local CI and GitHub Actions.

The command always builds under the supplied site root. It never replaces the
currently deployed dataset; Pages deployment is a later workflow job.
"""
from __future__ import annotations

import argparse
import ftplib
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.request
import urllib.error
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from source_snapshot import BODS_REGIONS, load_and_verify as load_and_verify_source_snapshot, materialise_for_preparation, snapshot_from_staging

TNDS_REGIONS = ("EA", "EM", "NE", "NW", "SE", "SW", "WM", "Y")
NAPTAN_URL = "https://naptan.api.dft.gov.uk/v1/access-nodes?dataFormat=csv"
NAPTAN_XML_URL = "https://naptan.api.dft.gov.uk/v1/access-nodes?dataFormat=xml"
NPTG_XML_URL = "https://naptan.api.dft.gov.uk/v1/nptg"
BODS_URL = "https://data.bus-data.dft.gov.uk/timetable/download/"
BODS_DOWNLOAD_ROOT = "https://data.bus-data.dft.gov.uk/timetable/download/gtfs-file/"
TNDS_HOST = "ftp.tnds.basemap.co.uk"
TNDS_PATH = "/TNDSV2.5/"
TNDS_TRANSFER_ATTEMPTS = 3
TNDS_TRANSFER_BACKOFF_SECONDS = (1, 2)


class RefreshError(RuntimeError):
    pass


def bods_region_set_is_exact(regions: object) -> bool:
    if not isinstance(regions, list) or len(regions) != len(BODS_REGIONS):
        return False
    names = [item.get("region") if isinstance(item, dict) else None for item in regions]
    return (
        all(isinstance(name, str) for name in names)
        and len(set(names)) == len(BODS_REGIONS)
        and set(names) == set(BODS_REGIONS)
    )


def load_release_metadata(site: Path) -> dict[str, str]:
    metadata_path = site / "atlas" / "config" / "atlas-release.json"
    try:
        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
        version = str(metadata["version"])
        build = str(metadata["build"])
    except (OSError, KeyError, TypeError, ValueError) as error:
        raise RefreshError(f"ATLAS release metadata is missing or invalid: {metadata_path}") from error
    if not re.fullmatch(r"\d+\.\d+\.\d+-(?:alpha|beta)\.\d+", version) or not re.fullmatch(rf"ATLAS-{re.escape(version)}-\d{{8}}", build):
        raise RefreshError(f"ATLAS release metadata has invalid version/build identity: {metadata_path}")
    return {"version": version, "build": build}


def now_utc() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def frozen_snapshot_date(snapshot_manifest: dict) -> str:
    """Return the immutable acquisition date for a verified frozen snapshot."""
    created_at = snapshot_manifest.get("createdAt")
    if not isinstance(created_at, str) or not created_at.strip():
        raise RefreshError("Verified source snapshot manifest has missing or invalid createdAt acquisition timestamp")
    try:
        parsed = datetime.fromisoformat(created_at.strip().replace("Z", "+00:00"))
    except ValueError as error:
        raise RefreshError("Verified source snapshot manifest has missing or invalid createdAt acquisition timestamp") from error
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise RefreshError("Verified source snapshot manifest has missing or invalid createdAt acquisition timestamp")
    return parsed.date().isoformat()


def source_acquisition_window(manifest: dict, label: str, *, now: datetime | None = None) -> dict:
    """Check the original per-source acquisition times, never the reprocessing time."""
    now = now or datetime.now(timezone.utc)
    entries = manifest.get("sources")
    if not isinstance(entries, list) or not entries:
        raise RefreshError(f"{label} source acquisition timestamps are missing")
    times = []
    for entry in entries:
        if not isinstance(entry, dict):
            raise RefreshError(f"{label} source acquisition record is malformed")
        try:
            value = entry["acquiredAt"]
            acquired = datetime.fromisoformat(value.replace("Z", "+00:00"))
            if acquired.tzinfo is None or acquired > now or acquired < now - timedelta(days=8):
                raise ValueError("outside freshness window")
        except (KeyError, TypeError, AttributeError, ValueError) as error:
            raise RefreshError(f"{label} source {entry.get('path', 'unknown')} has no eligible original acquisition timestamp") from error
        times.append(acquired.astimezone(timezone.utc))
    return {"sourceCount": len(times), "earliestAcquiredAt": min(times).isoformat().replace("+00:00", "Z"),
            "latestAcquiredAt": max(times).isoformat().replace("+00:00", "Z")}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def download(url: str, destination: Path, label: str = "authoritative source", opener=urllib.request.urlopen) -> dict:
    request = urllib.request.Request(url, headers={"User-Agent": "ATLAS-bus-refresh/2.0 (+https://github.com/joerfreeman02/transport-planner-toolkit)"})
    last_error = None
    for attempt in range(3):
        try:
            with opener(request, timeout=120) as response, destination.open("wb") as output:
                shutil.copyfileobj(response, output)
                status = getattr(response, "status", None) or response.getcode()
                content_type = response.headers.get("Content-Type") if response.headers else None
            if destination.stat().st_size == 0:
                raise RefreshError(f"{label} returned an empty response (HTTP {status}): {url}")
            return {"identity": url, "httpStatus": status, "contentType": content_type, "sourceHash": sha256(destination)}
        except urllib.error.HTTPError as error:
            if error.code < 500 or attempt == 2:
                raise RefreshError(f"{label} returned HTTP {error.code}: {url}") from error
            last_error = error
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            if attempt == 2:
                raise RefreshError(f"{label} could not be downloaded: {url}") from error
            last_error = error
        if last_error:
            time.sleep(2 ** attempt)
    raise RefreshError(f"{label} could not be downloaded: {url}") from last_error


def acquire_prepared_data_v2_sources(staging: Path, download_fn=download, naptan_url: str = NAPTAN_XML_URL) -> tuple[Path, Path, dict]:
    """Acquire and hash the v2 foundation sources without building or publishing.

    The caller may choose an ATCO-area query (for example 490 or 210) through
    ``naptan_url`` for bounded checks.  No
    source is interpreted as CSV and no raw response is retained in the
    prepared output; only hashes and schema metadata are returned.
    """
    naptan = staging / "naptan.xml"
    nptg = staging / "nptg.xml"
    naptan_source = download_fn(naptan_url, naptan, label="NaPTAN XML source")
    nptg_source = download_fn(NPTG_XML_URL, nptg, label="NPTG XML source")
    return naptan, nptg, {"naptan": {"identity": naptan_url, **naptan_source}, "nptg": {"identity": NPTG_XML_URL, **nptg_source}}


def safe_extract(archive: Path, destination: Path) -> None:
    try:
        destination.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(archive) as source:
            for member in source.infolist():
                target = (destination / member.filename).resolve()
                if destination.resolve() not in target.parents:
                    raise RefreshError(f"Archive contains an unsafe path: {archive.name}")
            source.extractall(destination)
    except (zipfile.BadZipFile, OSError) as error:
        raise RefreshError(f"Corrupt or unreadable archive: {archive.name}") from error


def acquire_bods(staging: Path, download_fn=download) -> tuple[Path, dict]:
    gtfs = staging / "gtfs"
    gtfs.mkdir(parents=True)
    metadata = []
    for region in BODS_REGIONS:
        url = f"{BODS_DOWNLOAD_ROOT}{region}/"
        archive = gtfs / f"{region}.zip"
        source = download_fn(url, archive, label=f"BODS {region} GTFS source")
        try:
            with zipfile.ZipFile(archive) as feed:
                required = {"agency.txt", "stops.txt", "routes.txt", "calendar.txt", "trips.txt", "stop_times.txt"}
                missing = sorted(required - set(feed.namelist()))
                if missing:
                    raise RefreshError(f"BODS {region} GTFS archive is missing required files: {', '.join(missing)}")
        except zipfile.BadZipFile as error:
            raise RefreshError(f"BODS {region} endpoint did not return a valid GTFS ZIP: {url}") from error
        metadata.append({"region": region, **source})
    print(f"BODS: all {len(BODS_REGIONS)} regional GTFS feeds acquired", flush=True)
    aggregate = hashlib.sha256("".join(f"{item['region']}:{item['sourceHash']}" for item in metadata).encode("ascii")).hexdigest()
    return gtfs, {"identity": BODS_DOWNLOAD_ROOT, "regions": metadata, "sourceHash": aggregate}


def tnds_region_from_filename(name: str) -> str | None:
    """Return a region only when the filename has exactly one whole token."""
    basename = str(name).replace("\\", "/").rsplit("/", 1)[-1]
    if any(token in basename.casefold() for token in ("registration", "register", "nonregional", "non-regional")):
        return None
    matches = re.findall(r"(?:^|[-_.])(EA|EM|NE|NW|SE|SW|WM|Y)(?=[-_.]|$)", basename, flags=re.IGNORECASE)
    return matches[0].upper() if len(matches) == 1 else None


def select_tnds_region_archives(names: list[str]) -> dict[str, str]:
    """Require exactly one unambiguous, non-registration archive per region."""
    candidates = {region: [] for region in TNDS_REGIONS}
    ambiguous_names = []
    token_pattern = re.compile(r"(?:^|[-_.])(EA|EM|NE|NW|SE|SW|WM|Y)(?=[-_.]|$)", re.IGNORECASE)
    for raw_name in names:
        basename = str(raw_name).replace("\\", "/").rsplit("/", 1)[-1]
        if not basename.casefold().endswith(".zip"):
            continue
        lowered = basename.casefold()
        if any(token in lowered for token in ("registration", "register", "nonregional", "non-regional")):
            continue
        matches = [match.upper() for match in token_pattern.findall(basename)]
        if len(matches) > 1:
            ambiguous_names.append(basename)
        elif len(matches) == 1:
            candidates[matches[0]].append(basename)
    if ambiguous_names:
        raise RefreshError("Ambiguous TNDS regional archive filenames: " + ", ".join(sorted(_safe_candidate_filename(name) for name in ambiguous_names)))
    duplicate = {region: sorted(values) for region, values in candidates.items() if len(values) > 1}
    if duplicate:
        details = "; ".join(f"{region}: {', '.join(_safe_candidate_filename(name) for name in names)}" for region, names in sorted(duplicate.items()))
        raise RefreshError("Multiple TNDS regional archive candidates: " + details)
    missing = [region for region in TNDS_REGIONS if not candidates[region]]
    if missing:
        raise RefreshError("TNDS archive candidates missing regions: " + ", ".join(missing))
    return {region: candidates[region][0] for region in TNDS_REGIONS}


def _safe_candidate_filename(name: str) -> str:
    safe = "".join(char if char.isprintable() else "?" for char in str(name))
    return safe[:160]


def ftp_files(ftp_factory, username: str, password: str) -> list[str]:
    try:
        with ftp_factory(TNDS_HOST, timeout=120) as ftp:
            ftp.login(username, password)
            ftp.cwd(TNDS_PATH)
            return [name for name in ftp.nlst() if name.lower().endswith(".zip")]
    except Exception as error:
        raise RefreshError("TNDS authentication or directory acquisition failed") from error


def _safe_ftp_error(error: BaseException, username: str, password: str) -> str:
    message = str(error).strip() or type(error).__name__
    for secret in (username, password):
        if secret:
            message = message.replace(secret, "[redacted]")
    return message


def _is_retryable_ftp_error(error: BaseException) -> bool:
    return isinstance(error, (ConnectionError, EOFError, TimeoutError, OSError, ftplib.error_temp))


def _download_tnds_region(
    raw: Path,
    staging: Path,
    region: str,
    name: str,
    username: str,
    password: str,
    ftp_factory,
    sleep_fn=time.sleep,
) -> int:
    target = raw / name
    partial = raw / f".{name}.part"
    extracted = staging / "tnds-xml" / region
    for attempt in range(1, TNDS_TRANSFER_ATTEMPTS + 1):
        partial.unlink(missing_ok=True)
        target.unlink(missing_ok=True)
        try:
            with ftp_factory(TNDS_HOST, timeout=120) as ftp:
                ftp.login(username, password)
                ftp.cwd(TNDS_PATH)
                with partial.open("wb") as output:
                    ftp.retrbinary(f"RETR {name}", output.write)
            size = partial.stat().st_size
            if size == 0:
                raise RefreshError(f"TNDS {region} archive was empty")
            partial.replace(target)
            safe_extract(target, extracted)
            print(f"TNDS {region}: transfer complete ({size} bytes)", flush=True)
            return size
        except RefreshError as error:
            category = "archive validation"
            retryable = False
            message = _safe_ftp_error(error, username, password)
        except Exception as error:
            category = "transient FTP/network" if _is_retryable_ftp_error(error) else "FTP transfer"
            retryable = _is_retryable_ftp_error(error)
            message = _safe_ftp_error(error, username, password)
        finally:
            partial.unlink(missing_ok=True)
            if target.exists() and not extracted.exists():
                target.unlink(missing_ok=True)

        print(
            f"TNDS {region} download attempt {attempt}/{TNDS_TRANSFER_ATTEMPTS} failed "
            f"({category}) for {name}: {message}",
            file=sys.stderr,
            flush=True,
        )
        if not retryable or attempt == TNDS_TRANSFER_ATTEMPTS:
            raise RefreshError(
                f"TNDS {region} archive acquisition failed after {attempt}/{TNDS_TRANSFER_ATTEMPTS} "
                f"attempts ({name}; {category}: {message})"
            )
        sleep_fn(TNDS_TRANSFER_BACKOFF_SECONDS[attempt - 1])
    raise AssertionError("unreachable")


def acquire_tnds(
    staging: Path,
    username: str,
    password: str,
    ftp_factory=ftplib.FTP,
    sleep_fn=time.sleep,
) -> tuple[Path, dict]:
    if not username or not password:
        raise RefreshError("TNDS_USERNAME and TNDS_PASSWORD are required; no interactive prompt is available")
    raw = staging / "tnds-raw"
    raw.mkdir(parents=True)
    names = ftp_files(ftp_factory, username, password)
    selected = select_tnds_region_archives(names)
    sizes = {}
    for region in TNDS_REGIONS:
        sizes[region] = _download_tnds_region(
            raw,
            staging,
            region,
            selected[region],
            username,
            password,
            ftp_factory,
            sleep_fn=sleep_fn,
        )
    hashes = {region: sha256(raw / name) for region, name in selected.items()}
    aggregate = hashlib.sha256("".join(f"{region}:{hashes[region]}" for region in sorted(hashes)).encode("ascii")).hexdigest()
    return staging / "tnds-xml", {"identity": f"ftp://{TNDS_HOST}{TNDS_PATH}", "regions": list(TNDS_REGIONS), "regionHashes": hashes, "regionBytes": sizes, "sourceHash": aggregate}


TNDS_SNAPSHOT_SCHEMA = "atlas-bus-tnds-source-snapshot-v1"
TNDS_SNAPSHOT_STATE = "ACQUIRED / UNINTERPRETED / VERIFIED / QUARANTINED"
TNDS_ACQUIRING_STATE = "ACQUIRING / UNINTERPRETED / INCOMPLETE / QUARANTINED"


def _new_tnds_snapshot_manifest(root: Path) -> dict:
    from source_snapshot import now_utc, write_manifest

    timestamp = now_utc()
    manifest = {
        "schema": TNDS_SNAPSHOT_SCHEMA,
        "snapshotKind": "TNDS COMPARISON SNAPSHOT",
        "state": TNDS_ACQUIRING_STATE,
        "quarantined": True,
        "diagnosticOnly": True,
        "preparationOnly": True,
        "runtimeActive": False,
        "productionEligible": False,
        "neverUseAsProductionCheckpoint": True,
        "snapshotId": None,
        "createdAt": timestamp,
        "acquisitionTimestamp": timestamp,
        "updatedAt": timestamp,
        "producer": {
            "workflow": os.environ.get("GITHUB_WORKFLOW"),
            "runId": os.environ.get("GITHUB_RUN_ID"),
            "repositoryCommitSha": os.environ.get("GITHUB_SHA"),
            "repository": os.environ.get("GITHUB_REPOSITORY"),
            "ref": os.environ.get("GITHUB_REF"),
        },
        "sources": [],
        "sourceCount": len(TNDS_REGIONS),
        "expectedRegionCount": len(TNDS_REGIONS),
        "completedSourceCount": 0,
        "completedRegionCount": 0,
        "progress": [],
        "regions": list(TNDS_REGIONS),
    }
    write_manifest(root, manifest)
    return manifest


def acquire_tnds_snapshot(
    destination: str | Path,
    username: str,
    password: str,
    ftp_factory=ftplib.FTP,
    sleep_fn=time.sleep,
) -> dict:
    """Acquire raw TNDS archives into a separate durable quarantine snapshot.

    This path intentionally does not extract or parse TransXChange. It shares
    the primary snapshot's atomic file and checkpoint semantics while keeping
    TNDS out of the primary source manifest and Planner runtime.
    """
    from source_snapshot import (
        _acquire_durable_source,
        _checkpoint,
        SourceSnapshotError,
        now_utc,
        sha256_file,
        validate_zip_source,
        write_manifest,
    )

    root = Path(destination).resolve()
    root.mkdir(parents=True, exist_ok=True)
    manifest_path = root / "manifest.json"
    if manifest_path.is_file():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise RefreshError(f"TNDS durable acquisition manifest is invalid: {manifest_path}") from error
    else:
        manifest = _new_tnds_snapshot_manifest(root)
    manifest.setdefault("expectedRegionCount", len(TNDS_REGIONS))
    if "producer" not in manifest:
        manifest["producer"] = {"workflow": None, "runId": None, "repositoryCommitSha": None,
                                "repository": None, "ref": None,
                                "lineageStatus": "NOT_CAPTURED_FOR_PREEXISTING_SNAPSHOT"}

    if not username or not password:
        manifest["state"] = "BLOCKED / CREDENTIALS REQUIRED / QUARANTINED"
        manifest["lastError"] = "TNDS ACQUISITION BLOCKED — SECURE CREDENTIALS REQUIRED"
        write_manifest(root, manifest)
        raise RefreshError("TNDS ACQUISITION BLOCKED — SECURE CREDENTIALS REQUIRED")

    manifest["state"] = TNDS_ACQUIRING_STATE
    manifest["quarantined"] = True
    manifest["productionEligible"] = False
    manifest["diagnosticOnly"] = True
    write_manifest(root, manifest)
    try:
        names = ftp_files(ftp_factory, username, password)
        selected = select_tnds_region_archives(names)

        def downloader(identity, partial, label=None):
            remote_name = str(identity).rsplit("/", 1)[-1]
            region = tnds_region_from_filename(remote_name)
            if region not in selected:
                raise RefreshError("TNDS source identity has no supported region")
            last_error = None
            for attempt in range(1, TNDS_TRANSFER_ATTEMPTS + 1):
                offset = partial.stat().st_size if partial.is_file() else 0
                try:
                    partial.parent.mkdir(parents=True, exist_ok=True)
                    with partial.open("ab" if offset else "wb") as output:
                        with ftp_factory(TNDS_HOST, timeout=120) as ftp:
                            ftp.login(username, password)
                            ftp.cwd(TNDS_PATH)
                            try:
                                if offset:
                                    ftp.retrbinary(f"RETR {remote_name}", output.write, rest=offset)
                                else:
                                    ftp.retrbinary(f"RETR {remote_name}", output.write)
                            except ftplib.error_perm as resume_error:
                                # Some TNDS FTP endpoints do not implement REST STREAM.
                                # Restart safely on a fresh session rather than appending
                                # a full archive to the retained partial bytes.
                                reply = str(resume_error).lstrip()
                                if not offset or not reply.startswith(("500", "501", "502", "504")):
                                    raise
                                output.close()
                                partial.unlink(missing_ok=True)
                                with ftp_factory(TNDS_HOST, timeout=120) as restart_ftp:
                                    restart_ftp.login(username, password)
                                    restart_ftp.cwd(TNDS_PATH)
                                    with partial.open("wb") as restart_output:
                                        restart_ftp.retrbinary(f"RETR {remote_name}", restart_output.write)
                    validate_zip_source(partial)
                    return {"identity": identity, "sourceHash": sha256_file(partial), "bytes": partial.stat().st_size}
                except Exception as error:
                    last_error = error
                    if offset and isinstance(error, SourceSnapshotError):
                        # A resumed stream that does not form a valid archive is
                        # discarded. The next bounded attempt starts from byte zero.
                        partial.unlink(missing_ok=True)
                        if attempt < TNDS_TRANSFER_ATTEMPTS:
                            print(f"TNDS {region} resumed archive failed validation; restarting from byte zero", file=sys.stderr, flush=True)
                            sleep_fn(TNDS_TRANSFER_BACKOFF_SECONDS[attempt - 1])
                            continue
                    retryable = _is_retryable_ftp_error(error)
                    message = _safe_ftp_error(error, username, password)
                    if not retryable or attempt == TNDS_TRANSFER_ATTEMPTS:
                        raise RefreshError(f"TNDS {region} archive acquisition failed after {attempt}/{TNDS_TRANSFER_ATTEMPTS} attempts ({message})") from error
                    print(f"TNDS {region} durable transfer attempt {attempt}/{TNDS_TRANSFER_ATTEMPTS} failed: {message}", file=sys.stderr, flush=True)
                    sleep_fn(TNDS_TRANSFER_BACKOFF_SECONDS[attempt - 1])
            raise RefreshError(f"TNDS {region} archive acquisition failed: {last_error}")

        for region in TNDS_REGIONS:
            remote_name = selected[region]
            identity = f"ftp://{TNDS_HOST}{TNDS_PATH}{remote_name}"
            _acquire_durable_source(
                root,
                manifest,
                relative=f"sources/{region}.zip",
                identity=identity,
                fmt="tnds-zip",
                region=region,
                remote_metadata={"remoteFilename": remote_name, "transport": "FTP"},
                downloader=downloader,
                validator=validate_zip_source,
                label=f"TNDS {region} raw source",
            )
            manifest["completedRegionCount"] = len({str(item.get("region", "")).upper() for item in manifest.get("sources", []) if item.get("region")})
            _checkpoint(manifest, root)
    except Exception as error:
        manifest["state"] = TNDS_ACQUIRING_STATE
        manifest["lastError"] = _safe_ftp_error(error, username, password)
        manifest["completedRegionCount"] = len({str(item.get("region", "")).upper() for item in manifest.get("sources", []) if item.get("region")})
        _checkpoint(manifest, root)
        raise

    entries = sorted(manifest.get("sources", []), key=lambda item: item["path"])
    manifest["sources"] = entries
    manifest["snapshotId"] = hashlib.sha256("".join(item["sha256"] for item in entries).encode("ascii")).hexdigest()
    manifest["state"] = TNDS_SNAPSHOT_STATE
    manifest["verifiedAt"] = now_utc()
    manifest["completedRegionCount"] = len(TNDS_REGIONS)
    manifest.pop("lastError", None)
    _checkpoint(manifest, root)
    return manifest


def load_and_verify_tnds_snapshot(root: str | Path) -> dict:
    """Verify exact quarantined TNDS source identity before preparation."""
    from source_snapshot import _safe_relative, sha256_file, validate_zip_source

    base = Path(root).resolve()
    try:
        manifest = json.loads((base / "manifest.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise RefreshError("TNDS quarantine manifest is missing or invalid") from error
    if manifest.get("schema") != TNDS_SNAPSHOT_SCHEMA or manifest.get("state") != TNDS_SNAPSHOT_STATE:
        raise RefreshError("TNDS snapshot is not ACQUIRED / UNINTERPRETED / VERIFIED / QUARANTINED")
    if manifest.get("quarantined") is not True or manifest.get("productionEligible") is not False or manifest.get("runtimeActive") is not False:
        raise RefreshError("TNDS snapshot is missing quarantine or runtime-ineligibility flags")
    entries = manifest.get("sources")
    if not isinstance(entries, list) or len(entries) != len(TNDS_REGIONS) or manifest.get("sourceCount") != len(TNDS_REGIONS):
        raise RefreshError("TNDS snapshot source count is incomplete")
    regions, paths = [], []
    for entry in entries:
        if not isinstance(entry, dict): raise RefreshError("TNDS snapshot has a malformed source entry")
        region = str(entry.get("region", "")).upper()
        relative = str(entry.get("path", "")).replace("\\", "/")
        if region not in TNDS_REGIONS or relative != f"sources/{region}.zip":
            raise RefreshError("TNDS snapshot contains an unexpected source path or region")
        if region in regions or relative in paths: raise RefreshError("TNDS snapshot contains duplicate region or source path")
        path = _safe_relative(base, relative)
        if not path.is_file() or path.stat().st_size != int(entry.get("bytes", -1)) or sha256_file(path) != entry.get("sha256"):
            raise RefreshError(f"TNDS snapshot hash/size verification failed for {region}")
        validate_zip_source(path)
        regions.append(region); paths.append(relative)
    if set(regions) != set(TNDS_REGIONS) or manifest.get("completedRegionCount") != len(TNDS_REGIONS):
        raise RefreshError("TNDS snapshot does not contain exactly one verified archive for every region")
    snapshot_id = hashlib.sha256("".join(entry["sha256"] for entry in sorted(entries, key=lambda item: item["path"])).encode("ascii")).hexdigest()
    if manifest.get("snapshotId") != snapshot_id: raise RefreshError("TNDS snapshot identity does not match its source hashes")
    return manifest


def validate_tnds_region_coverage(tnds_manifest: dict) -> tuple[list[str], dict[str, int]]:
    processed_regions = sorted({str(region).strip().upper() for region in tnds_manifest.get("regions", []) if str(region).strip()})
    if set(processed_regions) != set(TNDS_REGIONS):
        expected = ", ".join(TNDS_REGIONS)
        received = ", ".join(processed_regions) or "none"
        raise RefreshError(f"Prepared TNDS candidate region coverage incomplete: expected {expected}; received {received}")

    raw_counts = tnds_manifest.get("regionServiceCounts")
    if not isinstance(raw_counts, dict):
        raise RefreshError("Prepared TNDS candidate regionServiceCounts are missing or malformed")
    region_counts: dict[str, int] = {}
    for raw_region, count in raw_counts.items():
        region = str(raw_region).strip().upper()
        if region in region_counts:
            raise RefreshError(f"Prepared TNDS candidate regionServiceCounts contains duplicate region {region}")
        region_counts[region] = count
    for region in TNDS_REGIONS:
        if region not in region_counts:
            raise RefreshError(f"Prepared TNDS candidate regionServiceCounts missing region {region}")
        count = region_counts[region]
        if isinstance(count, bool) or not isinstance(count, int) or count < 0:
            raise RefreshError(f"Prepared TNDS candidate regionServiceCounts for region {region} is malformed")
        if count == 0:
            raise RefreshError(f"Prepared TNDS candidate retained no services for region {region}.")

    service_count = tnds_manifest.get("serviceCount")
    if isinstance(service_count, bool) or not isinstance(service_count, int) or service_count < 0:
        raise RefreshError("Prepared TNDS candidate serviceCount is missing or malformed")
    expected_service_count = sum(region_counts[region] for region in TNDS_REGIONS)
    if expected_service_count != service_count:
        raise RefreshError(
            f"Prepared TNDS candidate regionServiceCounts total {expected_service_count} "
            f"does not match serviceCount {service_count}"
        )
    return processed_regions, {region: region_counts[region] for region in TNDS_REGIONS}


def candidate_metrics(site: Path) -> dict:
    bus_manifest_path = site / "atlas" / "data" / "bus" / "manifest.json"
    tnds_manifest_path = site / "atlas" / "data" / "bus-tnds" / "manifest.json"
    try:
        bus = json.loads(bus_manifest_path.read_text(encoding="utf-8"))
        tnds = json.loads(tnds_manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise RefreshError("Prepared candidate manifests are missing or invalid") from error
    if not bus.get("stopShards") or not bus.get("serviceShards"):
        raise RefreshError("Prepared NaPTAN/BODS candidate is empty")
    tnds_shards = tnds.get("serviceShards")
    if "services" in tnds:
        raise RefreshError("Prepared TNDS candidate contains obsolete inline services; expected stop-prefix service shards")
    if not isinstance(tnds_shards, dict) or not tnds_shards:
        raise RefreshError("Prepared TNDS candidate serviceShards are missing or malformed")
    received_regions, region_service_counts = validate_tnds_region_coverage(tnds)
    tnds_bounded = tnds.get("schema") == "atlas-prepared-bus-tnds-v2"
    tnds_paths = []
    if all(isinstance(values, list) for values in tnds_shards.values()):
        for prefix, values in tnds_shards.items():
            fragments: dict[str, list[dict]] = {}
            for item in values:
                relative = item.get("path") if tnds_bounded and isinstance(item, dict) else item
                if isinstance(relative, str):
                    tnds_paths.append(relative)
                if tnds_bounded:
                    if not isinstance(item, dict) or not isinstance(item.get("stopIds"), list):
                        raise RefreshError(f"Prepared TNDS candidate shard descriptor for {prefix} is malformed")
                    size = item.get("uncompressedBytes")
                    maximum = tnds.get("runtimeShardMaxBytes", 8 * 1024 * 1024)
                    if isinstance(size, bool) or not isinstance(size, int) or size < 1:
                        raise RefreshError(f"Prepared TNDS candidate shard {relative} omits its bounded decompressed size")
                    if size > min(maximum, 8 * 1024 * 1024):
                        raise RefreshError(f"Prepared TNDS candidate shard exceeds the bounded {min(maximum, 8 * 1024 * 1024)}-byte limit: {relative}")
                    fragment_fields = ("parentServiceId", "fragmentId", "fragmentOrdinal", "fragmentCount", "fragmentDepartureEvidenceCount", "parentDepartureEvidenceCount", "parentEvidenceByDayCounts")
                    present = [field in item for field in fragment_fields]
                    if any(present):
                        if not all(present) or not isinstance(item["parentServiceId"], str) or not isinstance(item["fragmentId"], str):
                            raise RefreshError(f"Prepared TNDS candidate fragment descriptor {relative} is malformed")
                        ordinal, count = item["fragmentOrdinal"], item["fragmentCount"]
                        if isinstance(ordinal, bool) or not isinstance(ordinal, int) or isinstance(count, bool) or not isinstance(count, int) or count < 2 or not 1 <= ordinal <= count:
                            raise RefreshError(f"Prepared TNDS candidate fragment ordinal is malformed for {relative}")
                        day_counts = item["parentEvidenceByDayCounts"]
                        if (not isinstance(day_counts, dict) or set(day_counts) != {"monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"}
                                or any(isinstance(value, bool) or not isinstance(value, int) or value < 0 for value in day_counts.values())
                                or sum(day_counts.values()) != item["parentDepartureEvidenceCount"]):
                            raise RefreshError(f"Prepared TNDS candidate per-day fragment evidence counts are malformed for {relative}")
                        fragments.setdefault(item["parentServiceId"], []).append(item)
            for parent, descriptors in fragments.items():
                count = descriptors[0]["fragmentCount"]
                ordinals = [descriptor["fragmentOrdinal"] for descriptor in descriptors]
                if any(descriptor["fragmentCount"] != count for descriptor in descriptors) or sorted(ordinals) != list(range(1, count + 1)):
                    raise RefreshError(f"Prepared TNDS candidate has an incomplete or duplicated fragment set for {parent} in prefix {prefix}")
    if not tnds_paths or not isinstance(tnds.get("serviceShardKeyLength"), int) or tnds["serviceShardKeyLength"] < 1:
        raise RefreshError("Prepared TNDS candidate does not contain valid stop-prefix shards")
    for relative in list(bus["stopShards"].values()) + [item for values in bus["serviceShards"].values() for item in values] + tnds_paths:
        if not (site / "atlas" / "data" / ("bus-tnds" if relative in tnds_paths else "bus") / relative).is_file():
            raise RefreshError(f"Prepared candidate references a missing file: {relative}")
    bods_regions = bus.get("sources", {}).get("bods", {}).get("regions", [])
    counts = bus.get("counts", {}) if bus.get("schema") == "atlas-prepared-bus-data-v2" else {}
    metrics = {
        "naptanStopCount": bus.get("sources", {}).get("naptan", {}).get("stopCount", 0),
        "bodsRegionCount": len(bods_regions),
        "bodsServiceCount": sum(int(region.get("serviceCount", 0) or 0) for region in bods_regions),
        "tndsRegionCount": len(received_regions),
        "tndsProcessedRegions": received_regions,
        "tndsRegionServiceCounts": region_service_counts,
        "tndsSourceFileCounts": tnds.get("sourceFileCounts", {}),
        "tndsParsedFileCounts": tnds.get("parsedFileCounts", {}),
        "tndsIgnoredRegistrationFileCounts": tnds.get("ignoredRegistrationFileCounts", {}),
        "tndsServiceCount": tnds["serviceCount"],
        "tndsLogicalRecordCount": tnds.get("logicalRecordCount", tnds["serviceCount"]),
        "tndsFragmentRecordCount": tnds.get("fragmentRecordCount", 0),
    }
    if bus.get("schema") == "atlas-prepared-bus-data-v2":
        metrics.update({
            "activeStopPointCount": counts.get("activeStopPointCount", metrics["naptanStopCount"]),
            "logicalGroupCount": counts.get("logicalGroupCount", 0),
            "localityCount": counts.get("localityCount", 0),
            "districtCount": counts.get("districtCount", 0),
            "stopShardCount": counts.get("stopShardCount", len(bus.get("stopShards", {}))),
            "serviceShardCount": counts.get("serviceShardCount", sum(len(value) for value in bus.get("serviceShards", {}).values())),
            "logicalGroupShardCount": counts.get("logicalGroupShardCount", len(bus.get("groupShards", {}))),
            "localityShardCount": counts.get("localityShardCount", len(bus.get("localityShards", {}))),
            "v2Qa": bus.get("qa", {}),
        })
    return metrics


def bus_candidate_metrics(site: Path) -> dict:
    """Validate and measure only the Bus v2 candidate; never requires TNDS."""
    bus_manifest_path = site / "atlas" / "data" / "bus" / "manifest.json"
    try:
        bus = json.loads(bus_manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise RefreshError("Prepared Bus v2 manifest is missing or invalid") from error
    if bus.get("schema") != "atlas-prepared-bus-data-v2":
        raise RefreshError("Bus-only diagnostic requires the prepared Bus v2 schema")
    bods_regions = bus.get("sources", {}).get("bods", {}).get("regions", [])
    if not bods_region_set_is_exact(bods_regions):
        received = [item.get("region") if isinstance(item, dict) else None for item in bods_regions] if isinstance(bods_regions, list) else []
        raise RefreshError(f"Candidate Bus v2 BODS regions must contain exactly once: {', '.join(BODS_REGIONS)}; received: {', '.join(str(name) for name in received)}")
    if not bus.get("stopShards") or not bus.get("serviceShards"):
        raise RefreshError("Prepared Bus v2 candidate is empty")
    roots = site / "atlas" / "data" / "bus"
    paths = list(bus["stopShards"].values()) + [path for paths in bus["serviceShards"].values() for path in paths]
    paths += list(bus.get("groupShards", {}).values()) + list(bus.get("localityShards", {}).values())
    paths += list(bus.get("referenceStopPointShards", {}).values())
    for relative in paths:
        if not (roots / relative).is_file():
            raise RefreshError(f"Prepared Bus v2 candidate references a missing file: {relative}")
    counts = bus.get("counts", {})
    return {
        "naptanStopCount": bus.get("sources", {}).get("naptan", {}).get("stopCount", 0),
        "bodsRegionCount": len(bus.get("sources", {}).get("bods", {}).get("regions", [])),
        "bodsServiceCount": sum(int(region.get("serviceCount", 0) or 0) for region in bus.get("sources", {}).get("bods", {}).get("regions", [])),
        "activeStopPointCount": counts.get("activeStopPointCount", 0),
        "logicalGroupCount": counts.get("logicalGroupCount", 0),
        "localityCount": counts.get("localityCount", 0),
        "districtCount": counts.get("districtCount", 0),
        "referenceStopPointCount": counts.get("referenceStopPointCount", 0),
        "stopShardCount": counts.get("stopShardCount", 0),
        "serviceShardCount": counts.get("serviceShardCount", 0),
        "diagnosticOnly": True,
    }


def validate_candidate(site: Path, baseline: dict | None = None, bus_only: bool = False) -> dict:
    metrics = bus_candidate_metrics(site) if bus_only else candidate_metrics(site)
    baseline = baseline or {}
    keys = ("naptanStopCount", "bodsServiceCount") if bus_only else ("naptanStopCount", "bodsServiceCount", "tndsServiceCount")
    for key in keys:
        previous = int(baseline.get(key, 0) or 0)
        current = int(metrics.get(key, 0) or 0)
        if previous and current < previous * 0.5:
            raise RefreshError(f"Candidate {key} collapsed from {previous} to {current}; below the 50% safety threshold")
    previous_regions = int(baseline.get("bodsRegionCount", 0) or 0)
    if previous_regions and metrics["bodsRegionCount"] < previous_regions:
        raise RefreshError(f"Candidate BODS region count collapsed from {previous_regions} to {metrics['bodsRegionCount']}")
    return metrics


def baseline_metrics(site: Path) -> dict:
    manifest = site / "atlas" / "data" / "bus" / "manifest.json"
    tnds_manifest = site / "atlas" / "data" / "bus-tnds" / "manifest.json"
    if not manifest.is_file():
        return {}
    try:
        bus = json.loads(manifest.read_text(encoding="utf-8"))
        if bus.get("schema") not in {"atlas-prepared-bus-data-v1", "atlas-prepared-bus-data-v2"}:
            return {}
        bods = bus.get("sources", {}).get("bods", {})
        naptan_stops = int(bus.get("sources", {}).get("naptan", {}).get("stopCount", 0) or 0)
        bods_regions = bods.get("regions", [])
        bods_region_count = len(bods_regions)
        bods_service_count = sum(int(region.get("serviceCount", 0) or 0) for region in bods_regions)
        # An incomplete/placeholder manifest is not a zero-valued baseline.
        # Return no baseline so the caller can fall back to the bundled data.
        if naptan_stops <= 0 or bods_region_count <= 0 or bods_service_count <= 0:
            return {}
        result = {
            "naptanStopCount": naptan_stops,
            "bodsRegionCount": bods_region_count,
            "bodsServiceCount": bods_service_count,
        }
        if tnds_manifest.is_file():
            tnds = json.loads(tnds_manifest.read_text(encoding="utf-8"))
            if set(tnds.get("regions", [])) == set(TNDS_REGIONS):
                result["tndsRegionCount"] = len(tnds["regions"])
                result["tndsServiceCount"] = int(tnds.get("serviceCount", len(tnds.get("services", []))) or 0)
        return result
    except (OSError, json.JSONDecodeError, TypeError, ValueError):
        return {}


def source_outcome(source_hash: str, previous: dict | None) -> tuple[str, str | None]:
    previous_hash = (previous or {}).get("sourceHash")
    if not previous_hash:
        return "UPDATED", "INITIAL AUTOMATED BASELINE"
    return ("CHECKED_NO_CHANGE", None) if previous_hash == source_hash else ("UPDATED", None)


def source_snapshot_status(manifest: dict) -> dict:
    """Render snapshot provenance from the authoritative snapshot manifest."""
    reuse = manifest.get("reuse") if isinstance(manifest.get("reuse"), dict) else {}
    return {
        "schema": manifest["schema"],
        "snapshotId": manifest["snapshotId"],
        "state": manifest["state"],
        "reused": bool(reuse.get("reused", False)),
        "reuseMode": manifest.get("reuseMode"),
        "reuse": reuse,
        "producer": manifest.get("producer", {}),
        "currentSourceFreshnessClaimed": manifest.get("currentSourceFreshnessClaimed"),
        "diagnosticOnly": manifest["diagnosticOnly"],
        "productionEligible": manifest["productionEligible"],
    }


def run(args: argparse.Namespace) -> dict:
    started = now_utc()
    site = Path(args.site_root).resolve()
    previous_root = Path(args.previous_root).resolve() if args.previous_root else None
    previous_status_path = (previous_root or site) / "atlas" / "data" / "status" / "manifest.json"
    try:
        previous_status = json.loads(previous_status_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        previous_status = {}
    deployed_baseline = baseline_metrics(previous_root) if previous_root and previous_status else {}
    baseline = deployed_baseline if deployed_baseline else baseline_metrics(site)
    prepared_schema = getattr(args, "prepared_schema", "v1")
    bus_only = bool(getattr(args, "bus_only_diagnostic", False))
    review_only = bool(getattr(args, "review_only", False))
    if bus_only and prepared_schema != "v2":
        raise RefreshError("Bus-only diagnostic requires prepared schema v2")
    if prepared_schema not in {"v1", "v2"}:
        raise RefreshError("prepared schema must be v1 or v2")
    if review_only and (prepared_schema != "v2" or bus_only):
        raise RefreshError("Review-only complete candidates require prepared schema v2")
    snapshot_root = Path(args.source_snapshot).resolve() if getattr(args, "source_snapshot", None) else None
    tnds_snapshot_root = Path(getattr(args, "tnds_source_snapshot", None)).resolve() if getattr(args, "tnds_source_snapshot", None) else None
    snapshot_week = bool(getattr(args, "snapshot_week", False))
    if snapshot_week and not (snapshot_root and getattr(args, "acquisition_disabled", False) and prepared_schema == "v2" and not bus_only):
        raise RefreshError("--snapshot-week requires a complete offline v2 candidate from verified source snapshots")
    if getattr(args, "acquisition_disabled", False) and (not snapshot_root or (not bus_only and not tnds_snapshot_root)):
        raise RefreshError("--acquisition-disabled requires --source-snapshot and, for a complete candidate, --tnds-source-snapshot")
    # Validate identity before any source acquisition, extraction or staging.
    release = load_release_metadata(site)
    staging = site.parent / f"atlas-bus-refresh-staging-{os.getpid()}"
    if staging.exists():
        raise RefreshError(f"Refresh staging already exists; preserve it before retrying: {staging}")
    staging.mkdir(parents=True)
    try:
        acquisition_windows = {}
        if getattr(args, "require_fresh_sources", False) and not (snapshot_root and tnds_snapshot_root):
            raise RefreshError("Fresh-source qualification requires both explicit retained source snapshots")
        snapshot_manifest = None
        if snapshot_root:
            if prepared_schema != "v2":
                raise RefreshError("--source-snapshot requires prepared schema v2")
            verified_source_manifest = load_and_verify_source_snapshot(snapshot_root, expected_source_count=11)
            if getattr(args, "require_fresh_sources", False):
                verified_tnds = load_and_verify_tnds_snapshot(tnds_snapshot_root)
                acquisition_windows = {
                    "bus": source_acquisition_window(verified_source_manifest, "Bus"),
                    "tnds": source_acquisition_window(verified_tnds, "TNDS"),
                }
            source_bytes = sum(int(item.get("bytes", 0)) for item in verified_source_manifest.get("sources", []))
            primary_required = source_bytes * 2 + 1024**3
            if shutil.disk_usage(staging).free < primary_required:
                raise RefreshError("Primary source materialisation capacity gate blocked preparation")
            naptan, nptg, gtfs, snapshot_manifest = materialise_for_preparation(snapshot_root, staging)
            entries = {item["path"]: item for item in snapshot_manifest["sources"]}
            naptan_entry = entries["sources/naptan.xml"]
            nptg_entry = entries["sources/nptg.xml"]
            naptan_source = {"identity": naptan_entry["sourceIdentity"], "sourceHash": naptan_entry["sha256"], "httpStatus": None, "contentType": "application/xml", "remoteMetadata": naptan_entry.get("remoteMetadata", {})}
            xml_sources = {"naptan": naptan_source, "nptg": {"identity": nptg_entry["sourceIdentity"], "sourceHash": nptg_entry["sha256"], "httpStatus": None, "contentType": "application/xml", "remoteMetadata": nptg_entry.get("remoteMetadata", {})}}
            bods_regions = []
            for region in snapshot_manifest["regions"]:
                entry = entries[f"sources/bods/{region}.zip"]
                bods_regions.append({"region": region, "identity": entry["sourceIdentity"], "sourceHash": entry["sha256"], "sha256": entry["sha256"], "bytes": entry["bytes"], "remoteMetadata": entry.get("remoteMetadata", {}), "reused": True})
            bods = {"identity": "verified source snapshot", "regions": bods_regions, "sourceHash": hashlib.sha256("".join(f"{item['region']}:{item['sourceHash']}" for item in bods_regions).encode("ascii")).hexdigest()}
        elif prepared_schema == "v2":
            naptan, nptg, xml_sources = acquire_prepared_data_v2_sources(staging)
            naptan_source = xml_sources["naptan"]
            gtfs, bods = acquire_bods(staging)
        else:
            naptan = staging / "naptan.csv"
            naptan_source = download(NAPTAN_URL, naptan, label="NaPTAN source")
            gtfs, bods = acquire_bods(staging)
        if getattr(args, "source_snapshot_output", None) and not snapshot_root:
            if prepared_schema != "v2" or not bus_only:
                raise RefreshError("--source-snapshot-output is supported only for the Bus-only prepared-data v2 path")
            snapshot_manifest = snapshot_from_staging(staging, Path(args.source_snapshot_output).resolve(), xml_sources=xml_sources, bods=bods, producer_workflow=os.environ.get("GITHUB_WORKFLOW"), run_id=os.environ.get("GITHUB_RUN_ID"), repository_commit_sha=os.environ.get("GITHUB_SHA"))
        tnds_xml = None
        tnds = None
        if not bus_only:
            if tnds_snapshot_root:
                # Reuse the quarantined raw verifier, capacity gate, and existing
                # production TNDS preparer. The review path never calls FTP.
                from tnds_trust_diagnostic import capacity_checkpoint, prepare_tnds_handoff

                tnds_evidence = staging / "tnds-evidence"
                tnds_capacity = capacity_checkpoint(tnds_snapshot_root, tnds_evidence)
                if tnds_capacity.get("status") != "CAPACITY_SUFFICIENT":
                    raise RefreshError("TNDS capacity gate blocked preparation")
                site_tnds = site / "atlas" / "data" / "bus-tnds"
                shutil.rmtree(site_tnds, ignore_errors=True)
                tnds_handoff, _ = prepare_tnds_handoff(
                    tnds_snapshot_root,
                    staging / "tnds-extracted-input",
                    site_tnds,
                    node=os.environ.get("ATLAS_NODE", "node"),
                )
                raw_manifest = tnds_handoff["sourceManifest"]
                tnds_entries = sorted(raw_manifest["sources"], key=lambda item: item["path"])
                tnds_hashes = {str(item["region"]).upper(): item["sha256"] for item in tnds_entries}
                tnds = {
                    "identity": "verified quarantined TNDS source snapshot",
                    "regions": list(TNDS_REGIONS),
                    "regionHashes": tnds_hashes,
                    "sourceHash": hashlib.sha256("".join(f"{region}:{tnds_hashes[region]}" for region in sorted(tnds_hashes)).encode("ascii")).hexdigest(),
                    "snapshotId": raw_manifest["snapshotId"],
                    "producer": raw_manifest.get("producer", {}),
                    "preparedManifest": tnds_handoff["preparedManifest"],
                }
            else:
                if review_only or getattr(args, "acquisition_disabled", False):
                    raise RefreshError("Review-only complete candidate requires an explicit TNDS source snapshot")
                tnds_xml, tnds = acquire_tnds(staging, os.environ.get("TNDS_USERNAME", ""), os.environ.get("TNDS_PASSWORD", ""))
        site_bus = site / "atlas" / "data" / "bus"
        site_tnds = site / "atlas" / "data" / "bus-tnds"
        site_bus.parent.mkdir(parents=True, exist_ok=True)
        snapshot_date = frozen_snapshot_date(snapshot_manifest) if snapshot_root else datetime.now(timezone.utc).date().isoformat()
        build_command = [sys.executable, str(Path(__file__).with_name("build_static_index.py")), "--gtfs-dir", str(gtfs), "--output", str(site_bus), "--snapshot-date", snapshot_date, "--generated-at", started]
        if snapshot_week:
            build_command.append("--snapshot-week")
        if prepared_schema == "v2":
            build_command.extend(["--schema", "atlas-prepared-bus-data-v2", "--naptan-xml", str(naptan), "--nptg-xml", str(nptg)])
        else:
            build_command.extend(["--naptan", str(naptan)])
        subprocess.run(build_command, check=True)
        prepared_manifest_path = site_bus / "manifest.json"
        prepared_manifest = json.loads(prepared_manifest_path.read_text(encoding="utf-8"))
        for source in (("naptan", "nptg", "bods") if prepared_schema == "v2" else ("naptan", "bods")):
            prepared_manifest.get("sources", {}).get(source, {}).pop("downloadedAt", None)
        prepared_manifest_path.write_text(json.dumps(prepared_manifest, separators=(",", ":")) + "\n", encoding="utf-8")
        coverage_result = None
        if prepared_schema == "v2" and bus_only and snapshot_root:
            coverage_output = site / "diagnostic-output"
            coverage_command = [
                sys.executable,
                str(Path(__file__).with_name("coverage_ledger.py")),
                "--candidate-site", str(site),
                "--naptan-xml", str(naptan),
                "--gtfs-dir", str(gtfs),
                "--source-snapshot", str(snapshot_root),
                "--output", str(coverage_output),
            ]
            if previous_root:
                coverage_command.extend(["--previous-root", str(previous_root)])
            coverage_process = subprocess.run(coverage_command, check=True, capture_output=True, text=True)
            if coverage_process.stdout.strip():
                print(coverage_process.stdout, end="")
                try:
                    coverage_result = json.loads(coverage_process.stdout)
                except json.JSONDecodeError as error:
                    raise RefreshError("Coverage ledger did not return valid JSON") from error
        if not bus_only:
            if not tnds_snapshot_root:
                node = os.environ.get("ATLAS_NODE", "node")
                subprocess.run([node, str(Path(__file__).with_name("prepare_tnds.mjs")), "--input", str(tnds_xml), "--output", str(site_tnds), "--preparedAt", started], check=True)
        counts = validate_candidate(site, baseline, bus_only=bus_only)
        naptan_hash = sha256(naptan)
        naptan_outcome, naptan_note = source_outcome(naptan_hash, previous_status.get("sources", {}).get("naptan"))
        bods_outcome, bods_note = source_outcome(bods["sourceHash"], previous_status.get("sources", {}).get("bods"))
        sources = {
            "naptan": {"identity": NAPTAN_XML_URL if prepared_schema == "v2" else NAPTAN_URL, "checkedAt": started, "httpStatus": naptan_source["httpStatus"], "contentType": naptan_source["contentType"], "sourceHash": naptan_hash, "outcome": naptan_outcome, "preparedCount": counts["naptanStopCount"], "format": "xml" if prepared_schema == "v2" else "csv"},
            "bods": {"identity": bods["identity"], "checkedAt": started, "sourceHash": bods["sourceHash"], "outcome": bods_outcome, "regionsChecked": bods["regions"], "preparedCount": {"regions": counts["bodsRegionCount"], "services": counts["bodsServiceCount"]}},
            "tfl": {"outcome": "LIVE", "description": "Live source — checked when a London assessment is run"}
        }
        if not bus_only:
            tnds_outcome, tnds_note = source_outcome(tnds["sourceHash"], previous_status.get("sources", {}).get("tnds"))
            sources["tnds"] = {"identity": tnds["identity"], "checkedAt": started, "sourceHash": tnds["sourceHash"], "regionHashes": tnds["regionHashes"], "regionsChecked": tnds["regions"], "outcome": tnds_outcome, "preparedCount": counts["tndsServiceCount"], "processedRegions": counts["tndsProcessedRegions"], "regionServiceCounts": counts["tndsRegionServiceCounts"], "sourceFileCounts": counts["tndsSourceFileCounts"], "parsedFileCounts": counts["tndsParsedFileCounts"], "ignoredRegistrationFileCounts": counts["tndsIgnoredRegistrationFileCounts"]}
            if tnds.get("snapshotId"):
                sources["tnds"]["sourceSnapshot"] = {"schema": "atlas-bus-tnds-source-snapshot-v1", "snapshotId": tnds["snapshotId"], "producer": tnds["producer"], "state": "ACQUIRED / UNINTERPRETED / VERIFIED / QUARANTINED", "diagnosticOnly": True, "productionEligible": False}
            else:
                sources["tnds"]["transport"] = "legacy FTP; credentials supplied only to the runner"
        if prepared_schema == "v2":
            nptg_hash = sha256(nptg)
            nptg_outcome, nptg_note = source_outcome(nptg_hash, previous_status.get("sources", {}).get("nptg"))
            sources["nptg"] = {"identity": NPTG_XML_URL, "checkedAt": started, "httpStatus": xml_sources["nptg"]["httpStatus"], "contentType": xml_sources["nptg"]["contentType"], "sourceHash": nptg_hash, "outcome": nptg_outcome, "format": "xml"}
            if nptg_note: sources["nptg"]["note"] = nptg_note
        if snapshot_manifest:
            sources["sourceSnapshot"] = source_snapshot_status(snapshot_manifest)
            if acquisition_windows:
                sources["sourceSnapshot"]["acquisitionWindow"] = acquisition_windows["bus"]
                sources["sourceSnapshot"]["reused"] = True
                sources["sourceSnapshot"]["reuseMode"] = "VERIFIED_RETAINED"
                sources["sourceSnapshot"]["currentSourceFreshnessClaimed"] = False
                sources["tnds"]["sourceSnapshot"]["acquisitionWindow"] = acquisition_windows["tnds"]
                sources["tnds"]["sourceSnapshot"]["acquisitionMode"] = "VERIFIED_RETAINED"
                sources["tnds"]["sourceSnapshot"]["currentSourceFreshnessClaimed"] = False
        notes = [("naptan", naptan_note), ("bods", bods_note)]
        if not bus_only:
            notes.append(("tnds", tnds_note))
        for source, note in notes:
            if note: sources[source]["note"] = note
        status = {"schema": "atlas-bus-refresh-status-v1", "status": "sanity_checked" if bus_only else "validated", "candidateGeneratedAt": started, "version": release["version"], "build": release["build"], "repositoryCommit": os.environ.get("GITHUB_SHA"), "workflowRun": os.environ.get("GITHUB_RUN_ID"), "sources": sources, "preparedCounts": counts, "validation": "diagnostic_only" if bus_only else "passed", "diagnosticOnly": bus_only or review_only, "productionEligible": not bus_only and not review_only, "reviewOnly": review_only, "plannerEligible": False if (bus_only or review_only) else None, "publicationEligible": not (bus_only or review_only), "coverageLedger": coverage_result, "sanityThresholds": {"collapseMinimum": 0.5, "description": "Existing meaningful baselines must retain at least 50% of stop/service counts; BODS region count may not decrease."}}
        status_path = site / "atlas" / "data" / "status" / "manifest.json"
        status_path.parent.mkdir(parents=True, exist_ok=True)
        status_path.write_text(json.dumps(status, indent=2) + "\n", encoding="utf-8")
        if prepared_schema == "v2" and not bus_only:
            # Materialise the independent NPTG publication from the locality
            # shards built from this exact NPTG acquisition before the refresh
            # staging directory (including the original XML) is removed.
            node = os.environ.get("ATLAS_NODE", "node")
            materializer = Path(__file__).with_name("materialize_nptg_candidate.mjs")
            subprocess.run([node, str(materializer), str(site)], check=True)
        return status
    finally:
        shutil.rmtree(staging, ignore_errors=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site-root", required=True)
    parser.add_argument("--previous-root", help="Optional read-only copy of the last successful Pages deployment")
    parser.add_argument("--prepared-schema", choices=("v1", "v2"), default="v1", help="Prepared-data contract; v2 acquires XML NaPTAN and NPTG sources")
    parser.add_argument("--bus-only-diagnostic", action="store_true", help="Acquire and validate only the Bus v2 diagnostic; never contact TNDS FTP")
    parser.add_argument("--source-snapshot", help="Verified ACQUIRED / UNINTERPRETED source snapshot to prepare without acquisition")
    parser.add_argument("--source-snapshot-output", help="Write the freshly acquired v2 Bus sources as a reusable snapshot")
    parser.add_argument("--tnds-source-snapshot", help="Verified raw TNDS quarantine snapshot for offline review-candidate preparation")
    parser.add_argument("--acquisition-disabled", action="store_true", help="Fail closed unless an explicit verified source snapshot is supplied")
    parser.add_argument("--require-fresh-sources", action="store_true", help="Require original per-source acquisition timestamps within the production freshness window")
    parser.add_argument("--snapshot-week", action="store_true", help="Use the source snapshot week for a complete offline qualification candidate")
    parser.add_argument("--review-only", action="store_true", help="Mark the resulting full candidate ineligible for planner, publication, and production use")
    args = parser.parse_args()
    try:
        print(json.dumps(run(args), indent=2))
    except RefreshError as error:
        print(f"ATLAS Bus refresh failed safely: {error}", file=sys.stderr)
        raise SystemExit(1)


if __name__ == "__main__":
    main()

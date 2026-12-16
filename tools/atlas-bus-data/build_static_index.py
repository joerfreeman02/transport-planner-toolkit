#!/usr/bin/env python3
"""Build small browser-loadable NaPTAN/BODS shards from official bulk files."""

from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import io
import json
import math
import os
import re
import shutil
import stat
import zipfile
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

SCHEMA = "atlas-prepared-bus-data-v1"
V2_SCHEMA = "atlas-prepared-bus-data-v2"
DAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")


def has_scheduled_evidence(stop_schedules: dict) -> bool:
    """A StopPoint key is not timetable evidence unless a departure exists."""
    return any(
        isinstance(day_values, list)
        and any(isinstance(value, (int, float)) and not isinstance(value, bool) for value in day_values)
        for schedule in (stop_schedules or {}).values()
        for day_values in (schedule or {}).values()
    )
MAJOR_NAME = ("bus station", "coach station", "rail station", "railway station", "town centre", "city centre", "hospital", "airport", "university", "interchange", "shopping centre")
NAPTAN_URL = "https://naptan.api.dft.gov.uk/v1/access-nodes?dataFormat=csv"
BODS_URL = "https://data.bus-data.dft.gov.uk/timetable/download/gtfs-file/"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def clean(value: object) -> str:
    return str(value or "").strip()


GENERIC_ENDPOINT_NAMES = frozenset({
    "airport",
    "bus station",
    "city centre",
    "coach station",
    "high street",
    "hospital",
    "interchange",
    "rail station",
    "railway station",
    "shopping centre",
    "station",
    "town centre",
})


def circular_identity(calls: list[dict]) -> bool:
    """Classify a loop only from authoritative endpoint identity or strong fallback evidence."""
    if not calls:
        return False
    first, last = calls[0], calls[-1]
    first_id = clean(first.get("stop_id"))
    last_id = clean(last.get("stop_id"))
    if first_id or last_id:
        return bool(first_id and last_id and first_id == last_id)
    first_name = clean(first.get("name"))
    last_name = clean(last.get("name"))
    first_locality = clean(first.get("locality"))
    last_locality = clean(last.get("locality"))
    normal_name = first_name.casefold()
    return bool(
        first_name
        and normal_name == last_name.casefold()
        and normal_name not in GENERIC_ENDPOINT_NAMES
        and first_locality
        and first_locality.casefold() == last_locality.casefold()
    )


def compact_json(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = (json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
    if path.suffix == ".gz":
        with path.open("wb") as stream:
            with gzip.GzipFile(filename="", mode="wb", fileobj=stream, compresslevel=9, mtime=0) as compressed:
                compressed.write(payload)
    else:
        path.write_bytes(payload)


def clear_output(output: Path) -> None:
    def make_writable(function, path, _error):
        os.chmod(path, stat.S_IWRITE)
        function(path)
    if not output.exists():
        return
    for child in output.iterdir():
        if child.is_dir():
            shutil.rmtree(child, onexc=make_writable)
        else:
            child.chmod(stat.S_IWRITE)
            child.unlink()


def gtfs_rows(archive: zipfile.ZipFile, name: str):
    with archive.open(name) as binary:
        with io.TextIOWrapper(binary, encoding="utf-8-sig", newline="") as text:
            yield from csv.DictReader(text)


def parse_date(value: str) -> date | None:
    try:
        return datetime.strptime(value, "%Y%m%d").date()
    except (TypeError, ValueError):
        return None


def parse_minutes(value: str) -> int | None:
    try:
        hour, minute, second = (int(part) for part in value.split(":"))
        if hour < 0 or minute not in range(60) or second not in range(60):
            return None
        return hour * 60 + minute + (1 if second >= 30 else 0)
    except (AttributeError, TypeError, ValueError):
        return None


def cell_token(value: int) -> str:
    return f"m{abs(value)}" if value < 0 else str(value)


def cell_key(latitude: float, longitude: float, grid_size: float) -> str:
    return f"g{cell_token(math.floor(latitude / grid_size))}_{cell_token(math.floor(longitude / grid_size))}"


def _meridional_arc(latitude: float, latitude0: float, b: float, f0: float, n: float) -> float:
    delta = latitude - latitude0
    total = latitude + latitude0
    return b * f0 * (
        (1 + n + 5 / 4 * n ** 2 + 5 / 4 * n ** 3) * delta
        - (3 * n + 3 * n ** 2 + 21 / 8 * n ** 3) * math.sin(delta) * math.cos(total)
        + (15 / 8 * n ** 2 + 15 / 8 * n ** 3) * math.sin(2 * delta) * math.cos(2 * total)
        - 35 / 24 * n ** 3 * math.sin(3 * delta) * math.cos(3 * total)
    )


def _cartesian_to_geodetic(x: float, y: float, z: float, a: float, b: float) -> tuple[float, float]:
    eccentricity = 1 - b * b / (a * a)
    horizontal = math.hypot(x, y)
    latitude = math.atan2(z, horizontal * (1 - eccentricity))
    while True:
        previous = latitude
        nu = a / math.sqrt(1 - eccentricity * math.sin(latitude) ** 2)
        latitude = math.atan2(z + eccentricity * nu * math.sin(latitude), horizontal)
        if abs(latitude - previous) <= 1e-12:
            return latitude, math.atan2(y, x)


def british_national_grid_to_wgs84(easting: float, northing: float) -> tuple[float, float]:
    """Convert EPSG:27700 coordinates to WGS84 using the published Helmert transform."""
    airy_a, airy_b, f0 = 6377563.396, 6356256.909, 0.9996012717
    latitude0, longitude0 = math.radians(49), math.radians(-2)
    northing0, easting0 = -100000, 400000
    eccentricity = 1 - airy_b * airy_b / (airy_a * airy_a)
    n = (airy_a - airy_b) / (airy_a + airy_b)
    latitude = latitude0
    while True:
        arc = _meridional_arc(latitude, latitude0, airy_b, f0, n)
        difference = northing - northing0 - arc
        if abs(difference) < 0.00001:
            break
        latitude += difference / (airy_a * f0)

    sin_latitude = math.sin(latitude)
    tan_latitude = math.tan(latitude)
    sec_latitude = 1 / math.cos(latitude)
    nu = airy_a * f0 / math.sqrt(1 - eccentricity * sin_latitude ** 2)
    rho = airy_a * f0 * (1 - eccentricity) / (1 - eccentricity * sin_latitude ** 2) ** 1.5
    eta2 = nu / rho - 1
    delta_easting = easting - easting0
    vii = tan_latitude / (2 * rho * nu)
    viii = tan_latitude / (24 * rho * nu ** 3) * (5 + 3 * tan_latitude ** 2 + eta2 - 9 * tan_latitude ** 2 * eta2)
    ix = tan_latitude / (720 * rho * nu ** 5) * (61 + 90 * tan_latitude ** 2 + 45 * tan_latitude ** 4)
    x = sec_latitude / nu
    xi = sec_latitude / (6 * nu ** 3) * (nu / rho + 2 * tan_latitude ** 2)
    xii = sec_latitude / (120 * nu ** 5) * (5 + 28 * tan_latitude ** 2 + 24 * tan_latitude ** 4)
    xiia = sec_latitude / (5040 * nu ** 7) * (61 + 662 * tan_latitude ** 2 + 1320 * tan_latitude ** 4 + 720 * tan_latitude ** 6)
    osgb_latitude = latitude - vii * delta_easting ** 2 + viii * delta_easting ** 4 - ix * delta_easting ** 6
    osgb_longitude = longitude0 + x * delta_easting - xi * delta_easting ** 3 + xii * delta_easting ** 5 - xiia * delta_easting ** 7

    nu = airy_a / math.sqrt(1 - eccentricity * math.sin(osgb_latitude) ** 2)
    cartesian_x = nu * math.cos(osgb_latitude) * math.cos(osgb_longitude)
    cartesian_y = nu * math.cos(osgb_latitude) * math.sin(osgb_longitude)
    cartesian_z = (1 - eccentricity) * nu * math.sin(osgb_latitude)
    arcseconds = math.pi / (180 * 3600)
    tx, ty, tz = 446.448, -125.157, 542.06
    rx, ry, rz = 0.1502 * arcseconds, 0.247 * arcseconds, 0.8421 * arcseconds
    scale = 1 - 20.4894e-6
    wgs_x = tx + cartesian_x * scale - cartesian_y * rz + cartesian_z * ry
    wgs_y = ty + cartesian_x * rz + cartesian_y * scale - cartesian_z * rx
    wgs_z = tz - cartesian_x * ry + cartesian_y * rx + cartesian_z * scale
    wgs_latitude, wgs_longitude = _cartesian_to_geodetic(wgs_x, wgs_y, wgs_z, 6378137, 6356752.314245)
    return math.degrees(wgs_latitude), math.degrees(wgs_longitude)


def representative_dates(snapshot: date, snapshot_week: bool = False) -> dict[str, date]:
    monday = (snapshot - timedelta(days=snapshot.weekday()) if snapshot_week else
              snapshot + timedelta(days=(7 - snapshot.weekday()) % 7))
    return {day: monday + timedelta(days=index) for index, day in enumerate(DAYS)}


def load_naptan(path: Path) -> tuple[dict[str, dict], dict[str, dict[str, str]], int]:
    stops: dict[str, dict] = {}
    identifiers = {"atco": {}, "naptan": {}}
    excluded = 0
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            stop_id = clean(row.get("ATCOCode"))
            name = clean(row.get("CommonName"))
            stop_type = clean(row.get("StopType"))
            if clean(row.get("Status")).lower() not in ("", "active") or not stop_type.startswith("B") or not stop_id or not name:
                excluded += 1
                continue
            coordinate_method = "NaPTAN WGS84"
            try:
                latitude = float(row.get("Latitude", ""))
                longitude = float(row.get("Longitude", ""))
            except ValueError:
                try:
                    latitude, longitude = british_national_grid_to_wgs84(float(row.get("Easting", "")), float(row.get("Northing", "")))
                    coordinate_method = "NaPTAN British National Grid converted to WGS84"
                except ValueError:
                    excluded += 1
                    continue
            naptan_code = clean(row.get("NaptanCode"))
            stop = {
                "id": stop_id,
                "naptanCode": naptan_code or None,
                "name": name,
                "indicator": clean(row.get("Indicator")) or None,
                "direction": clean(row.get("Bearing")) or None,
                "latitude": round(latitude, 7),
                "longitude": round(longitude, 7),
                "stopType": stop_type,
                "busStopType": clean(row.get("BusStopType")) or None,
                "locality": clean(row.get("LocalityName")) or None,
                "parentLocality": clean(row.get("ParentLocalityName")) or None,
                "areaCode": stop_id[:3] if stop_id[:3].isdigit() else None,
                "modifiedAt": clean(row.get("ModificationDateTime")) or None,
                "coordinateMethod": coordinate_method,
                "routes": set(),
            }
            stops[stop_id] = stop
            identifiers["atco"][stop_id] = stop_id
            identifiers["atco"][stop_id.lower()] = stop_id
            if naptan_code:
                identifiers["naptan"][naptan_code.lower()] = stop_id
    return stops, identifiers, excluded


def load_naptan_v2(path: Path, nptg_path: Path):
    """Load authoritative XML into the v2 prepared-data contract.

    The v1 CSV loader above remains untouched for compatibility. v2 carries
    separate StopArea/NPTG sidecars and retains all active bus-domain physical
    points. Only explicit non-call infrastructure types are excluded from
    timetable-call schedules; ambiguous legacy BCP remains eligible.
    """
    from prepared_data_v2 import hydrate_stop_localities, parse_naptan_xml, parse_nptg_xml

    naptan = parse_naptan_xml(path)
    nptg = parse_nptg_xml(nptg_path)
    hydrate_stop_localities(naptan, nptg)
    stops = {}
    identifiers = {"atco": {}, "naptan": {}}
    excluded = 0
    for stop_id, source in naptan.stops.items():
        if source.get("status") not in ("", "active") or source.get("busDomainEligible") is not True or source.get("coordinateValid") is not True:
            excluded += 1
            continue
        stop = {**source, "routes": set()}
        stops[stop_id] = stop
        identifiers["atco"][stop_id] = stop_id
        identifiers["atco"][stop_id.lower()] = stop_id
        if source.get("naptanCode"):
            identifiers["naptan"][str(source["naptanCode"]).lower()] = stop_id
    return stops, identifiers, excluded, naptan, nptg


def resolve_exact_gtfs_stop(gtfs_id: str, details: dict, identifiers: dict[str, dict[str, str]]) -> tuple[str | None, str]:
    """Resolve only the two permitted deterministic GTFS/NaPTAN identities."""
    if gtfs_id:
        resolved = identifiers.get("atco", {}).get(gtfs_id) or identifiers.get("atco", {}).get(gtfs_id.lower())
        if resolved:
            return resolved, "gtfs-stop-id-equals-atco-code"
    stop_code = clean(details.get("stop_code"))
    if stop_code:
        resolved = identifiers.get("naptan", {}).get(stop_code.lower())
        if resolved:
            return resolved, "gtfs-stop-code-equals-naptan-code"
    return None, "unresolved"


def endpoint_evidence(calls: list[dict], position: int, groups: dict[str, dict], trip: dict, route: dict, region: str) -> dict:
    call = calls[position]
    stop = call.get("resolved_stop") or {}
    group_evidence = []
    for ref in stop.get("logicalGroupRefs", []):
        group = groups.get(clean(ref.get("id")))
        if group and group.get("status") == "active" and ref.get("status") == "active":
            group_evidence.append({
                "id": group.get("id"), "name": group.get("name"), "type": group.get("type"),
                "status": group.get("status"), "parentGroupId": group.get("parentGroupId"),
                "provenance": group.get("provenance")
            })
    locality = stop.get("nptgLocality") or {}
    parent = stop.get("parentLocalityEvidence") or {}
    evidence = {
        "rawGtfsStopId": call.get("gtfs_stop_id") or None,
        "rawGtfsStopCode": call.get("gtfs_stop_code") or None,
        "rawGtfsStopName": call.get("gtfs_stop_name") or None,
        "exactMatchMethod": call.get("match_method") or "unresolved",
        "resolvedStopPointId": stop.get("id") or None,
        "naptanCode": stop.get("naptanCode"),
        "naptanCommonName": stop.get("name") or None,
        "indicator": stop.get("indicator"),
        "stopType": stop.get("stopType"),
        "busStopType": stop.get("busStopType"),
        "status": stop.get("status"),
        "transportMode": stop.get("transportMode"),
        "busPreparedEligible": stop.get("busPreparedEligible"),
        "busDomainEligible": stop.get("busDomainEligible"),
        "timetableCallEligible": stop.get("timetableCallEligible"),
        "timetableCallExpectation": stop.get("timetableCallExpectation"),
        "nptgLocalityCode": stop.get("nptgLocalityCode"),
        "nptgLocalityName": locality.get("name") or stop.get("locality"),
        "parentLocalityId": stop.get("parentLocalityId") or parent.get("id"),
        "parentLocalityName": parent.get("name") or stop.get("parentLocality"),
        "logicalGroupRefs": stop.get("logicalGroupRefs", []),
        "stopAreas": group_evidence,
        "provenance": {
            "source": "BODS GTFS joined to NaPTAN/NPTG frozen snapshot",
            "region": region,
            "routeId": clean(trip.get("route_id")),
            "tripId": clean(trip.get("trip_id")),
            "routeShortName": clean(route.get("route_short_name")),
            "routeLongName": clean(route.get("route_long_name")),
            "routeDescription": clean(route.get("route_desc")),
            "tripHeadsign": clean(trip.get("trip_headsign")),
        }
    }
    evidence["provenance"]["sourceIdentities"] = [_provenance_identity(evidence["provenance"])]
    return evidence


def _sorted_unique(values: list[str]) -> list[str]:
    return sorted({clean(value) for value in values if clean(value)})


def _provenance_identity(provenance: dict) -> dict:
    return {key: clean(provenance.get(key)) or None for key in (
        "source", "region", "routeId", "routeShortName", "routeLongName", "routeDescription", "tripHeadsign"
    )}


def merge_endpoint_evidence(existing: dict | None, incoming: dict) -> dict:
    """Merge repeated source evidence without allowing file order to choose a value."""
    if not existing:
        return incoming
    merged = {**existing, **incoming}
    match_methods = _sorted_unique([
        existing.get("exactMatchMethod"), incoming.get("exactMatchMethod"),
        *(existing.get("exactMatchMethods") or []), *(incoming.get("exactMatchMethods") or [])
    ])
    if match_methods:
        merged["exactMatchMethod"] = match_methods[0]
        if len(match_methods) > 1:
            merged["exactMatchMethods"] = match_methods
        else:
            merged.pop("exactMatchMethods", None)
    for field in ("rawGtfsStopId", "rawGtfsStopCode", "rawGtfsStopName"):
        plural = f"{field}s"
        values = _sorted_unique([
            existing.get(field), incoming.get(field),
            *(existing.get(plural) or []), *(incoming.get(plural) or [])
        ])
        if values:
            merged[field] = values[0]
            if len(values) > 1:
                merged[plural] = values
            else:
                merged.pop(plural, None)

    first = existing.get("provenance") or {}
    second = incoming.get("provenance") or {}
    provenance = {**first, **second}
    for field, plural in (("tripHeadsign", "tripHeadsigns"), ("routeLongName", "routeLongNames"), ("routeDescription", "routeDescriptions")):
        values = _sorted_unique([first.get(field), second.get(field), *(first.get(plural) or []), *(second.get(plural) or [])])
        if values:
            provenance[field] = values[0]
            if len(values) > 1:
                provenance[plural] = values
            else:
                provenance.pop(plural, None)
    identities = []
    for item in [*(first.get("sourceIdentities") or []), _provenance_identity(first), *(second.get("sourceIdentities") or []), _provenance_identity(second)]:
        if any(item.values()) and item not in identities:
            identities.append(item)
    provenance["sourceIdentities"] = sorted(identities, key=lambda item: tuple(item.get(key) or "" for key in ("region", "routeId", "routeShortName", "routeLongName", "routeDescription", "tripHeadsign")))
    merged["provenance"] = provenance
    return merged


def endpoint_evidence_key(evidence: dict) -> str:
    return clean(evidence.get("resolvedStopPointId")) or f"raw:{clean(evidence.get('rawGtfsStopId')) or clean(evidence.get('rawGtfsStopCode'))}"


def add_endpoint_evidence(record: dict, side: str, evidence: dict) -> None:
    key = endpoint_evidence_key(evidence)
    if not key or key == "raw:":
        return
    entries = record.setdefault("endpointEvidence", {}).setdefault(side, {})
    entries[key] = merge_endpoint_evidence(entries.get(key), evidence)


def active_days(calendar: dict, exceptions: dict[str, dict[date, int]], dates: dict[str, date]) -> list[str]:
    result = []
    start = parse_date(calendar.get("start_date", "")) if calendar else None
    end = parse_date(calendar.get("end_date", "")) if calendar else None
    changes = exceptions or {}
    for day, current in dates.items():
        active = bool(calendar and calendar.get(day) == "1" and (not start or current >= start) and (not end or current <= end))
        if changes.get(current) == 1:
            active = True
        elif changes.get(current) == 2:
            active = False
        if active:
            result.append(day)
    return result


def principal_locations(calls: list[dict], maximum: int = 7) -> list[str]:
    if len(calls) <= 2:
        return []
    endpoints = {clean(calls[0].get("name")).lower(), clean(calls[-1].get("name")).lower()}
    selected: list[str] = []

    def add(value: str) -> None:
        value = clean(value)
        if value and value.lower() not in endpoints and value.lower() not in {item.lower() for item in selected}:
            selected.append(value)

    for call in calls[1:-1]:
        if any(term in clean(call.get("name")).lower() for term in MAJOR_NAME):
            add(call.get("name", ""))
    previous = clean(calls[0].get("locality")).lower()
    for call in calls[1:-1]:
        locality = clean(call.get("locality"))
        if locality and locality.lower() != previous:
            add(locality)
        if locality:
            previous = locality.lower()
    if len(selected) < 2:
        for proportion in (0.25, 0.5, 0.75):
            add(calls[round((len(calls) - 1) * proportion)].get("name", ""))
    return selected[:maximum]


def route_pattern_stop_identity(region: str, call: dict, position: int) -> str:
    """Return a deterministic public pattern identity without losing unmatched calls."""
    resolved = clean(call.get("stop_id"))
    if resolved:
        return resolved
    gtfs_id = clean(call.get("gtfs_stop_id"))
    return f"gtfs:{region}:{gtfs_id}" if gtfs_id else f"gtfs:{region}:unresolved:{position}"


def load_gtfs_metadata(archive: zipfile.ZipFile, dates: dict[str, date]):
    agencies = {clean(row.get("agency_id")): clean(row.get("agency_name")) for row in gtfs_rows(archive, "agency.txt")}
    routes = {clean(row.get("route_id")): row for row in gtfs_rows(archive, "routes.txt")}
    gtfs_stops = {clean(row.get("stop_id")): row for row in gtfs_rows(archive, "stops.txt")}
    calendars = {clean(row.get("service_id")): row for row in gtfs_rows(archive, "calendar.txt")}
    exceptions: dict[str, dict[date, int]] = defaultdict(dict)
    if "calendar_dates.txt" in archive.namelist():
        for row in gtfs_rows(archive, "calendar_dates.txt"):
            when = parse_date(row.get("date", ""))
            if when:
                exceptions[clean(row.get("service_id"))][when] = int(row.get("exception_type", 0) or 0)
    service_days = {service_id: active_days(calendar, exceptions.get(service_id, {}), dates) for service_id, calendar in calendars.items()}
    for service_id in exceptions:
        if service_id not in service_days:
            service_days[service_id] = active_days({}, exceptions[service_id], dates)
    trips = {}
    for row in gtfs_rows(archive, "trips.txt"):
        service_id = clean(row.get("service_id"))
        days = service_days.get(service_id, [])
        if days:
            trips[clean(row.get("trip_id"))] = {**row, "active_days": days}
    return agencies, routes, gtfs_stops, calendars, exceptions, trips


def process_trip(region: str, rows: list[dict], trip: dict, agencies: dict, routes: dict, gtfs_stops: dict, calendars: dict, exceptions: dict, naptan_stops: dict, aliases: dict, services: dict, logical_groups: dict | None = None, preserve_planner_evidence: bool = False) -> None:
    logical_groups = logical_groups or {}
    route = routes.get(clean(trip.get("route_id")), {})
    route_number = clean(route.get("route_short_name")) or clean(route.get("route_long_name"))
    if clean(route.get("route_type")) not in ("3", "700", "") or not route_number:
        return
    calls = []
    matched = []
    for row in sorted(rows, key=lambda value: int(value.get("stop_sequence", 0) or 0)):
        gtfs_id = clean(row.get("stop_id"))
        details = gtfs_stops.get(gtfs_id, {})
        alias, match_method = resolve_exact_gtfs_stop(gtfs_id, details, aliases)
        stop = naptan_stops.get(alias) if alias else None
        departure = parse_minutes(clean(row.get("departure_time")) or clean(row.get("arrival_time")))
        calls.append({
            "name": clean(details.get("stop_name")) or (stop or {}).get("name") or gtfs_id,
            "locality": (stop or {}).get("locality") or (stop or {}).get("parentLocality") or "",
            "stop_id": alias,
            "departure": departure,
            "pickup_type": clean(row.get("pickup_type")) or "0",
            "drop_off_type": clean(row.get("drop_off_type")) or "0",
            "stop_sequence": int(row.get("stop_sequence", 0) or 0),
            "gtfs_stop_id": gtfs_id,
            "gtfs_stop_code": clean(details.get("stop_code")),
            "gtfs_stop_name": clean(details.get("stop_name")),
            "resolved_stop": stop,
            "match_method": match_method,
        })
        if stop and departure is not None and stop.get("timetableCallEligible") is not False:
            matched.append((stop, departure, calls[-1]))
    if not matched or len(calls) < 2:
        return
    route_pattern_stop_ids = [route_pattern_stop_identity(region, call, position) for position, call in enumerate(calls)]
    sequence = ">".join(route_pattern_stop_ids)
    signature = hashlib.sha1(f"{trip.get('route_id')}|{trip.get('direction_id')}|{sequence}".encode("utf-8")).hexdigest()[:12]
    service_id = f"{region}:{clean(trip.get('route_id'))}:{clean(trip.get('direction_id')) or 'x'}:{signature}"
    agency = clean(agencies.get(clean(route.get("agency_id")))) or "Operator not supplied in the timetable"
    first_name = clean(calls[0].get("name"))
    last_name = clean(calls[-1].get("name"))
    circular = circular_identity(calls)
    record = services.get(service_id)
    if not record:
        record = {
            "id": service_id,
            "routeNumber": route_number,
            "operator": agency,
            "origin": first_name,
            "destination": last_name,
            "originStopPointId": clean(calls[0].get("stop_id")) or None,
            "destinationStopPointId": clean(calls[-1].get("stop_id")) or None,
            "direction": clean(trip.get("trip_headsign")) or (f"towards {last_name}" if last_name else ""),
            "circular": circular,
            "principalLocations": principal_locations(calls),
            **({"routePatternStops": [
                {"id": stop_id, "name": clean(call.get("name")), "locality": clean(call.get("locality"))}
                for stop_id, call in zip(route_pattern_stop_ids, calls)
            ]} if preserve_planner_evidence else {}),
            # Keep the complete ordered BODS call sequence available to the
            # circular-service assessor without changing the historical
            # GROUP-facing routePatternStopIds contract.  Before CIRC, BODS
            # records exposed only endpoint evidence through source metadata.
            "circularPatternStopIds": route_pattern_stop_ids,
            "validFrom": None,
            "validTo": None,
            "qualifications": set(),
            "stopSchedules": {},
            "source": {"region": region, "routeId": clean(trip.get("route_id"))},
            "endpointEvidence": {"origin": {}, "destination": {}},
        }
        services[service_id] = record
    add_endpoint_evidence(record, "origin", endpoint_evidence(calls, 0, logical_groups, trip, route, region))
    add_endpoint_evidence(record, "destination", endpoint_evidence(calls, -1, logical_groups, trip, route, region))
    record["source"].update({
        "routeShortName": route_number,
        "routeLongName": clean(route.get("route_long_name")) or None,
        "routeDescription": clean(route.get("route_desc")) or None,
        "tripHeadsign": clean(trip.get("trip_headsign")) or None,
        "orderedPatternEndpoints": [route_pattern_stop_ids[0], route_pattern_stop_ids[-1]],
        "provenance": "BODS GTFS frozen-source preparation"
    })
    calendar = calendars.get(clean(trip.get("service_id")), {})
    start = parse_date(calendar.get("start_date", ""))
    end = parse_date(calendar.get("end_date", ""))
    if start and (not record["validFrom"] or start.isoformat() < record["validFrom"]):
        record["validFrom"] = start.isoformat()
    if end and (not record["validTo"] or end.isoformat() > record["validTo"]):
        record["validTo"] = end.isoformat()
    trip_service_id = clean(trip.get("service_id"))
    calendar_exceptions = exceptions.get(trip_service_id, {})
    exception_count = len(calendar_exceptions)
    if exception_count:
        record["qualifications"].add("The source calendar includes date-specific exceptions; check the assessment date before formal use.")
    # Retain the actual GTFS calendar contract instead of reducing it to the
    # representative dates used to build schedules. In particular,
    # calendar_dates can contain important school-holiday and one-off changes
    # that are not recoverable from the weekday flags alone. A school-named
    # headsign still does not establish a school-only service.
    if preserve_planner_evidence:
        if not any(item.get("serviceId") == trip_service_id for item in record.setdefault("calendarEvidence", [])):
            days_of_week = [day for day in DAYS if calendar.get(day) == "1"]
            date_exception_details = [
                {"date": when.isoformat(), "exceptionType": exception_type}
                for when, exception_type in sorted(calendar_exceptions.items())
            ]
            record["calendarEvidence"].append({
                "serviceId": trip_service_id or None,
                "daysOfWeek": days_of_week,
                "calendarResolved": bool(days_of_week),
                "calendarProfileId": "ordinary" if days_of_week else "unresolved",
                "resolutionStatus": "resolved" if days_of_week else ("partial" if date_exception_details else "unresolved"),
                "validFrom": start.isoformat() if start else None,
                "validTo": end.isoformat() if end else None,
                "dateExceptions": [item["date"] for item in date_exception_details],
                "dateExceptionDetails": date_exception_details,
                "sourceCalendarLabel": "GTFS calendar.txt and calendar_dates.txt",
                "provenance": {"provider": "BODS", "format": "GTFS", "serviceId": trip_service_id or None},
            })
    service_description = " ".join(clean(value) for value in (
        trip.get("service_id"), trip.get("trip_headsign"), trip.get("trip_short_name"),
        route.get("route_long_name"), route.get("route_desc")
    )).lower()
    school_pattern = (r"\b(?:school[- ]?days?|schoolday|college[- ]?days?|term[- ]time|pupil)\b" if preserve_planner_evidence
                      else r"\b(?:school|schools|schoolday|school day|college day|term time|pupil)\b")
    if re.search(school_pattern, service_description):
        record["qualifications"].add("School-day or term-time service identified in the source timetable; check the assessment date before formal use.")
    for stop, departure, call in matched:
        stop["routes"].add(route_number)
        if preserve_planner_evidence and call["pickup_type"] in {"1", "2", "3"}:
            record.setdefault("nonBoardingCalls", []).append({
                "stopPointId": stop["id"],
                "minute": departure,
                "journeyIdentity": clean(trip.get("trip_id")) or None,
                "stopSequence": call["stop_sequence"],
                "pickupType": call["pickup_type"],
                "dropOffType": call["drop_off_type"],
                "occurrenceRole": "arrival" if call["pickup_type"] == "1" else "conditional-pickup",
            })
            continue
        schedule = record["stopSchedules"].setdefault(stop["id"], {day: [] for day in DAYS})
        for day in trip["active_days"]:
            schedule[day].append(departure)


def process_region(path: Path, dates: dict[str, date], naptan_stops: dict, aliases: dict, shard_key_length: int, logical_groups: dict | None = None, preserve_planner_evidence: bool = False) -> tuple[str, dict[str, list[dict]], dict]:
    region = path.stem.replace("-", "_")
    services: dict[str, dict] = {}
    with zipfile.ZipFile(path) as archive:
        required = {"agency.txt", "stops.txt", "routes.txt", "calendar.txt", "trips.txt", "stop_times.txt"}
        missing = sorted(required - set(archive.namelist()))
        if missing:
            raise ValueError(f"{path.name} is missing required GTFS files: {', '.join(missing)}")
        agencies, routes, gtfs_stops, calendars, exceptions, trips = load_gtfs_metadata(archive, dates)
        current_id = None
        current_rows: list[dict] = []
        completed = set()
        for row in gtfs_rows(archive, "stop_times.txt"):
            trip_id = clean(row.get("trip_id"))
            if current_id is None:
                current_id = trip_id
            if trip_id != current_id:
                if current_id in completed:
                    raise ValueError(f"{path.name} stop_times.txt is not grouped by trip_id")
                completed.add(current_id)
                trip = trips.get(current_id)
                if trip:
                    process_trip(region, current_rows, trip, agencies, routes, gtfs_stops, calendars, exceptions, naptan_stops, aliases, services, logical_groups, preserve_planner_evidence)
                current_id, current_rows = trip_id, []
            current_rows.append(row)
        if current_id:
            trip = trips.get(current_id)
            if trip:
                process_trip(region, current_rows, trip, agencies, routes, gtfs_stops, calendars, exceptions, naptan_stops, aliases, services, logical_groups, preserve_planner_evidence)
        feed_info = next(gtfs_rows(archive, "feed_info.txt"), {}) if "feed_info.txt" in archive.namelist() else {}

    route_groups: dict[tuple, list[dict]] = defaultdict(list)
    for record in services.values():
        route_groups[(record["routeNumber"], record["operator"], record["origin"], record["destination"], record["direction"])].append(record)
    for records in route_groups.values():
        if len(records) > 1:
            for record in records:
                record["qualifications"].add(f"{len(records)} scheduled variants are retained for this direction.")
    by_area: dict[str, list[dict]] = defaultdict(list)
    for record in services.values():
        for schedule in record["stopSchedules"].values():
            for day in DAYS:
                schedule[day] = sorted(set(schedule[day]))
        if not has_scheduled_evidence(record["stopSchedules"]):
            continue
        active_days_set = {day for schedule in record["stopSchedules"].values() for day in DAYS if schedule[day]}
        if active_days_set and not active_days_set.intersection({"saturday", "sunday"}):
            record["qualifications"].add("Weekday-only service in the prepared representative week.")
        maximum_departures = max((len(values) for schedule in record["stopSchedules"].values() for values in schedule.values()), default=0)
        if maximum_departures and maximum_departures <= 3:
            record["qualifications"].add("Limited service: no more than three scheduled journeys on any represented day.")
        record["qualifications"] = sorted(record["qualifications"])
        shard_keys = {stop_id[:shard_key_length] for stop_id in record["stopSchedules"] if len(stop_id) >= shard_key_length}
        for shard_key in shard_keys:
            clone = {**record, "stopSchedules": {stop_id: schedule for stop_id, schedule in record["stopSchedules"].items() if stop_id.startswith(shard_key)}}
            by_area[shard_key].append(clone)
    metadata = {
        "archive": path.name,
        "sha256": sha256(path),
        "feedPublisher": clean(feed_info.get("feed_publisher_name")) or None,
        "feedStartDate": clean(feed_info.get("feed_start_date")) or None,
        "feedEndDate": clean(feed_info.get("feed_end_date")) or None,
        "serviceCount": len(services),
    }
    return region, by_area, metadata


def build(args: argparse.Namespace) -> dict:
    naptan_path = Path(args.naptan).resolve()
    gtfs_dir = Path(args.gtfs_dir).resolve()
    output = Path(args.output).resolve()
    snapshot = date.fromisoformat(args.snapshot_date)
    dates = representative_dates(snapshot, getattr(args, 'snapshot_week', False))
    gtfs_paths = sorted(path for path in gtfs_dir.glob("*.zip") if path.is_file())
    if not gtfs_paths:
        raise ValueError("No GTFS zip files were found.")
    clear_output(output)
    output.mkdir(parents=True, exist_ok=True)
    stops, aliases, excluded = load_naptan(naptan_path)
    service_shards: dict[str, list[str]] = defaultdict(list)
    region_metadata = []
    for gtfs_path in gtfs_paths:
        region, by_area, metadata = process_region(gtfs_path, dates, stops, aliases, args.service_shard_key_length, preserve_planner_evidence=getattr(args, "snapshot_week", False))
        region_metadata.append({"region": region, **metadata})
        for area, records in sorted(by_area.items()):
            relative = f"services/{area}-{region}.json.gz"
            compact_json(output / relative, {"schema": SCHEMA, "region": region, "stopPrefix": area, "services": sorted(records, key=lambda record: record["id"])})
            service_shards[area].append(relative)

    stop_groups: dict[str, list[dict]] = defaultdict(list)
    stop_fields = ["id", "naptanCode", "name", "indicator", "direction", "latitude", "longitude", "stopType", "busStopType", "locality", "parentLocality", "areaCode", "modifiedAt", "coordinateMethod", "routes"]
    for stop in stops.values():
        key = cell_key(stop["latitude"], stop["longitude"], args.grid_size)
        normalised = {**stop, "routes": sorted(stop["routes"], key=lambda value: (len(value), value))}
        stop_groups[key].append([normalised.get(field) for field in stop_fields])
    stop_shards = {}
    for key, records in sorted(stop_groups.items()):
        relative = f"stops/{key}.json.gz"
        compact_json(output / relative, {"schema": SCHEMA, "cell": key, "stops": sorted(records, key=lambda stop: stop[0])})
        stop_shards[key] = relative

    combined_bods_hash = hashlib.sha256("".join(item["sha256"] for item in region_metadata).encode("ascii")).hexdigest()
    generated_at = args.generated_at or datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    try:
        parsed_generated_at = datetime.fromisoformat(generated_at.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError("generated_at must be an ISO-8601 UTC timestamp") from error
    if parsed_generated_at.tzinfo is None:
        raise ValueError("generated_at must include a UTC offset")
    generated_at = parsed_generated_at.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    manifest = {
        "schema": SCHEMA,
        "version": "1.0.0",
        "generatedAt": generated_at,
        "snapshotDate": snapshot.isoformat(),
        "refreshAfterDays": 8,
        "gridSize": args.grid_size,
        "stopFields": stop_fields,
        "serviceShardKeyLength": args.service_shard_key_length,
        "representativeDates": {day: value.isoformat() for day, value in dates.items()},
        "sources": {
            "naptan": {"url": NAPTAN_URL, "downloadedAt": generated_at, "sha256": sha256(naptan_path), "stopCount": len(stops), "excludedRecordCount": excluded},
            "bods": {"url": BODS_URL, "downloadedAt": generated_at, "sha256": combined_bods_hash, "regions": region_metadata},
        },
        "stopShards": stop_shards,
        "serviceShards": dict(sorted(service_shards.items())),
    }
    if getattr(args, "snapshot_week", False):
        manifest["representativeWeekBasis"] = "source-snapshot-week"
    compact_json(output / "manifest.json", manifest)
    return {"output": str(output), "stops": len(stops), "stopShards": len(stop_shards), "serviceAreas": len(service_shards), "regions": region_metadata}


def build_v2(args: argparse.Namespace) -> dict:
    """Build the v2 physical-stop index and bounded logical sidecars."""
    from prepared_data_v2 import GROUP_SCHEMA, LOCALITY_SCHEMA, V2_SCHEMA, V2_VERSION, normalise_for_json

    naptan_path = Path(args.naptan_xml).resolve()
    nptg_path = Path(args.nptg_xml).resolve()
    gtfs_dir = Path(args.gtfs_dir).resolve()
    output = Path(args.output).resolve()
    snapshot = date.fromisoformat(args.snapshot_date)
    dates = representative_dates(snapshot, getattr(args, 'snapshot_week', False))
    gtfs_paths = sorted(path for path in gtfs_dir.glob("*.zip") if path.is_file())
    if not gtfs_paths:
        raise ValueError("No GTFS zip files were found.")
    clear_output(output)
    output.mkdir(parents=True, exist_ok=True)
    stops, aliases, excluded, naptan, nptg = load_naptan_v2(naptan_path, nptg_path)
    service_shards: dict[str, list[str]] = defaultdict(list)
    region_metadata = []
    for gtfs_path in gtfs_paths:
        region, by_area, metadata = process_region(gtfs_path, dates, stops, aliases, args.service_shard_key_length, naptan.groups, preserve_planner_evidence=getattr(args, "snapshot_week", False))
        region_metadata.append({"region": region, **metadata})
        for area, records in sorted(by_area.items()):
            relative = f"services/{area}-{region}.json.gz"
            compact_json(output / relative, {"schema": V2_SCHEMA, "region": region, "stopPrefix": area, "services": sorted(records, key=lambda record: record["id"])})
            service_shards[area].append(relative)

    stop_groups: dict[str, list[dict]] = defaultdict(list)
    stop_fields = ["id", "naptanCode", "name", "indicator", "direction", "latitude", "longitude", "stopType", "busStopType", "locality", "parentLocality", "parentLocalityId", "nptgLocalityCode", "nptgLocality", "parentLocalityEvidence", "areaCode", "modifiedAt", "coordinateMethod", "routes", "logicalGroupRefs", "status", "provenance", "localityResolution", "transportMode", "administrativeAreaCode", "busDomainEligible", "timetableCallEligible", "timetableCallExpectation"]
    for stop in stops.values():
        key = cell_key(stop["latitude"], stop["longitude"], args.grid_size)
        normalised = normalise_for_json({**stop, "routes": sorted(stop["routes"], key=lambda value: (len(value), value))})
        stop_groups[key].append([normalised.get(field) for field in stop_fields])
    stop_shards = {}
    for key, records in sorted(stop_groups.items()):
        relative = f"stops/{key}.json.gz"
        compact_json(output / relative, {"schema": V2_SCHEMA, "cell": key, "stops": sorted(records, key=lambda stop: stop[0])})
        stop_shards[key] = relative

    group_records: dict[str, list[dict]] = defaultdict(list)
    for group_id, group in sorted(naptan.groups.items()):
        key = group["sourceId"][:3] or "misc"
        group_records[key].append(normalise_for_json(group))
    group_shards = {}
    for key, records in sorted(group_records.items()):
        relative = f"groups/{key}.json.gz"
        compact_json(output / relative, {"schema": GROUP_SCHEMA, "shardKey": key, "groups": sorted(records, key=lambda item: item["id"])})
        group_shards[key] = relative

    locality_records: dict[str, list[dict]] = defaultdict(list)
    for locality_code, locality in sorted(nptg.localities.items()):
        key = locality_code[:3] or "misc"
        locality_records[key].append(normalise_for_json(locality))
    locality_shards = {}
    for key, records in sorted(locality_records.items()):
        relative = f"localities/{key}.json.gz"
        compact_json(output / relative, {"schema": LOCALITY_SCHEMA, "shardKey": key, "localities": sorted(records, key=lambda item: item["id"])})
        locality_shards[key] = relative
    locality_shard_hashes = ({key: sha256(output / relative) for key, relative in sorted(locality_shards.items())}
                             if getattr(args, "snapshot_week", False) else None)

    reference_groups: dict[str, list[dict]] = defaultdict(list)
    for stop_id, source in sorted(naptan.stops.items()):
        key = stop_id[:3] or "misc"
        reference_groups[key].append(normalise_for_json({field: source.get(field) for field in ("id", "name", "naptanCode", "indicator", "stopType", "busStopType", "transportMode", "knownTransportMode", "busPreparedEligible", "busDomainEligible", "timetableCallEligible", "timetableCallExpectation", "sourceValidity", "coordinateValid", "latitude", "longitude", "coordinateMethod", "status", "logicalGroupRefs", "nptgLocalityCode", "administrativeAreaCode", "modifiedAt", "provenance")}))
    reference_shards = {}
    for key, records in sorted(reference_groups.items()):
        relative = f"reference/stop-points/{key}.json.gz"
        compact_json(output / relative, {"schema": "atlas-national-reference-stop-points-v1", "shardKey": key, "stopPoints": sorted(records, key=lambda item: item["id"])})
        reference_shards[key] = relative

    combined_bods_hash = hashlib.sha256("".join(item["sha256"] for item in region_metadata).encode("ascii")).hexdigest()
    generated_at = args.generated_at or datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    try:
        parsed_generated_at = datetime.fromisoformat(generated_at.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError("generated_at must be an ISO-8601 UTC timestamp") from error
    if parsed_generated_at.tzinfo is None:
        raise ValueError("generated_at must include a UTC offset")
    generated_at = parsed_generated_at.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    manifest = {
        "schema": V2_SCHEMA, "version": V2_VERSION, "generatedAt": generated_at, "snapshotDate": snapshot.isoformat(), "refreshAfterDays": 8,
        "gridSize": args.grid_size, "stopFields": stop_fields, "serviceShardKeyLength": args.service_shard_key_length,
        "groupShardKeyLength": 3, "localityShardKeyLength": 3,
        "representativeDates": {day: value.isoformat() for day, value in dates.items()},
        "schemas": {"logicalGroups": GROUP_SCHEMA, "localities": LOCALITY_SCHEMA, "referenceStopPoints": "atlas-national-reference-stop-points-v1"},
        "referenceStopFields": ["id", "name", "naptanCode", "indicator", "stopType", "busStopType", "transportMode", "knownTransportMode", "busPreparedEligible", "busDomainEligible", "timetableCallEligible", "timetableCallExpectation", "sourceValidity", "coordinateValid", "latitude", "longitude", "coordinateMethod", "status", "logicalGroupRefs", "nptgLocalityCode", "administrativeAreaCode", "modifiedAt", "provenance"],
        "sources": {
            "naptan": {"url": "https://naptan.api.dft.gov.uk/v1/access-nodes?dataFormat=xml", **naptan.metadata, "stopCount": len(stops), "excludedRecordCount": excluded},
            "nptg": {"url": "https://naptan.api.dft.gov.uk/v1/nptg", **nptg.metadata,
                     **({"sourceHash": nptg.metadata["sha256"]} if getattr(args, "snapshot_week", False) else {}), "localityCount": len(nptg.localities), "districtCount": len(nptg.districts)},
            "bods": {"url": BODS_URL, "sha256": combined_bods_hash, "regions": region_metadata},
        },
        "qa": {"naptan": naptan.qa, "nptg": nptg.qa},
        "stopShards": stop_shards, "serviceShards": dict(sorted(service_shards.items())), "groupShards": group_shards, "localityShards": locality_shards, **({"localityShardHashes": locality_shard_hashes} if locality_shard_hashes is not None else {}), "referenceStopPointShards": reference_shards,
        "counts": {"activeStopPointCount": len(stops), "logicalGroupCount": len(naptan.groups), "localityCount": len(nptg.localities), "districtCount": len(nptg.districts), "referenceStopPointCount": len(naptan.stops), "stopShardCount": len(stop_shards), "serviceShardCount": sum(len(paths) for paths in service_shards.values()), "logicalGroupShardCount": len(group_shards), "localityShardCount": len(locality_shards), "referenceStopPointShardCount": len(reference_shards)},
    }
    if getattr(args, "snapshot_week", False):
        manifest["representativeWeekBasis"] = "source-snapshot-week"
    compact_json(output / "manifest.json", manifest)
    return {"output": str(output), "schema": V2_SCHEMA, "stops": len(stops), "groups": len(naptan.groups), "localities": len(nptg.localities), "stopShards": len(stop_shards), "groupShards": len(group_shards), "localityShards": len(locality_shards), "serviceAreas": len(service_shards), "regions": region_metadata}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--naptan", help="Legacy authoritative NaPTAN CSV input for prepared-data v1")
    parser.add_argument("--gtfs-dir", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--snapshot-date", required=True)
    parser.add_argument("--snapshot-week", action="store_true", help="Use the source snapshot week for retained-source qualification")
    parser.add_argument("--generated-at", help="Validated candidate-generation timestamp shared by all prepared manifests")
    parser.add_argument("--grid-size", type=float, default=0.25)
    parser.add_argument("--service-shard-key-length", type=int, default=5)
    parser.add_argument("--schema", choices=(SCHEMA, V2_SCHEMA), default=SCHEMA)
    parser.add_argument("--naptan-xml", help="Authoritative NaPTAN XML input for prepared-data v2")
    parser.add_argument("--nptg-xml", help="Authoritative NPTG XML input for prepared-data v2")
    args = parser.parse_args()
    if args.schema == V2_SCHEMA:
        if args.naptan:
            parser.error("--naptan is valid only with the default v1 schema")
        if not args.naptan_xml or not args.nptg_xml:
            parser.error("prepared-data v2 requires --naptan-xml and --nptg-xml")
        print(json.dumps(build_v2(args), indent=2))
    else:
        if not args.naptan:
            parser.error("prepared-data v1 requires --naptan")
        if args.naptan_xml or args.nptg_xml:
            parser.error("--naptan-xml and --nptg-xml are valid only with --schema atlas-prepared-bus-data-v2")
        print(json.dumps(build(args), indent=2))


if __name__ == "__main__":
    main()

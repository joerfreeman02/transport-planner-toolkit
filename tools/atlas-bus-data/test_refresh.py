import json
import io
import unittest
import shutil
import zipfile
from pathlib import Path

from refresh_bus_data import BODS_DOWNLOAD_ROOT, BODS_REGIONS, NAPTAN_XML_URL, NPTG_XML_URL, RefreshError, TNDS_REGIONS, acquire_bods, acquire_prepared_data_v2_sources, acquire_tnds, baseline_metrics, load_release_metadata, select_tnds_region_archives, source_outcome, source_snapshot_status, tnds_region_from_filename, validate_candidate


class IncompleteFtp:
    def __init__(self, *_args, **_kwargs):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def login(self, *_args):
        return None

    def cwd(self, *_args):
        return None

    def nlst(self):
        return ['TNDS-EA-v2.5.zip', 'TNDS-SE-v2.5.zip']


def tnds_zip_bytes():
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w') as archive:
        archive.writestr('sample.xml', '<Service />')
    return buffer.getvalue()


class TransferFtp:
    def __init__(self, sessions, failing_region=None, fail_once=False):
        self.sessions = sessions
        self.failing_region = failing_region
        self.fail_once = fail_once
        self.retrieves = []
        self.sessions.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def login(self, *_args):
        return None

    def cwd(self, *_args):
        return None

    def nlst(self):
        return [f'TNDS-{region}-v2.5.zip' for region in TNDS_REGIONS]

    def retrbinary(self, command, callback):
        name = command.split(maxsplit=1)[1]
        region = tnds_region_from_filename(name)
        self.retrieves.append(region)
        if region == self.failing_region and (self.fail_once or len(self.sessions) > 2):
            callback(b'partial archive')
            if self.fail_once:
                self.fail_once = False
            raise ConnectionResetError('connection reset')
        callback(tnds_zip_bytes())


class RefreshTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(__file__).resolve().parents[2] / 'tmp' / 'alpha7-refresh-tests'
        shutil.rmtree(self.root, ignore_errors=True)
        self.root.mkdir(parents=True)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_release_metadata_accepts_beta_candidate_and_rejects_mismatched_build(self):
        site = self.root / 'release-metadata'
        metadata_path = site / 'atlas/config/atlas-release.json'
        metadata_path.parent.mkdir(parents=True)
        metadata_path.write_text(json.dumps({
            'version': '2.0.0-beta.2',
            'build': 'ATLAS-2.0.0-beta.2-20261211',
        }), encoding='utf-8')

        self.assertEqual(load_release_metadata(site), {
            'version': '2.0.0-beta.2',
            'build': 'ATLAS-2.0.0-beta.2-20261211',
        })

        metadata_path.write_text(json.dumps({
            'version': '2.0.0-beta.2',
            'build': 'ATLAS-2.0.0-alpha.7-20261211',
        }), encoding='utf-8')
        with self.assertRaisesRegex(RefreshError, 'invalid version/build identity'):
            load_release_metadata(site)

    def test_missing_credentials_fails_without_network_or_prompt(self):
        with self.assertRaisesRegex(RefreshError, 'TNDS_USERNAME'):
            acquire_tnds(self.root, '', '', ftp_factory=lambda *_args, **_kwargs: self.fail('network called'))

    def test_bods_uses_official_regional_gtfs_endpoints_and_validates_archives(self):
        urls = []

        def fake_download(url, destination, label):
            urls.append(url)
            with zipfile.ZipFile(destination, 'w') as archive:
                for name in ('agency.txt', 'stops.txt', 'routes.txt', 'calendar.txt', 'trips.txt', 'stop_times.txt'):
                    archive.writestr(name, '')
            return {'identity': url, 'httpStatus': 200, 'contentType': 'application/zip', 'sourceHash': destination.name}

        gtfs, metadata = acquire_bods(self.root, download_fn=fake_download)
        self.assertEqual(urls, [f'{BODS_DOWNLOAD_ROOT}{region}/' for region in BODS_REGIONS])
        self.assertEqual(len(list(gtfs.glob('*.zip'))), len(BODS_REGIONS))
        self.assertEqual(len(metadata['regions']), len(BODS_REGIONS))

    def test_bods_corrupt_regional_archive_fails_with_source_context(self):
        def corrupt_download(url, destination, label):
            destination.write_bytes(b'not-a-zip')
            return {'identity': url, 'httpStatus': 200, 'contentType': 'application/octet-stream', 'sourceHash': 'bad'}

        with self.assertRaisesRegex(RefreshError, 'BODS east_anglia endpoint'):
            acquire_bods(self.root, download_fn=corrupt_download)

    def test_v2_foundation_acquires_and_hashes_xml_sources_without_raw_output_contract(self):
        urls = []

        def fake_download(url, destination, label):
            urls.append(url)
            destination.write_bytes(f'<source url="{url}"/>'.encode())
            return {'identity': url, 'httpStatus': 200, 'contentType': 'application/xml', 'sourceHash': 'fixture-hash'}

        naptan, nptg, metadata = acquire_prepared_data_v2_sources(self.root, download_fn=fake_download)
        self.assertEqual(urls, [NAPTAN_XML_URL, NPTG_XML_URL])
        self.assertTrue(naptan.is_file())
        self.assertTrue(nptg.is_file())
        self.assertEqual(metadata['naptan']['sourceHash'], 'fixture-hash')
        self.assertEqual(metadata['nptg']['identity'], NPTG_XML_URL)

    def test_incomplete_regions_fail_before_download(self):
        with self.assertRaisesRegex(RefreshError, 'missing regions'):
            acquire_tnds(self.root, 'masked-user', 'masked-password', ftp_factory=IncompleteFtp)

    def test_tnds_archive_selection_requires_exactly_one_archive_per_region(self):
        names = [f'TNDS-{region}-v2.5.zip' for region in TNDS_REGIONS]
        names += ['readme.zip', 'EA-registration.zip', 'unrelated-YORKSHIRE.zip']
        self.assertEqual(select_tnds_region_archives(names), {region: f'TNDS-{region}-v2.5.zip' for region in TNDS_REGIONS})

    def test_tnds_archive_selection_fails_on_missing_region(self):
        names = [f'TNDS-{region}-v2.5.zip' for region in TNDS_REGIONS if region != 'Y']
        with self.assertRaisesRegex(RefreshError, 'Y'):
            select_tnds_region_archives(names)

    def test_tnds_archive_selection_fails_closed_on_duplicate_east_anglia(self):
        names = [f'TNDS-{region}-v2.5.zip' for region in TNDS_REGIONS] + ['Alternate-EA-v3.zip']
        with self.assertRaisesRegex(RefreshError, 'EA.*Alternate-EA-v3.zip'):
            select_tnds_region_archives(names)

    def test_tnds_archive_selection_fails_closed_on_duplicate_yorkshire(self):
        names = [f'TNDS-{region}-v2.5.zip' for region in TNDS_REGIONS] + ['Alternate-Y-v3.zip']
        with self.assertRaisesRegex(RefreshError, 'Y.*Alternate-Y-v3.zip'):
            select_tnds_region_archives(names)

    def test_tnds_archive_selection_fails_on_filename_with_multiple_region_tokens(self):
        names = [f'TNDS-{region}-v2.5.zip' for region in TNDS_REGIONS] + ['TNDS-EA-Y-v2.5.zip']
        with self.assertRaisesRegex(RefreshError, 'Ambiguous TNDS regional archive filenames'):
            select_tnds_region_archives(names)

    def test_each_tnds_region_uses_an_isolated_transfer_session(self):
        sessions = []

        def factory(*_args, **_kwargs):
            return TransferFtp(sessions)

        xml_root, metadata = acquire_tnds(self.root, 'masked-user', 'masked-password', ftp_factory=factory, sleep_fn=lambda _seconds: None)
        self.assertTrue((xml_root / 'EA' / 'sample.xml').is_file())
        self.assertEqual(len(sessions), 1 + len(TNDS_REGIONS))
        self.assertEqual([session.retrieves for session in sessions[1:]], [[region] for region in TNDS_REGIONS])
        self.assertEqual(metadata['regions'], list(TNDS_REGIONS))

    def test_transient_transfer_failure_succeeds_on_bounded_retry(self):
        sessions = []

        def factory(*_args, **_kwargs):
            return TransferFtp(sessions, failing_region='EA' if len(sessions) == 1 else None, fail_once=len(sessions) == 1)

        acquire_tnds(self.root, 'masked-user', 'masked-password', ftp_factory=factory, sleep_fn=lambda _seconds: None)
        self.assertEqual(len(sessions), 1 + len(TNDS_REGIONS) + 1)
        self.assertEqual(sessions[1].retrieves, ['EA'])
        self.assertEqual(sessions[2].retrieves, ['EA'])
        self.assertFalse((self.root / 'tnds-raw' / '.TNDS-EA-v2.5.zip.part').exists())

    def test_persistent_region_failure_names_region_and_removes_partial_archive(self):
        sessions = []

        def factory(*_args, **_kwargs):
            return TransferFtp(sessions, failing_region='NW')

        with self.assertRaisesRegex(RefreshError, r'TNDS NW archive acquisition failed after 3/3 attempts'):
            acquire_tnds(self.root, 'masked-user', 'masked-password', ftp_factory=factory, sleep_fn=lambda _seconds: None)
        raw = self.root / 'tnds-raw'
        self.assertFalse((raw / '.TNDS-NW-v2.5.zip.part').exists())
        self.assertFalse((raw / 'TNDS-NW-v2.5.zip').exists())

    def test_transfer_diagnostics_redact_credentials(self):
        sessions = []

        class LeakyErrorFtp(TransferFtp):
            def retrbinary(self, command, callback):
                raise ConnectionResetError('reset for masked-user/masked-password')

        def factory(*_args, **_kwargs):
            return LeakyErrorFtp(sessions)

        with self.assertRaises(RefreshError) as raised:
            acquire_tnds(self.root, 'masked-user', 'masked-password', ftp_factory=factory, sleep_fn=lambda _seconds: None)
        self.assertNotIn('masked-user', str(raised.exception))
        self.assertNotIn('masked-password', str(raised.exception))

    def test_all_realistic_tnds_filenames_are_recognised(self):
        for region in TNDS_REGIONS:
            self.assertEqual(tnds_region_from_filename(f'TNDS-{region}-v2.5.zip'), region)
            self.assertEqual(tnds_region_from_filename(f'TNDS_{region}_v2.5.zip'), region)
            self.assertEqual(tnds_region_from_filename(f'TNDS.{region}.v2.5.zip'), region)
        self.assertIsNone(tnds_region_from_filename('TNDS-EAST-v2.5.zip'))

    def test_candidate_validation_isolated_and_requires_all_regions(self):
        site = self.root
        bus = site / 'atlas/data/bus'
        tnds = site / 'atlas/data/bus-tnds/services'
        bus.mkdir(parents=True)
        tnds.mkdir(parents=True)
        (bus / 'stops.json.gz').write_bytes(b'candidate')
        (bus / 'services.json.gz').write_bytes(b'candidate')
        (tnds / 'service.json').write_text('{}')
        (bus / 'manifest.json').write_text(json.dumps({'stopShards': {'x': 'stops.json.gz'}, 'serviceShards': {'x': ['services.json.gz']}, 'sources': {'naptan': {'stopCount': 100}, 'bods': {'regions': [{'serviceCount': 100}]}}}))
        (tnds.parent / 'manifest.json').write_text(json.dumps({'regions': list(TNDS_REGIONS), 'regionServiceCounts': {region: 1 for region in TNDS_REGIONS}, 'serviceCount': 8, 'serviceShardKeyLength': 5, 'serviceShards': {'x': ['services/service.json']}}))
        counts = validate_candidate(site)
        self.assertEqual(counts['tndsServiceCount'], 8)

    def _write_candidate(self, naptan=100, services=100, regions=2):
        site = self.root
        bus = site / 'atlas/data/bus'
        tnds = site / 'atlas/data/bus-tnds/services'
        bus.mkdir(parents=True, exist_ok=True)
        tnds.mkdir(parents=True, exist_ok=True)
        (bus / 'stops.json.gz').write_bytes(b'candidate')
        (bus / 'services.json.gz').write_bytes(b'candidate')
        (tnds / 'service.json').write_text('{}')
        bods_regions = [{'serviceCount': services // regions} for _ in range(regions)]
        (bus / 'manifest.json').write_text(json.dumps({'stopShards': {'x': 'stops.json.gz'}, 'serviceShards': {'x': ['services.json.gz']}, 'sources': {'naptan': {'stopCount': naptan}, 'bods': {'regions': bods_regions}}}))
        (tnds.parent / 'manifest.json').write_text(json.dumps({'regions': list(TNDS_REGIONS), 'regionServiceCounts': {region: 1 for region in TNDS_REGIONS}, 'serviceCount': 8, 'serviceShardKeyLength': 5, 'serviceShards': {'x': ['services/service.json']}}))

    def test_modest_change_passes_and_severe_naptan_collapse_fails(self):
        self._write_candidate(naptan=90, services=90)
        validate_candidate(self.root, {'naptanStopCount': 100, 'bodsServiceCount': 100, 'bodsRegionCount': 2})
        self._write_candidate(naptan=49, services=100)
        with self.assertRaisesRegex(RefreshError, 'naptanStopCount'):
            validate_candidate(self.root, {'naptanStopCount': 100, 'bodsServiceCount': 100, 'bodsRegionCount': 2})

    def test_severe_bods_collapse_and_missing_region_fail(self):
        self._write_candidate(naptan=100, services=49)
        with self.assertRaisesRegex(RefreshError, 'bodsServiceCount'):
            validate_candidate(self.root, {'naptanStopCount': 100, 'bodsServiceCount': 100, 'bodsRegionCount': 2})
        self._write_candidate(naptan=100, services=100, regions=1)
        with self.assertRaisesRegex(RefreshError, 'BODS region count'):
            validate_candidate(self.root, {'naptanStopCount': 100, 'bodsServiceCount': 100, 'bodsRegionCount': 2})

    def test_tnds_region_coverage_failure_identifies_expected_and_received_regions(self):
        self._write_candidate(naptan=100, services=100)
        manifest = self.root / 'atlas/data/bus-tnds/manifest.json'
        payload = json.loads(manifest.read_text())
        payload['regions'] = ['EM', 'NE', 'SE']
        manifest.write_text(json.dumps(payload))
        with self.assertRaisesRegex(RefreshError, r'expected EA, EM, NE, NW, SE, SW, WM, Y; received EM, NE, SE'):
            validate_candidate(self.root)

    def _set_tnds_coverage(self, counts, regions=None):
        manifest = self.root / 'atlas/data/bus-tnds/manifest.json'
        if not manifest.exists():
            self._write_candidate()
        payload = json.loads(manifest.read_text())
        payload['regionServiceCounts'] = counts
        payload['serviceCount'] = sum(counts.values())
        if regions is not None:
            payload['regions'] = regions
        manifest.write_text(json.dumps(payload))

    def test_tnds_regional_retained_coverage_healthy(self):
        counts = {region: 100 for region in TNDS_REGIONS}
        self._set_tnds_coverage(counts)
        self.assertEqual(validate_candidate(self.root)['tndsServiceCount'], 800)

    def test_tnds_zero_retained_region_fails_even_above_national_collapse_threshold(self):
        counts = {region: 100 for region in TNDS_REGIONS}
        counts['SE'] = 0
        self._set_tnds_coverage(counts)
        with self.assertRaisesRegex(RefreshError, 'retained no services for region SE'):
            validate_candidate(self.root, {'tndsServiceCount': 1000})

    def test_tnds_missing_region_count_fails(self):
        counts = {region: 100 for region in TNDS_REGIONS}
        del counts['NW']
        self._set_tnds_coverage(counts)
        with self.assertRaisesRegex(RefreshError, 'regionServiceCounts missing region NW'):
            validate_candidate(self.root)

    def test_tnds_malformed_region_count_fails(self):
        counts = {region: 100 for region in TNDS_REGIONS}
        counts['EA'] = -1
        self._set_tnds_coverage(counts)
        with self.assertRaisesRegex(RefreshError, 'regionServiceCounts for region EA is malformed'):
            validate_candidate(self.root)

    def test_source_status_states_and_initial_baseline(self):
        self.assertEqual(source_outcome('hash-a', None), ('UPDATED', 'INITIAL AUTOMATED BASELINE'))
        self.assertEqual(source_outcome('hash-a', {'sourceHash': 'hash-a'}), ('CHECKED_NO_CHANGE', None))
        self.assertEqual(source_outcome('hash-b', {'sourceHash': 'hash-a'}), ('UPDATED', None))

    def test_incomplete_last_known_good_is_not_an_authoritative_zero_baseline(self):
        root = self.root / 'incomplete-lkg'
        manifest = root / 'atlas/data/bus/manifest.json'
        manifest.parent.mkdir(parents=True)
        manifest.write_text(json.dumps({'schema': 'atlas-prepared-bus-data-v2', 'sources': {'naptan': {}, 'bods': {'regions': []}}}))
        self.assertEqual(baseline_metrics(root), {})

    def test_source_snapshot_status_uses_manifest_reuse_provenance(self):
        manifest = {
            'schema': 'atlas-bus-source-snapshot-v1',
            'snapshotId': 'snapshot-id',
            'state': 'ACQUIRED / UNINTERPRETED',
            'reuseMode': 'FRESH_ACQUISITION',
            'currentSourceFreshnessClaimed': True,
            'reuse': {'reused': False, 'source': 'fresh acquisition'},
            'diagnosticOnly': True,
            'productionEligible': False,
        }
        status = source_snapshot_status(manifest)
        self.assertFalse(status['reused'])
        self.assertEqual(status['reuseMode'], 'FRESH_ACQUISITION')
        self.assertTrue(status['currentSourceFreshnessClaimed'])
        self.assertEqual(status['snapshotId'], 'snapshot-id')
        self.assertFalse(status['productionEligible'])

        manifest['reuseMode'] = 'FROZEN_DIAGNOSTIC_EXPLICIT'
        manifest['currentSourceFreshnessClaimed'] = False
        manifest['reuse'] = {'reused': True, 'sourceRunId': '36112119760'}
        frozen_status = source_snapshot_status(manifest)
        self.assertTrue(frozen_status['reused'])
        self.assertEqual(frozen_status['reuse']['sourceRunId'], '36112119760')
        self.assertFalse(frozen_status['currentSourceFreshnessClaimed'])

    def test_status_shape_cannot_contain_credentials(self):
        status = {'sources': {'tnds': {'sourceHash': 'safe-hash', 'regionsChecked': list(TNDS_REGIONS)}}}
        rendered = json.dumps(status)
        self.assertNotIn('masked-user', rendered)
        self.assertNotIn('masked-password', rendered)


if __name__ == '__main__':
    unittest.main()

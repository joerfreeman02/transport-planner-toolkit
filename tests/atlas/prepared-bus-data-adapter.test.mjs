import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { createPreparedBusDataAdapter, nearbyGridCellKeys, normalisePreparedService } from '../../src/atlas/adapters/prepared-bus-data-adapter.mjs';
import { createSite, confirmSite } from '../../src/atlas/domain/site.mjs';
import { createAtlasReferenceData } from '../../src/atlas/reference-data/atlas-reference-data.mjs';
import { createBusStopDiscovery } from '../../src/atlas/application/bus-stop-discovery.mjs';

const tests = [];

const test = (name, fn) => tests.push([name, fn]);
test('sparse BODS/TNDS service records are normalised before presentation', () => {
  const service = normalisePreparedService({ id: 'tnds:231', stopSchedules: { STOP: { monday: [480] } } });
  assert.deepEqual(service.principalLocations, []);
  assert.deepEqual(service.qualifications, []);
  assert.deepEqual(service.stopSchedules.STOP, { monday: [480], tuesday: [], wednesday: [], thursday: [], friday: [], saturday: [], sunday: [] });
});
const site = confirmSite(createSite({ suppliedAddress: 'Fixture', displayAddress: 'Fixture', latitude: 51.6858, longitude: -0.033, assessmentPoint: { method: 'coordinates_entered' } }), { confirmedAt: '2026-09-04T09:00:00Z' });
const manifest = {
  schema: 'atlas-prepared-bus-data-v1', generatedAt: '2026-09-04T08:00:00Z', refreshAfterDays: 8, gridSize: 0.1, serviceShardKeyLength: 5,
  stopFields: ['id', 'naptanCode', 'name', 'indicator', 'direction', 'latitude', 'longitude', 'stopType', 'busStopType', 'locality', 'parentLocality', 'areaCode', 'modifiedAt', 'routes'],
  sources: {
    naptan: { url: 'https://official.example/naptan', sha256: 'naptan-v1' },
    bods: { url: 'https://official.example/bods', sha256: 'bods-v1', regions: ['south-east'] }
  },
  stopShards: { g516_m1: 'stops/g516_m1.json.gz' },
  serviceShards: { '2100A': ['services/2100A-south-east.json.gz'] },
  representativeDates: { monday: '2026-09-07' }
};
const stop = { id: '2100A', naptanCode: 'hrtfixture', name: 'High Street', indicator: 'Stop A', direction: 'N', latitude: 51.6859, longitude: -0.0331, areaCode: '210', modifiedAt: '2026-08-30T12:00:00Z', routes: ['10'] };
const packedStop = manifest.stopFields.map(field => stop[field] ?? null);
const service = { id: 'south-east:10:0:one', routeNumber: '10', operator: 'Example Buses', origin: 'Town', destination: 'City', direction: 'City', principalLocations: ['Hospital'], stopSchedules: { '2100A': { monday: [360, 390] } } };

function fetchFixture(url) {
  const path = new URL(url).pathname;
  const value = path.endsWith('/manifest.json') ? manifest
    : path.endsWith('/stops/g516_m1.json.gz') ? { schema: 'atlas-prepared-bus-data-v1', stops: [packedStop] }
      : path.endsWith('/services/2100A-south-east.json.gz') ? { schema: 'atlas-prepared-bus-data-v1', services: [service] }
        : null;
  return Promise.resolve(value ? new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } }) : new Response('', { status: 404 }));
}

test('grid selection includes a boundary neighbour for radius filtering', () => {
  assert.ok(nearbyGridCellKeys({ latitude: 51.7, longitude: -0.0001 }, 700).length >= 2);
});

test('prepared NaPTAN lookup returns authoritative nearby records with the source-record modification time', async () => {
  const adapter = createPreparedBusDataAdapter({ fetchImpl: fetchFixture, baseUrl: 'https://atlas.example/data/', clock: () => new Date('2026-09-04T10:00:00Z') });
  const result = await adapter.nearbyStops(site, { radius: 700 });
  assert.equal(result.ok, true);
  assert.equal(result.data[0].id, '2100A');
  assert.equal(result.evidence[0].source.name, 'Department for Transport NaPTAN');
  assert.equal(result.evidence[0].source.datasetTimestamp, stop.modifiedAt);
  assert.deepEqual(result.data[0].routeAuthorities, { '10': ['BODS'] });
  assert.equal(result.data[0].timetableAuthority, 'NaPTAN');
  assert.equal(result.data[0].routeDiscoverySource, 'BODS');
  assert.equal(result.provenance.routeDiscoverySource, 'BODS');
  assert.match(result.evidence[0].calculationMethodology, /Straight-line discovery distance/);
});


test('invalid NaPTAN modification timestamps are not promoted into Evidence metadata', async () => {
  const fields = manifest.stopFields;
  const invalidStop = { ...stop, modifiedAt: 'not-a-date' };
  const invalidPacked = fields.map(field => invalidStop[field] ?? null);
  const invalidFetch = async url => {
    const pathname = new URL(url).pathname;
    const value = pathname.endsWith('/manifest.json') ? manifest
      : pathname.endsWith('/stops/g516_m1.json.gz') ? { schema: 'atlas-prepared-bus-data-v1', stops: [invalidPacked] }
        : null;
    return value ? new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } }) : new Response('', { status: 404 });
  };
  const adapter = createPreparedBusDataAdapter({ fetchImpl: invalidFetch, baseUrl: 'https://atlas.example/data/' });
  const result = await adapter.nearbyStops(site, { radius: 700 });
  assert.equal(result.ok, true);
  assert.equal(result.evidence[0].source.datasetTimestamp, null);
});

test('prepared BODS lookup joins schedules by authoritative stop ID', async () => {
  const adapter = createPreparedBusDataAdapter({ fetchImpl: fetchFixture, baseUrl: 'https://atlas.example/data/' });
  const result = await adapter.servicesForStops([stop]);
  assert.equal(result.ok, true);
  assert.equal(result.data[0].routeNumber, '10');
  assert.equal(result.provenance.apiKeyEmbedded, false);
});

test('a prefix absent from the complete prepared manifest is no published BODS shard, not a missing referenced shard', async () => {
  const adapter = createPreparedBusDataAdapter({ fetchImpl: fetchFixture, baseUrl: 'https://atlas.example/data/' });
  const result = await adapter.servicesForStops([{ ...stop, id: '1600FLX49', routes: ['64'] }]);
  assert.equal(result.ok, true);
  assert.deepEqual(result.data, []);
  assert.equal(result.provenance.sourceCompleteness, 'COMPLETE');
  assert.equal(result.provenance.timetableConclusion, 'NO_CURRENT_MATCH');
  assert.deepEqual(result.provenance.unconfiguredShardKeys, ['1600F']);
  assert.deepEqual(result.warnings, []);
});

test('prepared v2 decodes physical stops and exposes sidecars without changing v1 service access', async () => {
  const v2Manifest = {
    ...manifest,
    schema: 'atlas-prepared-bus-data-v2',
    groupShardKeyLength: 3,
    localityShardKeyLength: 3,
    stopFields: [...manifest.stopFields, 'coordinateMethod', 'nptgLocalityCode', 'logicalGroupRefs', 'status', 'provenance', 'localityResolution', 'transportMode', 'administrativeAreaCode'],
    groupShards: { '210': 'groups/210.json.gz' },
    referenceStopPointShardKeyLength: 3,
    referenceStopPointShards: { '210': 'references/210.json.gz' },
    localityShards: { 'E00': 'localities/E00.json.gz' }
  };
  const group = { id: 'naptan:210G432', sourceId: '210G432', name: 'Bus Station', memberStopPointIds: ['2100A', '2100B'], status: 'active' };
  const referenceStop = { id: '2100A', name: 'High Street', stopType: 'BUS', transportMode: 'bus', busPreparedEligible: true, coordinateValid: true, latitude: 51.6859, longitude: -0.0331, status: 'active' };
  const referenceMember = { id: '2100B', name: 'High Street', stopType: 'BUS', transportMode: 'bus', busPreparedEligible: true, coordinateValid: true, latitude: 51.6862, longitude: -0.0331, status: 'active' };
  const fullMember = { ...stop, id: '2100B', naptanCode: 'hrtfixture-b', name: 'High Street', indicator: 'B', direction: 'S', latitude: 51.6862, longitude: -0.0331, coordinateMethod: 'naptan', nptgLocalityCode: 'E0013720', logicalGroupRefs: [{ id: group.id, sourceId: group.sourceId, status: 'active', targetExists: true }, { id: 'naptan:210G999', sourceId: '210G999', status: 'active', targetExists: true }], status: 'active', provenance: { source: 'NaPTAN' }, localityResolution: 'resolved', transportMode: 'bus', administrativeAreaCode: 'E07000095', routes: ['20'], busStopType: 'regular' };
  const locality = { id: 'nptg:E0013720', code: 'E0013720', name: 'Waltham Cross', districtId: 'nptg:26' };
  const v2Stop = { ...stop, nptgLocalityCode: 'E0013720', logicalGroupRefs: [{ id: group.id, sourceId: group.sourceId, status: 'active', targetExists: true }], status: 'active', provenance: { source: 'NaPTAN' } };
  const v2Packed = v2Manifest.stopFields.map(field => v2Stop[field] ?? null);
  const v2Fetch = async url => {
    const pathname = new URL(url).pathname;
    const value = pathname.endsWith('/manifest.json') ? v2Manifest
      : pathname.endsWith('/stops/g516_m1.json.gz') ? { schema: 'atlas-prepared-bus-data-v2', stops: [v2Packed, v2Manifest.stopFields.map(field => fullMember[field] ?? null)] }
        : pathname.endsWith('/services/2100A-south-east.json.gz') ? { schema: 'atlas-prepared-bus-data-v2', services: [service] }
            : pathname.endsWith('/groups/210.json.gz') ? { schema: 'atlas-prepared-logical-groups-v1', groups: [group] }
            : pathname.endsWith('/references/210.json.gz') ? { schema: 'atlas-national-reference-stop-points-v1', stopPoints: [referenceStop, referenceMember] }
            : pathname.endsWith('/localities/E00.json.gz') ? { schema: 'atlas-prepared-nptg-localities-v1', shardKey: 'E00', localities: [locality] }
              : null;
    return Promise.resolve(value ? new Response(JSON.stringify(value), { status: 200 }) : new Response('', { status: 404 }));
  };
  const adapter = createPreparedBusDataAdapter({ fetchImpl: v2Fetch, baseUrl: 'https://atlas.example/data/' });
  const nearby = await adapter.nearbyStops(site, { radius: 700 });
  assert.equal(nearby.ok, true);
  assert.deepEqual(nearby.data[0].logicalGroupRefs, v2Stop.logicalGroupRefs);
  assert.equal((await adapter.servicesForStops([v2Stop])).ok, true);
  assert.deepEqual((await adapter.logicalGroupsForStops([v2Stop])).data, [group]);
  assert.deepEqual((await adapter.localitiesForStops([v2Stop])).data, [locality]);
  const exactReferences = await adapter.referenceStopPointsByIds(['2100B']);
  assert.deepEqual(exactReferences.data.map(record => record.id), ['2100B']);
  assert.equal(Object.hasOwn(exactReferences.data[0], 'indicator'), false);
  assert.deepEqual(exactReferences.provenance.missingIds, []);
  const hydrated = await adapter.preparedStopPointsByIds(['2100B']);
  assert.equal(hydrated.ok, true);
  assert.equal(hydrated.data[0].naptanCode, 'hrtfixture-b');
  assert.equal(hydrated.data[0].indicator, 'B');
  assert.equal(hydrated.data[0].direction, 'S');
  assert.deepEqual(hydrated.data[0].routes, ['20']);
  assert.equal(hydrated.data[0].logicalGroupRefs.length, 2);
  const structure = await adapter.stopAreaStructureForStops([v2Stop]);
  assert.equal(structure.ok, true);
  assert.deepEqual(structure.data.members.map(record => record.id), ['2100A', '2100B']);
  assert.deepEqual(structure.data.members[1].groupIds, ['naptan:210G432']);
  assert.equal(structure.data.members[1].naptanCode, 'hrtfixture-b');
  assert.deepEqual(structure.data.members[1].logicalGroupRefs.map(ref => ref.id), ['naptan:210G432', 'naptan:210G999']);
  const discovery = createBusStopDiscovery({
    tflAdapter: { nearbyStops: async () => ({ ok: true, data: [], evidence: [], warnings: [], provenance: { source: 'TfL' } }) },
    naptanAdapter: adapter,
    referenceData: createAtlasReferenceData({ adapter }),
    londonCoverage: () => false
  });
  const completed = await discovery.nearbyStops(site);
  const completedMember = completed.data.find(record => record.id === '2100B');
  assert.equal(completedMember.naptanCode, 'hrtfixture-b');
  assert.equal(completedMember.indicator, 'B');
  assert.equal(completedMember.direction, 'S');
  assert.deepEqual(completedMember.routes, ['20']);
  assert.deepEqual(completedMember.logicalGroupRefs.map(ref => ref.id), ['naptan:210G432', 'naptan:210G999']);
});

test('prepared v1 explicitly reports absent grouping and locality sidecars', async () => {
  const adapter = createPreparedBusDataAdapter({ fetchImpl: fetchFixture, baseUrl: 'https://atlas.example/data/' });
  assert.deepEqual((await adapter.logicalGroupsForStops([stop])).data, []);
  assert.deepEqual((await adapter.localitiesForStops([stop])).data, []);
});

test('TNDS quarantine warns only when an affected selected stop is assessed', async () => {
  const tndsManifest = { schema: 'atlas-prepared-bus-tnds-v1', generatedAt: '2026-09-07T00:00:00Z', regions: ['SE'], services: ['services/quarantined.json', 'services/quarantined-2.json'] };
  const quarantined = { id: 'tnds:SE:fixture:Q', routeNumber: 'Q', operator: 'Example', stopSchedules: {}, tndsQuarantine: { serviceQuarantined: true, affectedStopIds: ['2100A'], patterns: [{ patternId: 'JP-Q', reasonCode: 'incomplete_runtime_sequence', affectedStopIds: ['2100A'] }] } };
  const quarantined2 = { ...quarantined, id: 'tnds:SE:fixture:Q2', tndsQuarantine: { ...quarantined.tndsQuarantine, patterns: [{ patternId: 'JP-Q2', reasonCode: 'missing_timing_links', affectedStopIds: ['2100A'] }] } };
  const fetchWithTnds = async url => {
    const pathname = new URL(url).pathname;
    if (pathname.endsWith('/manifest.json') && pathname.includes('/tnds/')) return new Response(JSON.stringify(tndsManifest), { status: 200 });
    if (pathname.endsWith('/services/quarantined.json')) return new Response(JSON.stringify(quarantined), { status: 200 });
    if (pathname.endsWith('/services/quarantined-2.json')) return new Response(JSON.stringify(quarantined2), { status: 200 });
    return fetchFixture(url);
  };
  const adapter = createPreparedBusDataAdapter({ fetchImpl: fetchWithTnds, baseUrl: 'https://atlas.example/data/', tndsBaseUrl: 'https://atlas.example/tnds/' });
  const affected = await adapter.servicesForStops([stop]);
  assert.equal(affected.ok, true);
  assert.equal(affected.data.some(service => service.id === quarantined.id), false);
  assert.equal(affected.warnings.filter(warning => /Supplementary timetable evidence is incomplete/.test(warning)).length, 1);
  assert.match(affected.warnings.join(' '), /one or more services/);
  assert.equal(affected.provenance.tndsServing, 'bounded-legacy-manifest');
  assert.doesNotMatch(affected.warnings.join(' '), /JP-Q|quarantined\.json/);
  const unrelated = await adapter.servicesForStops([{ ...stop, id: '9990A' }]);
  assert.equal(unrelated.ok, true, 'an absent prefix in the complete BODS manifest means no published shard, not a failed lookup');
  assert.deepEqual(unrelated.data, []);
  assert.deepEqual(unrelated.provenance.unconfiguredShardKeys, ['9990A']);
});

test('TNDS stop-prefix shards bound requests and preserve quarantine impact', async () => {
  const calls = [];
  const shardedManifest = { ...manifest, serviceShards: { ...manifest.serviceShards, Q0000: ['services/q-bods.json'] } };
  const tndsManifest = { schema: 'atlas-prepared-bus-tnds-v1', generatedAt: '2026-09-07T00:00:00Z', regions: ['SE'], serviceCount: 2, serviceShardKeyLength: 5, serviceShards: { '2100A': ['services/2100A.json.gz'], Q0000: ['services/Q0000.json.gz'] } };
  const validTnds = { id: 'tnds:SE:fixture:valid', routeNumber: '10', operator: 'Example', stopSchedules: { '2100A': { monday: [360] } }, tndsQuarantine: null };
  const qTnds = { id: 'tnds:SE:fixture:q', routeNumber: 'Q', operator: 'Example', stopSchedules: {}, tndsQuarantine: { serviceQuarantined: true, affectedStopIds: ['Q0000'], patterns: [{ patternId: 'JP-Q', reasonCode: 'incomplete_runtime_sequence', affectedStopIds: ['Q0000'] }] } };
  const gzipShard = payload => gzipSync(JSON.stringify(payload));
  const validGzip = gzipShard({ schema: 'atlas-prepared-bus-tnds-v1', stopPrefix: '2100A', services: [validTnds] });
  const quarantineGzip = gzipShard({ schema: 'atlas-prepared-bus-tnds-v1', stopPrefix: 'Q0000', services: [qTnds] });
  assert.equal(validGzip[0], 0x1f);
  assert.equal(validGzip[1], 0x8b);
  const fetchSharded = async url => {
    const pathname = new URL(url).pathname;
    calls.push(pathname);
    if (pathname === '/data/manifest.json') return new Response(JSON.stringify(shardedManifest), { status: 200 });
    if (pathname === '/tnds/manifest.json') return new Response(JSON.stringify(tndsManifest), { status: 200 });
    if (pathname.endsWith('/services/q-bods.json')) return new Response(JSON.stringify({ schema: 'atlas-prepared-bus-data-v1', services: [{ ...service, stopSchedules: { Q0000: { monday: [360] } } }] }), { status: 200 });
    if (pathname.endsWith('/services/2100A.json.gz')) return new Response(validGzip, { status: 200, headers: { 'content-type': 'application/gzip' } });
    if (pathname.endsWith('/services/Q0000.json.gz')) return new Response(quarantineGzip, { status: 200, headers: { 'content-type': 'application/gzip' } });
    return fetchFixture(url);
  };
  const adapter = createPreparedBusDataAdapter({ fetchImpl: fetchSharded, baseUrl: 'https://atlas.example/data/', tndsBaseUrl: 'https://atlas.example/tnds/' });
  const normal = await adapter.servicesForStops([stop]);
  assert.equal(normal.ok, true);
  assert.equal(normal.data.some(row => row.id === validTnds.id), true);
  assert.equal(calls.filter(pathname => pathname.includes('/tnds/services/')).length, 1);
  assert.equal(calls.some(pathname => pathname.endsWith('/services/Q0000.json.gz')), false);
  calls.length = 0;
  const oppositePair = await adapter.servicesForStops([stop, { ...stop, id: '2100A-OP' }]);
  assert.equal(oppositePair.ok, true);
  assert.equal(calls.filter(pathname => pathname.includes('/tnds/services/')).length, 1);
  calls.length = 0;
  const affected = await adapter.servicesForStops([{ ...stop, id: 'Q0000' }]);
  assert.equal(affected.ok, true);
  assert.equal(affected.data.some(row => row.id === qTnds.id), false);
  assert.equal(affected.warnings.filter(warning => /Supplementary timetable evidence is incomplete/.test(warning)).length, 1);
  assert.equal(calls.filter(pathname => pathname.includes('/tnds/services/')).length, 1);
  const malformedManifest = { ...tndsManifest, serviceShards: { '2100A': [] } };
  const malformed = createPreparedBusDataAdapter({ fetchImpl: async url => new Response(JSON.stringify(new URL(url).pathname === '/tnds/manifest.json' ? malformedManifest : shardedManifest), { status: 200 }), baseUrl: 'https://atlas.example/data/', tndsBaseUrl: 'https://atlas.example/tnds/' });
  assert.equal((await malformed.servicesForStops([stop])).ok, false);
});

test('TNDS bounded subshards fetch only matching StopPoints and decode through the adapter', async () => {
  const calls = [];
  const tndsService = { id: 'tnds:SE:fixture:10', routeNumber: '10', operator: 'Example TNDS', stopSchedules: { '2100A': { monday: [420] } }, source: { region: 'SE', serviceCode: '10' } };
  const payload = { schema: 'atlas-prepared-bus-tnds-v2', stopPrefix: '2100A', services: [tndsService] };
  const compressed = gzipSync(JSON.stringify(payload));
  const tndsManifestV2 = { schema: 'atlas-prepared-bus-tnds-v2', generatedAt: '2026-10-14T00:00:00Z', regions: ['SE'], serviceCount: 1, serviceShardKeyLength: 5, runtimeShardMaxBytes: 8 * 1024 * 1024, serviceShards: { '2100A': [{ path: 'services/2100A-se-0001.json.gz', stopIds: ['2100A'], uncompressedBytes: Buffer.byteLength(JSON.stringify(payload)), compressedBytes: compressed.length }], Q0000: [{ path: 'services/Q0000-se-0001.json.gz', stopIds: ['Q0000'], uncompressedBytes: 200, compressedBytes: 100 }] } };
  const fetchBounded = async url => {
    const pathname = new URL(url).pathname;
    calls.push(pathname);
    if (pathname === '/tnds/manifest.json') return new Response(JSON.stringify(tndsManifestV2), { status: 200 });
    if (pathname.endsWith('/services/2100A-se-0001.json.gz')) return new Response(compressed, { status: 200, headers: { 'content-type': 'application/gzip' } });
    return fetchFixture(url);
  };
  const adapter = createPreparedBusDataAdapter({ fetchImpl: fetchBounded, baseUrl: 'https://atlas.example/data/', tndsBaseUrl: 'https://atlas.example/tnds/' });
  const result = await adapter.servicesForStops([stop]);
  assert.equal(result.ok, true);
  assert.ok(result.data.some(row => row.id === tndsService.id && row.operator === 'Example TNDS'));
  assert.ok(calls.includes('/tnds/services/2100A-se-0001.json.gz'));
  assert.equal(calls.includes('/tnds/services/Q0000-se-0001.json.gz'), false, 'unrequested stop subshards are not fetched');
  assert.equal(result.provenance.tndsServing, 'stop-prefix-subshards');
});

test('TNDS bounded subshards match selected StopPoints when BODS and TNDS prefix lengths differ', async () => {
  const calls = [];
  const selectedStop = { ...stop, id: '210013517', routes: ['230'] };
  const bodsManifest = { ...manifest, serviceShardKeyLength: 3, serviceShards: { '210': ['services/210-bods.json'] } };
  const tndsService = { id: 'tnds:SE:route230', routeNumber: '230', operator: 'Example TNDS', origin: 'Lyons Community Centre', destination: 'Caddington Woods', stopSchedules: { '210013517': { monday: [370, 400] } } };
  const payload = { schema: 'atlas-prepared-bus-tnds-v2', stopPrefix: '21001', services: [tndsService] };
  const compressed = gzipSync(JSON.stringify(payload));
  const tndsManifest = {
    schema: 'atlas-prepared-bus-tnds-v2', generatedAt: '2026-12-10T10:22:35Z', regions: ['SE'],
    serviceCount: 1, serviceShardKeyLength: 5, runtimeShardMaxBytes: 8 * 1024 * 1024,
    serviceShards: { '21001': [{ path: 'services/21001-se-0001.json.gz', stopIds: ['210013517'], uncompressedBytes: Buffer.byteLength(JSON.stringify(payload)), compressedBytes: compressed.length }], '21002': [{ path: 'services/21002-se-0001.json.gz', stopIds: ['210028151'], uncompressedBytes: 200, compressedBytes: 100 }] }
  };
  const fetchDifferentPrefixes = async url => {
    const pathname = new URL(url).pathname;
    calls.push(pathname);
    if (pathname === '/data/manifest.json') return new Response(JSON.stringify(bodsManifest), { status: 200 });
    if (pathname === '/data/services/210-bods.json') return new Response(JSON.stringify({ schema: 'atlas-prepared-bus-data-v1', services: [] }), { status: 200 });
    if (pathname === '/tnds/manifest.json') return new Response(JSON.stringify(tndsManifest), { status: 200 });
    if (pathname === '/tnds/services/21001-se-0001.json.gz') return new Response(compressed, { status: 200, headers: { 'content-type': 'application/gzip' } });
    return new Response('', { status: 404 });
  };
  const adapter = createPreparedBusDataAdapter({ fetchImpl: fetchDifferentPrefixes, baseUrl: 'https://atlas.example/data/', tndsBaseUrl: 'https://atlas.example/tnds/' });
  const result = await adapter.servicesForStops([selectedStop]);
  assert.equal(result.ok, true);
  assert.ok(result.data.some(row => row.id === tndsService.id), 'the matching five-character TNDS prefix is selected');
  assert.ok(calls.includes('/tnds/services/21001-se-0001.json.gz'));
  assert.equal(calls.includes('/tnds/services/21002-se-0001.json.gz'), false, 'unselected TNDS prefixes remain bounded');
  assert.equal(result.provenance.tndsShardRequests, 1);
});

test('supplementary TNDS failure preserves BODS services and remains unresolved', async () => {
  const fetchWithBrokenTnds = async url => {
    const pathname = new URL(url).pathname;
    if (pathname === '/tnds/manifest.json') return new Response(JSON.stringify({ schema: 'atlas-prepared-bus-tnds-v2', generatedAt: '2026-10-14T00:00:00Z', regions: ['SE'], serviceCount: 1, serviceShardKeyLength: 5, runtimeShardMaxBytes: 8 * 1024 * 1024, serviceShards: { '2100A': [{ path: 'services/2100A-se-0001.json.gz', stopIds: ['2100A'], uncompressedBytes: 100, compressedBytes: 40 }] } }), { status: 200 });
    if (pathname.endsWith('/services/2100A-se-0001.json.gz')) return new Response('', { status: 503 });
    if (pathname.endsWith('/services/2100A-south-east.json.gz')) return new Response(JSON.stringify({ schema: 'atlas-prepared-bus-data-v1', services: [service] }), { status: 200 });
    return fetchFixture(url);
  };
  const adapter = createPreparedBusDataAdapter({ fetchImpl: fetchWithBrokenTnds, baseUrl: 'https://atlas.example/data/', tndsBaseUrl: 'https://atlas.example/tnds/' });
  const result = await adapter.servicesForStops([stop]);
  assert.equal(result.ok, true, 'valid BODS remains available to the planner');
  assert.ok(result.data.some(row => row.id === service.id && row.operator === service.operator));
  assert.equal(result.provenance.supplementarySourceCondition, 'UNRESOLVED');
  assert.equal(result.provenance.sourceCompleteness, 'PARTIAL');
  assert.equal(result.provenance.timetableConclusion, 'UNRESOLVED');
  assert.deepEqual(result.provenance.unresolvedRequestIdentities, ['10|2100A']);
  assert.ok(result.provenance.unresolvedRequests > 0);
  assert.match(result.warnings.join(' '), /Successfully loaded BODS-primary services were retained/);
});

test('non-call bus-domain infrastructure does not request a missing timetable shard', async () => {
  const access = { id: '0590BCE01L', routes: [], timetableCallEligible: false, transportMode: 'bus_coach' };
  const adapter = createPreparedBusDataAdapter({ fetchImpl: fetchFixture, baseUrl: 'https://atlas.example/data/' });
  const result = await adapter.servicesForStops([access]);
  assert.equal(result.ok, true);
  assert.deepEqual(result.data, []);
  assert.deepEqual(result.provenance.requestedShardKeys, []);
  assert.deepEqual(result.provenance.checkedStopIds, []);
  assert.equal(result.provenance.sourceCompleteness, 'COMPLETE');
});

test('a BODS prefix absent from the complete manifest has no published BODS service shard', async () => {
  const adapter = createPreparedBusDataAdapter({ fetchImpl: fetchFixture, baseUrl: 'https://atlas.example/data/' });
  const result = await adapter.servicesForStops([{ id: '9990A', areaCode: '999' }]);
  assert.equal(result.ok, true);
  assert.equal(result.provenance.timetableConclusion, 'NO_CURRENT_MATCH');
  assert.deepEqual(result.provenance.unconfiguredShardKeys, ['9990A']);
  assert.deepEqual(result.warnings, []);
});

test('configured BODS shards load while an absent manifest prefix remains a no-match', async () => {
  const adapter = createPreparedBusDataAdapter({ fetchImpl: fetchFixture, baseUrl: 'https://atlas.example/data/' });
  const result = await adapter.servicesForStops([stop, { id: '9990A', areaCode: '999' }]);
  assert.equal(result.ok, true);
  assert.equal(result.data.length, 1);
  assert.equal(result.provenance.sourceCompleteness, 'COMPLETE');
  assert.equal(result.provenance.failedShardCount, 0);
  assert.equal(result.provenance.successfulShardCount, 1);
  assert.deepEqual(result.provenance.unresolvedStopIds, []);
  assert.deepEqual(result.provenance.unconfiguredShardKeys, ['9990A']);
  assert.doesNotMatch(result.warnings.join(' '), /Prepared timetable evidence was incomplete/);
});

test('malformed prepared stop data is distinguished from a genuine zero', async () => {
  const malformedFetch = async url => new URL(url).pathname.endsWith('/manifest.json')
    ? new Response(JSON.stringify(manifest), { status: 200, headers: { 'content-type': 'application/json' } })
    : new Response(JSON.stringify({ schema: 'atlas-prepared-bus-data-v1' }), { status: 200, headers: { 'content-type': 'application/json' } });
  const adapter = createPreparedBusDataAdapter({ fetchImpl: malformedFetch, baseUrl: 'https://atlas.example/data/' });
  const result = await adapter.nearbyStops(site, { radius: 700 });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'invalid_response');
});

for (const [name, fn] of tests) {
  await fn();
  console.log(`PASS Prepared bus data - ${name}`);
}
console.log(`${tests.length} prepared bus-data tests passed.`);

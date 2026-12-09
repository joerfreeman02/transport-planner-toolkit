import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

// This fixture exists only to rehearse the exact candidate browser harness and
// normal UI workflow. It is not national data or qualification evidence.
const temporary = await fs.mkdtemp(path.join(process.cwd(), '.tmp-optional-ibus-browser-rehearsal-'));
const dataRoot = path.join(temporary, 'atlas-data');
const reportPath = path.join(temporary, 'browser-report.json');
const write = async (relative, value) => {
  const target = path.join(dataRoot, relative);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, `${JSON.stringify(value, null, 2)}\n`);
};
try {
  const generatedAt = '2026-12-08T00:00:00.000Z';
  await write('bus/manifest.json', {
    schema: 'atlas-prepared-bus-data-v1', generatedAt, refreshAfterDays: 30, gridSize: 0.1,
    serviceShardKeyLength: 5,
    representativeDates: { monday: '2026-12-07', tuesday: '2026-12-08', wednesday: '2026-12-09', thursday: '2026-12-10', friday: '2026-12-11', saturday: '2026-12-12', sunday: '2026-12-13' },
    stopFields: ['id', 'naptanCode', 'name', 'indicator', 'direction', 'latitude', 'longitude', 'stopType', 'busStopType', 'locality', 'parentLocality', 'areaCode', 'modifiedAt', 'routes'],
    stopShards: { g516_m1: 'stops/g516_m1.json', g518_m5: 'stops/g518_m5.json' },
    serviceShards: { '490TE': ['services/490TE.json'], '02101': ['services/490TE.json'], '49000': ['services/490TE.json'] },
    sources: {
      naptan: { url: 'https://www.data.gov.uk/dataset/naptan', downloadedAt: generatedAt, sha256: 'fixture-naptan' },
      bods: { url: 'https://data.bus-data.dft.gov.uk/', sha256: 'fixture-bods', regions: [{ region: 'south_east' }] }
    }
  });
  const fixtureStops = [
    ['g516_m1', '490TEST001', 'Waltham Cross Bus Station', 51.6858, -0.0330, 'Waltham Cross'],
    ['g518_m5', '021013517', 'Pipers Lane', 51.8527, -0.454343, 'Aley Green'],
    ['g516_m1', '490008982E', 'Normanshire Drive', 51.616596, -0.0117893, 'Chingford'],
  ];
  for (const shard of [...new Set(fixtureStops.map(([key]) => key))]) {
    await write(`bus/stops/${shard}.json`, { schema: 'atlas-prepared-bus-data-v1', stops: fixtureStops.filter(([key]) => key === shard).map(([, id, name, latitude, longitude, locality]) => ({
      id, naptanCode: `fixture-${id}`, name, indicator: 'A', direction: 'N', latitude, longitude,
      stopType: 'BCT', busStopType: 'regular', locality, areaCode: 'E07000095', modifiedAt: generatedAt,
      routes: id === '021013517' ? ['230', '231'] : id === '490008982E' ? ['657'] : ['313']
    })) });
  }
  const weekdays = { monday: [360, 420, 480], tuesday: [360, 420, 480], wednesday: [360, 420, 480], thursday: [360, 420, 480], friday: [360, 420, 480], saturday: [480], sunday: [] };
  const routeFixtures = [
    ['313', ['490TEST001']], ['230', ['021013517']], ['231', ['021013517']], ['657', ['490008982E']]
  ];
  await write('bus/services/490TE.json', {
    schema: 'atlas-prepared-bus-data-v1', services: routeFixtures.map(([routeNumber, stopIds]) => ({
      id: `fixture:${routeNumber}:outbound`, routeNumber, operator: 'Example Buses', origin: 'Fixture origin',
      destination: 'Fixture terminus', direction: 'Fixture terminus', principalLocations: ['Fixture intermediate'],
      stopSchedules: Object.fromEntries(stopIds.map(id => [id, weekdays])), validFrom: '2026-01-01', validTo: '2027-12-31'
    }))
  });
  await write('bus-tnds/manifest.json', { schema: 'atlas-prepared-bus-tnds-v1', generatedAt, regions: ['SE'], serviceShards: {} });

  const scriptPath = path.join(process.cwd(), 'tests/atlas/optional-ibus-review-candidate-browser.mjs');
  for (const scenario of ['waltham', 'pipers', 'chingford']) {
    const scenarioReportPath = path.join(temporary, `${scenario}-browser-report.json`);
    const child = spawnSync(process.execPath, [scriptPath, dataRoot, scenarioReportPath], {
      cwd: process.cwd(), encoding: 'utf8', timeout: 240000,
      env: { ...process.env, TEMP: temporary, TMP: temporary, ATLAS_TEST_TEMP_ROOT: temporary,
        ATLAS_OPTIONAL_BROWSER_SCENARIO: scenario, ATLAS_OPTIONAL_BROWSER_OFFLINE_TFL_FIXTURE: '1' }
    });
    const failureReport = await fs.readFile(scenarioReportPath, 'utf8').catch(() => 'no retained harness report');
    assert.equal(child.status, 0, `Exact corrected ${scenario} browser harness failed.\n${child.stdout}\n${child.stderr}\n${failureReport}`);
    const report = JSON.parse(await fs.readFile(scenarioReportPath, 'utf8'));
    assert.equal(report.outcome, 'PASS');
    assert.equal(report.browser.siteConfirmedThroughUi, true);
    assert.equal(report.browser.assessmentSettingsReachedThroughUi, true);
    assert.ok(['complete', 'partial'].includes(report.browser.assessmentPhase));
    assert.ok(report.browser.assessedStops.length >= 1);
    const expectedStop = { waltham: '490TEST001', pipers: '021013517', chingford: '490008982E' }[scenario];
    assert.ok(report.browser.assessedStops.some(stop => stop.id === expectedStop), `Mounted ${scenario} stop missing from actual assessment rows: ${JSON.stringify(report.browser.assessedStops)}`);
    assert.equal(report.browser.sourcesAndChecksVisible, true);
    assert.equal(report.browser.wordExport.validDocxArchive, true);
    assert.equal(report.browser.standaloneMap.validPdf, true);
    assert.equal(await fs.stat(report.browser.interactionScreenshot).then(() => true, () => false), true);
    assert.deepEqual(report.browser.pageErrors, []);
    assert.deepEqual(report.browser.ibusRequests, []);
    console.log(`PASS exact ${scenario} candidate browser harness: UI site confirmation, assessment=${report.browser.assessmentPhase}, Sources & Checks, Word, A3 map. Synthetic fixture rehearsal only; not national qualification.`);
  }
} finally {
  await fs.rm(temporary, { recursive: true, force: true });
}

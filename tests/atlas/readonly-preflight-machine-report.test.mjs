import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const result = spawnSync(process.execPath, ['tools/atlas-data-publication/au3-readonly-preflight.mjs'], {
  encoding: 'utf8',
  env: Object.fromEntries(Object.entries(process.env).filter(([key]) => ![
    'ATLAS_REFERENCE_DATA_TOKEN',
    'ATLAS_BUS_DATA_REPOSITORY',
    'ATLAS_BUS_DATA_SITE_URL',
  ].includes(key))),
});

assert.notEqual(result.status, 0, 'missing publication credential remains a failing preflight');
assert.equal(result.stderr.trim(), '', 'preflight failure is reported as machine-readable JSON without a Node stack trace');
const report = JSON.parse(result.stdout);
assert.equal(report.schema, 'atlas-au3-readonly-preflight-v1');
assert.equal(report.ok, false);
assert.equal(report.blockerCode, 'MISSING_PUBLICATION_CREDENTIAL');
assert.equal(report.productionEligible, false);
assert.match(report.error, /ATLAS_REFERENCE_DATA_TOKEN is required/);

console.log('PASS read-only publication preflight preserves a specific missing-credential blocker as machine-readable JSON.');

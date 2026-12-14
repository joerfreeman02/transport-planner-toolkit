import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createPreparedBusDataAdapter } from '../../src/atlas/adapters/prepared-bus-data-adapter.mjs';

const baseUrl = 'https://example.test/bus/';
const manifestText = JSON.stringify({
  schema: 'atlas-prepared-bus-data-v2', generatedAt: '2026-12-11T10:00:00Z',
  serviceShardKeyLength: 5, serviceShards: { '21002': ['services/21002.json.gz'] },
  sources: { bods: { url: 'https://example.test/source' } }
});
const shardText = JSON.stringify({ schema: 'atlas-prepared-bus-data-v2', services: [] });
const expectedDigest = createHash('sha256').update(shardText).digest('hex');
const fetchImpl = async url => {
  const value = String(url).endsWith('/manifest.json') ? manifestText : shardText;
  return new Response(value, { status: 200, headers: { 'Content-Type': 'application/json' } });
};
const adapter = createPreparedBusDataAdapter({
  fetchImpl, baseUrl, tndsBaseUrl: 'https://example.test/tnds/',
  fileIntegrity: (dataset, file) => dataset === 'bus' && file === 'services/21002.json.gz'
    ? { bytes: Buffer.byteLength(shardText), sha256: '0'.repeat(64) }
    : dataset === 'bus' && file === 'manifest.json'
      ? { bytes: null, sha256: createHash('sha256').update(manifestText).digest('hex') }
      : null
});

const result = await adapter.servicesForStops([{ id: '210021303480', name: 'Control stop', routes: ['1'] }]);
assert.equal(result.ok, false);
assert.equal(result.code, 'unavailable_source');
assert.equal(result.provenance.failedShardCount, 1);
assert.equal(result.provenance.failedShardDiagnostics[0].code, 'integrity_mismatch');
assert.match(result.provenance.failedShardDiagnostics[0].message, /pinned publication/);

const matching = createPreparedBusDataAdapter({
  fetchImpl, baseUrl,
  fileIntegrity: (dataset, file) => dataset === 'bus' && file === 'services/21002.json.gz'
    ? { bytes: Buffer.byteLength(shardText), sha256: expectedDigest }
    : dataset === 'bus' && file === 'manifest.json'
      ? { bytes: null, sha256: createHash('sha256').update(manifestText).digest('hex') }
      : null
});
const accepted = await matching.servicesForStops([{ id: '210021303480', name: 'Control stop', routes: ['1'] }]);
assert.equal(accepted.ok, true);
assert.equal(accepted.provenance.failedShardCount, 0);
console.log('PASS runtime data file integrity: matching pinned content loads; changed mutable-bank bytes fail closed.');

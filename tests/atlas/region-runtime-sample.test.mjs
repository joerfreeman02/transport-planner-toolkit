import assert from 'node:assert/strict';
import { findRepresentativeRegionSample } from './region-runtime-sample.mjs';

const manifest = { serviceShards: { NW: [
  { path: 'services/tnds-NW-0.json', stopIds: ['100000008345', 'VALID'] },
  { path: 'services/tnds-NW-1.json', stopIds: ['VALID-2'] }
] } };
const probes = [];
const found = await findRepresentativeRegionSample(manifest, 'NW', async stopId => {
  probes.push(stopId);
  return { data: stopId === 'VALID' ? [{ id: 'tnds:fixture', source: { region: 'NW' } }] : [], provenance: { sourceCompleteness: 'COMPLETE' } };
});
assert.equal(found.outcome, 'PASS');
assert.equal(found.initialStopId, '100000008345');
assert.equal(found.selectedStopId, 'VALID');
assert.deepEqual(found.rejectedStopIds.map(row => row.stopId), ['100000008345']);
assert.deepEqual(probes, ['100000008345', 'VALID']);

const unresolved = await findRepresentativeRegionSample(manifest, 'NW', async () => ({ data: [], provenance: {} }), { maxCandidates: 2 });
assert.equal(unresolved.outcome, 'UNRESOLVED');
assert.match(unresolved.reason, /2-stop diagnostic bound/);
console.log('PASS regional runtime sampling: unsuitable initial controls are evidenced and never converted into service absence.');

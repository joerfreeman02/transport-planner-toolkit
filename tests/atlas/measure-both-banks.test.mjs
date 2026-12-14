import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { measureBothBanks, resolveBalancedBankAssignments } from '../../tools/atlas-data-publication/measure-both-banks.mjs';
import { allocateTndsPublicationRoots, measureCandidateDatasets } from '../../tools/atlas-data-publication/publication.mjs';

const bank = (id, rootPrefix) => ({ id, allocationMode: 'service-shard-balanced-v1', roots: Array.from({ length: 5 }, (_, index) => { const rootId = `${rootPrefix}${index + 1}`; const slug = rootId.toLowerCase(); return { id: rootId, repository: `joerfreeman02/atlas-tnds-${slug}`, siteUrl: `https://joerfreeman02.github.io/atlas-tnds-${slug}/` }; }) });
const banks = [bank('A', 'A'), bank('B', 'B')];
const activeConfig = { datasets: { tnds: { activeBank: 'B' } } };

const assignments = resolveBalancedBankAssignments(activeConfig, banks);
assert.equal(assignments.primary.id, 'A', 'primary report covers the inactive bank selected for the next publication');
assert.equal(assignments.alternate.id, 'B', 'alternate report covers the other bank');
assert.throws(() => resolveBalancedBankAssignments(activeConfig, [bank('A', 'A')]), /exactly two/);
assert.throws(() => resolveBalancedBankAssignments(activeConfig, [bank('A', 'A'), { ...bank('B', 'B'), roots: bank('B', 'B').roots.slice(0, 4) }]), /exactly five roots/);
assert.throws(() => resolveBalancedBankAssignments(activeConfig, [bank('A', 'A'), { ...bank('B', 'B'), allocationMode: 'region-minimax-v1' }]), /service-shard-balanced-v1/);
assert.throws(() => resolveBalancedBankAssignments(activeConfig, [bank('A', 'A'), bank('B', 'A')]), /ten unique root identities/);
assert.throws(() => resolveBalancedBankAssignments(activeConfig, [bank('A', 'A'), { ...bank('B', 'B'), roots: bank('B', 'B').roots.map((root, index) => index === 0 ? { ...root, repository: 'joerfreeman02/wrong-repo' } : root) }]), /verified repository and Pages identity/);
assert.throws(() => resolveBalancedBankAssignments({ datasets: { tnds: { activeBank: 'C' } } }, banks), /active Bank A or Bank B/);

const shardMeasurement = { files: [
  { path: 'manifest.json', bytes: 10, sha256: 'a' },
  ...['EA', 'EM', 'NE', 'NW', 'SE', 'SW', 'WM', 'Y'].map((region, index) => ({ path: `services/${region}/shard-${region}.json`, bytes: 100 - index, sha256: String(index) })),
] };
const allocation = allocateTndsPublicationRoots(shardMeasurement, {
  expectedRegions: ['EA', 'EM', 'NE', 'NW', 'SE', 'SW', 'WM', 'Y'],
  rootIds: ['A1', 'A2', 'A3', 'A4', 'A5'], allocationMode: 'service-shard-balanced-v1',
});
assert.equal(allocation.roots.length, 5);
assert.deepEqual(Object.keys(allocation.shardToRoot).sort(), shardMeasurement.files.filter(file => file.path.startsWith('services/')).map(file => file.path).sort());
assert.ok(allocation.roots.every(root => root.fit));
assert.deepEqual(allocation.roots.map(root => root.id), ['A1', 'A2', 'A3', 'A4', 'A5']);
assert.throws(() => allocateTndsPublicationRoots(shardMeasurement, {
  expectedRegions: ['EA', 'EM', 'NE', 'NW', 'SE', 'SW', 'WM', 'Y'], rootIds: ['A1', 'A2', 'A3'], allocationMode: 'service-shard-balanced-v1',
}), /exactly five/);

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tempRoot = await fs.mkdtemp(path.join(process.env.TEMP || os.tmpdir(), 'atlas-balanced-capacity-'));
try {
  const candidateData = path.join(tempRoot, 'candidate', 'atlas', 'data');
  const busRoot = path.join(candidateData, 'bus');
  const tndsRoot = path.join(candidateData, 'bus-tnds');
  const nptgRoot = path.join(candidateData, 'nptg');
  await fs.mkdir(busRoot, { recursive: true });
  await fs.mkdir(tndsRoot, { recursive: true });
  await fs.mkdir(nptgRoot, { recursive: true });
  await fs.writeFile(path.join(busRoot, 'manifest.json'), JSON.stringify({ generatedAt: '2026-12-14T00:00:00Z' }));
  await fs.writeFile(path.join(busRoot, 'stops.json'), 'bus');
  await fs.writeFile(path.join(nptgRoot, 'manifest.json'), JSON.stringify({}));
  await fs.writeFile(path.join(nptgRoot, 'localities.json'), 'nptg');
  const tndsShards = {};
  for (const region of ['EA', 'EM', 'NE', 'NW', 'SE', 'SW', 'WM', 'Y']) {
    const relative = `services/${region}/shard.json`;
    await fs.mkdir(path.dirname(path.join(tndsRoot, relative)), { recursive: true });
    await fs.writeFile(path.join(tndsRoot, relative), `tnds-${region}`);
    tndsShards[region] = [relative];
  }
  await fs.writeFile(path.join(tndsRoot, 'manifest.json'), JSON.stringify({ source: 'prepared', regions: ['EA', 'EM', 'NE', 'NW', 'SE', 'SW', 'WM', 'Y'], serviceShards: tndsShards }));
  const report = await measureCandidateDatasets(path.join(tempRoot, 'candidate'), { rootIds: ['A1', 'A2', 'A3', 'A4', 'A5'], allocationMode: 'service-shard-balanced-v1' });
  assert.equal(report.diagnosticSchema, 'atlas-publication-capacity-diagnostic-v3');
  assert.equal(report.nptg.fileCount, 2);
  assert.ok(report.combinedBusAndNptg.fitsSafeLimit);
  assert.equal(report.maximumBusNptgIbusFileBytes, Math.max(...report.bus.largest.map(file => file.bytes), ...report.nptg.largest.map(file => file.bytes), ...report.tnds.largest.map(file => file.bytes)));
  assert.equal(report.proposedPublication.allocationMode, 'service-shard-balanced-v1');
  assert.equal(report.proposedPublication.roots.length, 5);
} finally {
  await fs.rm(tempRoot, { recursive: true, force: true });
}

const measured = [];
const result = await measureBothBanks({ candidateSite: 'candidate', activeConfig, banks, measure: async (_candidate, options) => {
  measured.push(options);
  return { tnds: { coverage: 'complete-national-region-set', sha256: 'a'.repeat(64) }, proposedPublication: { bankRootCount: 5, allocationMode: options.allocationMode, allRootsFitSafeLimit: true, roots: options.rootIds.map(id => ({ id, fit: true })) } };
} });
assert.deepEqual(measured.map(item => item.rootIds[0]), ['A1', 'B1']);
assert.deepEqual(result.reports.A.tnds.candidateBankId, 'A');
assert.deepEqual(result.reports.B.tnds.candidateBankId, 'B');
await assert.rejects(() => measureBothBanks({ candidateSite: 'candidate', activeConfig, banks, measure: async (_candidate, options) => ({ tnds: { coverage: 'complete-national-region-set', sha256: options.rootIds[0] }, proposedPublication: { bankRootCount: 5, allocationMode: options.allocationMode, allRootsFitSafeLimit: true, roots: options.rootIds.map(id => ({ id, fit: true })) } }) }), /same TNDS candidate payload/);

console.log('PASS balanced capacity evidence measures both five-root bank assignments against one identical candidate payload.');

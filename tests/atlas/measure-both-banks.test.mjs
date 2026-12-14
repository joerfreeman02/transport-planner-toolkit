import assert from 'node:assert/strict';
import { measureBothBanks, resolveBalancedBankAssignments } from '../../tools/atlas-data-publication/measure-both-banks.mjs';

const bank = (id, rootPrefix) => ({ id, allocationMode: 'service-shard-balanced-v1', roots: Array.from({ length: 5 }, (_, index) => ({ id: `${rootPrefix}${index + 1}` })) });
const banks = [bank('A', 'A'), bank('B', 'B')];
const activeConfig = { datasets: { tnds: { activeBank: 'B' } } };

const assignments = resolveBalancedBankAssignments(activeConfig, banks);
assert.equal(assignments.primary.id, 'A', 'primary report covers the inactive bank selected for the next publication');
assert.equal(assignments.alternate.id, 'B', 'alternate report covers the other bank');
assert.throws(() => resolveBalancedBankAssignments(activeConfig, [bank('A', 'A')]), /exactly two/);
assert.throws(() => resolveBalancedBankAssignments(activeConfig, [bank('A', 'A'), { ...bank('B', 'B'), roots: bank('B', 'B').roots.slice(0, 4) }]), /exactly five roots/);
assert.throws(() => resolveBalancedBankAssignments(activeConfig, [bank('A', 'A'), { ...bank('B', 'B'), allocationMode: 'region-minimax-v1' }]), /service-shard-balanced-v1/);
assert.throws(() => resolveBalancedBankAssignments(activeConfig, [bank('A', 'A'), bank('B', 'A')]), /ten unique root identities/);
assert.throws(() => resolveBalancedBankAssignments({ datasets: { tnds: { activeBank: 'C' } } }, banks), /active Bank A or Bank B/);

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

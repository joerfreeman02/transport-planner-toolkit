import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { evaluateSprintAttempt } from '../../tools/atlas-bus-data/sprint-attempt-policy.mjs';

assert.deepEqual(evaluateSprintAttempt({ authorizeSprint14: true, authorizeSprint15: false, runAttempt: 1, reservedAttempts: 0 }), {
  schema: 'atlas-sprint14-attempt-reservation-v1', sprint: 'sprint14', attempt: 1,
  maximumHostedAttempts: 2, freshNationalAcquisitionCount: 0, productionEligible: false,
});
assert.equal(evaluateSprintAttempt({ authorizeSprint14: true, authorizeSprint15: false, runAttempt: 1, reservedAttempts: 1 }).attempt, 2);
assert.deepEqual(evaluateSprintAttempt({ authorizeSprint14: false, authorizeSprint15: true, runAttempt: 1, reservedAttempts: 0 }), {
  schema: 'atlas-sprint15-attempt-reservation-v1', sprint: 'sprint15', attempt: 1,
  maximumHostedAttempts: 1, freshNationalAcquisitionCount: 0, productionEligible: false,
});
assert.deepEqual(evaluateSprintAttempt({ authorizeSprint14: false, authorizeSprint15: false, authorizeSprint16: true, runAttempt: 1, reservedAttempts: 0 }), {
  schema: 'atlas-sprint16-attempt-reservation-v1', sprint: 'sprint16', attempt: 1,
  maximumHostedAttempts: 1, freshNationalAcquisitionCount: 0, productionEligible: false,
});

for (const input of [
  { authorizeSprint14: false, authorizeSprint15: false, runAttempt: 1, reservedAttempts: 0 },
  { authorizeSprint14: true, authorizeSprint15: true, runAttempt: 1, reservedAttempts: 0 },
  { authorizeSprint14: true, authorizeSprint15: false, authorizeSprint16: true, runAttempt: 1, reservedAttempts: 0 },
  { authorizeSprint14: false, authorizeSprint15: false, authorizeSprint16: true, runAttempt: 1, reservedAttempts: 1 },
  { authorizeSprint14: false, authorizeSprint15: true, runAttempt: 1, reservedAttempts: 1 },
  { authorizeSprint14: true, authorizeSprint15: false, runAttempt: 1, reservedAttempts: 2 },
  { authorizeSprint14: false, authorizeSprint15: true, runAttempt: 2, reservedAttempts: 0 },
  { authorizeSprint14: false, authorizeSprint15: true, runAttempt: 1, reservedAttempts: -1 },
]) assert.throws(() => evaluateSprintAttempt(input));

const cli = ['tools/atlas-bus-data/sprint-attempt-policy.mjs'];
const validCli = spawnSync(process.execPath, [...cli, 'false', 'false', 'true', '1', '0'], { encoding: 'utf8' });
assert.equal(validCli.status, 0);
assert.equal(JSON.parse(validCli.stdout).schema, 'atlas-sprint16-attempt-reservation-v1');
for (const args of [
  ['true', 'true', 'false', '1', '0'],
  ['false', 'true', 'false', '2', '0'],
  ['false', 'false', 'true', '2', '0'],
  ['false', 'false', 'true', '1', '1'],
]) {
  assert.notEqual(spawnSync(process.execPath, [...cli, ...args], { encoding: 'utf8' }).status, 0);
}

console.log('PASS Sprint 16 attempt policy allows one authorized first attempt and blocks ambiguity, exhausted reservations and reruns.');

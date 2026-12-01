import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const c3 = fs.readFileSync(path.join(root, '.github/workflows/atlas-au3-c3-validation.yml'), 'utf8').replace(/\r\n/g, '\n');
const candidate = fs.readFileSync(path.join(root, '.github/workflows/atlas-bus-beta-candidate.yml'), 'utf8').replace(/\r\n/g, '\n');

const jobs = c3.split(/(?=^  [a-z0-9-]+:\n)/m);
const replay = jobs.find((block) => block.startsWith('  c3-national-historical-replay:\n'));
const reservation = jobs.find((block) => block.startsWith('  c3-national-replay-reservation:\n'));
const restore = jobs.find((block) => block.startsWith('  c3-national-independent-restore:\n'));
assert.ok(replay, 'the existing one-time national replay remains explicit');
assert.ok(reservation, 'the replay reservation remains a separate job');
assert.ok(restore, 'national artifacts have a separate-runner recovery job');
assert.match(replay, /github\.run_attempt == 1/, 'a rerun cannot consume a second national replay');
assert.match(reservation, /github\.run_attempt == 1/, 'a rerun cannot create a second reservation');
for (const [name, block] of [['reservation', reservation], ['replay', replay], ['restore', restore]]) {
  assert.match(block, /\[AU-3-C3-CONTROLLED-REPLAY\]/, `${name} requires the controlled replay marker`);
  assert.match(block, /\[AU-3-C3-ZERO-COST-ATTEMPT-APPROVED\]/,
    `${name} requires the accurate joint zero-cost attempt approval marker`);
  assert.doesNotMatch(block, /\[AU-3-C3-ARTIFACT-QUOTA-VERIFIED\]/,
    `${name} must not claim unmeasured national storage capacity is verified`);
}
assert.match(replay, /github\.ref == 'refs\/heads\/codex\/atlas-auto-updater-au3-c3-20261130'/,
  'the replay remains restricted to the approved C3 branch');
assert.match(reservation, /github\.ref == 'refs\/heads\/codex\/atlas-auto-updater-au3-c3-20261130'/,
  'the reservation remains restricted to the approved C3 branch');
assert.match(restore, /needs: c3-national-historical-replay/);
assert.match(restore, /if: always\(\)[^\n]*needs\.c3-national-historical-replay\.result != 'skipped'/,
  'recovery runs after a failed downstream candidate but stays gated when no replay was authorized');
assert.match(restore, /actions\/download-artifact@v4[\s\S]*?artifact-ids: \$\{\{ steps\.artifacts\.outputs\.b0_id \}\}/);
assert.match(restore, /artifact-ids: \$\{\{ steps\.artifacts\.outputs\.b_id \}\}/);
assert.match(restore, /workflow_run\.get\('head_sha'\)!=sha/);
assert.match(restore, /row\.get\('expired'\) is not False/);
assert.match(restore, /re\.fullmatch\(r'sha256:\[a-f0-9\]\{64\}'/);
assert.match(restore, /B0_PRE_NPTG --expected-run-id/);
assert.match(restore, /B_NATIONAL_PREPARED --expected-run-id/);
assert.match(restore, /15189771956/);
assert.match(restore, /15191935225/);
assert.match(restore, /runAttempt/);
assert.match(restore, /no B artifact was retained/,
  'missing B is reported without preventing B0 restore verification');

const createB0 = candidate.indexOf('      - name: Create and verify the durable pre-materialization B0 checkpoint\n');
const uploadB0 = candidate.indexOf('      - uses: actions/upload-artifact@v4\n        if: success() && inputs.mode == \'compose\' && steps.preflight-authorization.outputs.au3_run_id != \'\'\n        id: upload-b0');
const verifyB0 = candidate.indexOf('      - name: Verify B0 artifact identity in GitHub before downstream processing\n');
const materialize = candidate.indexOf('      - name: Materialize an isolated NPTG review dataset from prepared locality shards\n');
assert.ok(createB0 >= 0 && createB0 < uploadB0 && uploadB0 < verifyB0 && verifyB0 < materialize,
  'B0 is created, uploaded only after successful creation, verified locally and in GitHub, then downstream work starts');
assert.doesNotMatch(candidate.slice(uploadB0, verifyB0), /if: always\(\)/,
  'a partial failed B0 is never uploaded as a purported recovery checkpoint');

assert.match(restore, /permissions:\n      actions: read\n      contents: read/);
assert.doesNotMatch(restore, /actions: write|contents: write|pages: write/);
assert.doesNotMatch(restore, /upload-artifact@v4/,
  'independent national restore emits evidence in the run summary without another retained copy');

console.log('AU-3-C3 national recovery workflow contract suite passed.');

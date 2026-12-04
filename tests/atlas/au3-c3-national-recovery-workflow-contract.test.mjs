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
assert.match(restore, /expected_commit_sha=sha/);
assert.match(restore, /expected_attempt=os\.environ\['GH_RUN_ATTEMPT'\]/);
assert.match(restore, /from artifact_identity import verify_artifact_identity/,
  'independent restore validates archive identity with the shared digest normalizer');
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
const uploadB = candidate.indexOf('      - name: Upload immutable national preparation checkpoint\n');
const verifyB = candidate.indexOf('      - name: Verify B artifact identity in GitHub before downstream operations\n');
const capacityAfterB = candidate.indexOf('      - name: Measure and preserve partial Bus, TNDS and NPTG capacity before iBus\n');
assert.ok(uploadB >= 0 && uploadB < verifyB && verifyB < capacityAfterB,
  'B is checked against GitHub API identity before downstream capacity and iBus operations');

assert.match(restore, /permissions:\n      actions: read\n      contents: read/);
assert.doesNotMatch(restore, /actions: write|contents: write|pages: write/);
assert.doesNotMatch(restore, /upload-artifact@v4/,
  'independent national restore emits evidence in the run summary without another retained copy');

const integration = jobs.find((block) => block.startsWith('  c4-artifact-identity-integration:\n'));
const integrationRestore = jobs.find((block) => block.startsWith('  c4-artifact-identity-restore:\n'));
const c4Reservation = jobs.find((block) => block.startsWith('  c4-replacement-reservation:\n'));
const c4Replay = jobs.find((block) => block.startsWith('  c4-national-historical-replay:\n'));
const c4Restore = jobs.find((block) => block.startsWith('  c4-national-independent-restore:\n'));
for (const [name, block] of [['integration', integration], ['integration restore', integrationRestore],
  ['replacement reservation', c4Reservation], ['replacement replay', c4Replay], ['replacement restore', c4Restore]]) {
  assert.ok(block, `C4 ${name} is explicit`);
}
assert.match(integration, /\[AU-3-C4-RESERVATION-INTEGRATION\]/);
assert.match(integration, /actions\/upload-artifact@v4[\s\S]*?atlas-au3-c4-probe-reservation-/);
assert.match(integration, /from artifact_identity import verify_artifact_identity/);
assert.doesNotMatch(integration, /atlas-au3-c3-national-replay-reservation/,
  'the bounded integration probe never consumes or reuses the C3 reservation name');
assert.match(integration, /export GITHUB_WORKFLOW_ID=.*gh api[\s\S]*?au3_c3_b0_rehearsal\.py create/,
  'the workflow identity is exported in the same step that creates the rehearsal checkpoint');
assert.ok(integration.indexOf('materialize_nptg_review_candidate.mjs') < integration.indexOf('au3_c3_b0_rehearsal.py promote'),
  'the synthetic B checkpoint is promoted only after NPTG is materialized from B0');
assert.ok(integration.indexOf('au3-c4-b0-artifact') < integration.indexOf('materialize_nptg_review_candidate.mjs'),
  'the immutable B0 upload copy is preserved before NPTG materialization mutates the working copy');
assert.match(integrationRestore, /artifact-ids: \$\{\{ needs\.c4-artifact-identity-integration\.outputs\.b0_id \}\}/);
assert.match(integrationRestore, /consumesAuthorization':False/);
assert.match(integrationRestore, /find "\$B0_ARTIFACT_ROOT" -type f -name checkpoint-manifest\.json/);
assert.match(integrationRestore, /find "\$RESERVATION_ROOT" -type f -name au3-c4-probe-reservation\.json/);
assert.match(integration, /name: atlas-au3-c4-probe-b0-[\s\S]*?content[\s\S]*?checkpoint-manifest\.json/);
assert.match(integration, /name: atlas-au3-c4-probe-b-[\s\S]*?content[\s\S]*?checkpoint-manifest\.json/);
assert.match(c4Reservation, /atlas-au3-c4-single-replacement-reservation/);
assert.match(c4Reservation, /create_au3_c4_reservation\.py --mode national/);
assert.match(c4Reservation, /\[AU-3-C4-NATIONAL-COMPLETION-APPROVED\]/);
assert.match(c4Reservation, /c4-previous-national-attempt-run\.json/);
assert.match(c4Reservation, /c4-rest-rehearsal-run\.json/);
assert.match(c4Reservation, /c4-recovered-attempt-artifact\.json/);
assert.doesNotMatch(c4Reservation, /actions\/upload-artifact|actions\/download-artifact/,
  'national admission does not create a second reservation archive or depend on immediate re-download');
const restAdmission = jobs.find((block) => block.startsWith('  c4-rest-admission-rehearsal:\n'));
assert.ok(restAdmission, 'the exact historical artifact has a separate non-consuming REST admission rehearsal');
assert.match(restAdmission, /15825491457/);
assert.match(restAdmission, /sha256sum/);
assert.match(restAdmission, /unzip -tq/);
assert.match(restAdmission, /-lt 4/);
assert.match(restAdmission, /national preparation/);
assert.doesNotMatch(restAdmission, /actions: write|contents: write|upload-artifact@v4/);
assert.match(c4Replay, /needs: \[.*c4-replacement-reservation\]/);
assert.match(c4Replay, /\[AU-3-C4-NATIONAL-COMPLETION-APPROVED\]/);
assert.match(c4Restore, /artifact-ids: \$\{\{ steps\.artifacts\.outputs\.b0_id \}\}/);
assert.match(c4Restore, /find "\$B0_ARTIFACT_ROOT" -type f -name checkpoint-manifest\.json/);
assert.doesNotMatch(c4Restore, /RESERVATION_ID|RESERVATION_ROOT|c4-replacement-reservation\.json/);
assert.match(c4Restore, /B0_PRE_NPTG --expected-run-id/);

console.log('AU-3-C3 national recovery workflow contract suite passed.');

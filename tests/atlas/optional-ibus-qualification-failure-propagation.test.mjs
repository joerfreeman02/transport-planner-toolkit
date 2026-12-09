import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const helper = path.join(root, 'tools/atlas-review/aggregate-optional-ibus-gates.mjs');
const temporary = await mkdtemp(path.join(os.tmpdir(), 'atlas-qualification-aggregate-'));
const gateNames = ['CANDIDATE_ASSESSMENT_DATE', 'CANDIDATE_BROWSER', 'RUN75_PRODUCT_AUDIT', 'RUN75_REGRESSION', 'CANDIDATE_RUNTIME', 'BUS_PYTHON_TESTS', 'REVIEW_PYTHON_TESTS', 'CHECKPOINT_RECOVERY'];
try {
  const allSuccessPath = path.join(temporary, 'all-success.txt');
  const allSuccess = spawnSync(process.execPath, [helper], { cwd: root, encoding: 'utf8', env: { ...process.env, ATLAS_GATE_OUTCOMES_PATH: allSuccessPath, ...Object.fromEntries(gateNames.map(name => [name, 'success'])) } });
  assert.equal(allSuccess.status, 0, allSuccess.stderr);
  assert.equal((await readFile(allSuccessPath, 'utf8')).split(/\r?\n/).filter(Boolean).length, 8);

  const failurePath = path.join(temporary, 'one-failure.txt');
  const oneFailure = spawnSync(process.execPath, [helper], { cwd: root, encoding: 'utf8', env: { ...process.env, ATLAS_GATE_OUTCOMES_PATH: failurePath, ...Object.fromEntries(gateNames.map(name => [name, 'success'])), CANDIDATE_BROWSER: 'failure' } });
  assert.equal(oneFailure.status, 1, 'one failed mandatory gate must fail aggregate qualification');
  assert.match(await readFile(failurePath, 'utf8'), /^candidateAssessmentDate=success\ncandidateBrowser=failure$/m);
  console.log('PASS mandatory qualification aggregator: all-success passes; one failed independent gate is retained and fails the aggregate.');
} finally {
  await rm(temporary, { recursive: true, force: true });
}

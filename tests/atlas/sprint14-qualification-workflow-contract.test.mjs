import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const workflow = await fs.readFile(new URL('../../.github/workflows/atlas-sprint14-release-qualification.yml', import.meta.url), 'utf8');
const pushWorkflow = await fs.readFile(new URL('../../.github/workflows/atlas-au3-c3-validation.yml', import.meta.url), 'utf8');
const dispatcher = await fs.readFile(new URL('../../.github/workflows/atlas-sprint13-release-qualification.yml', import.meta.url), 'utf8');

assert.match(workflow, /workflow_dispatch:[\s\S]*?authorize_sprint14:[\s\S]*?default:\s*false/);
assert.match(workflow, /workflow_call:[\s\S]*?authorize_sprint14:[\s\S]*?type:\s*boolean/);
assert.match(dispatcher, /authorize_sprint14:[\s\S]*?default:\s*false/);
assert.match(dispatcher, /sprint14_retained_qualification:[\s\S]*?inputs\.authorize_sprint14 == true[\s\S]*?inputs\.authorize_sprint13 != true[\s\S]*?uses: \.\/\.github\/workflows\/atlas-sprint14-release-qualification\.yml/);
assert.match(workflow, /github\.ref == 'refs\/heads\/codex\/atlas-auto-updater-au3-c3-20261130'[\s\S]*?inputs\.authorize_sprint14 == true[\s\S]*?github\.run_attempt == 1/);
assert.match(workflow, /atlas-sprint14-attempt-reservation-/);
assert.match(workflow, /maximumHostedAttempts':2/);
assert.match(workflow, /freshNationalAcquisitionCount':0/);
assert.match(workflow, /atlas-au3-c1-national-prepared-48523279592/);
assert.match(workflow, /16408184118/);
assert.match(workflow, /7fa046e12e24e78af394f9e32ff25e249eb09bf9f71d3ab711edcc3cf605baa7/);
assert.match(workflow, /atlas-bus-beta-review-candidate-39430415441/);
assert.match(workflow, /ATLAS_TFL_REPLAY_CAPTURE: \$\{\{ github\.workspace \}\}\/tests\/atlas\/fixtures\/tfl-replay\/tfl-replay-c2\.json\.gz/);
assert.match(workflow, /for scenario in waltham pipers chingford/);
assert.match(workflow, /service-shard-balanced-v1/);
assert.match(workflow, /sprint14-region-capacity\.json/);
assert.match(workflow, /sprint14-lossless-assessment\.json/);
assert.match(workflow, /gzip\.compress\(raw,compresslevel=9,mtime=0\)/);
assert.match(workflow, /id: source_lineage[\s\S]*?load_and_verify\(Path\(os\.environ\['PRIMARY_ROOT'\]\)\)[\s\S]*?load_and_verify_tnds_snapshot\(Path\(os\.environ\['TNDS_ROOT'\]\)\)/);
assert.match(workflow, /--run-id "\$\{\{ steps\.source_lineage\.outputs\.run_id \}\}"[\s\S]*?--commit-sha "\$\{\{ steps\.source_lineage\.outputs\.commit_sha \}\}"/);
assert.match(workflow, /sprint14-embedded-source-lineage\.json/);
assert.match(workflow, /\('CAPACITY','IDENTITY','PRIMARY','TNDS','LINEAGE','EXTRACTION'\)/);
assert.match(workflow, /if: always\(\) && needs\.preflight\.result == 'success'/);
const candidateStart = workflow.indexOf('  candidate:\n');
const candidateEnd = workflow.indexOf('\n  run75:\n', candidateStart);
const candidateSection = workflow.slice(candidateStart, candidateEnd);
const candidateJobEnv = candidateSection.match(/    env:\n([\s\S]*?)    steps:/)?.[1] ?? '';
assert.ok(candidateJobEnv, 'candidate job environment block must exist');
assert.doesNotMatch(candidateJobEnv, /\$\{\{\s*runner\./, 'runner context is unavailable in job-level env; use runner-provided RUNNER_TEMP');
for (const job of ['candidate', 'run75', 'source_evidence', 'contracts', 'publication_infrastructure']) {
  const start = workflow.indexOf(`  ${job}:\n`);
  const next = workflow.slice(start + 4).match(/\n  [a-z_]+:\n/);
  const end = next ? start + 4 + next.index : -1;
  const section = workflow.slice(start, end < 0 ? undefined : end);
  assert.match(section, /needs: preflight/);
  assert.match(section, /if: always\(\) && needs\.preflight\.result == 'success'/);
}
const contractsStart = workflow.indexOf('  contracts:\n');
const contractsEnd = workflow.indexOf('\n  publication_infrastructure:\n', contractsStart);
assert.match(workflow.slice(contractsStart, contractsEnd), /uses: actions\/checkout@v4[\s\S]*?fetch-depth: 0/, 'Python workflow contract tests need full history for parent-commit and origin/main checks');
assert.doesNotMatch(workflow, /download-source-from-operator|acquire-national-source|build-tfl-ibus-operator-index|--all-service-lines|publish-snapshot|activate-bank|deploy-pages|environment:\s*production/);
for (const job of ['provisioned-storage-preflight', 'exact-sha-regression', 'pinned-historical-source-integrity']) {
  const start = pushWorkflow.indexOf(`  ${job}:\n`);
  const next = pushWorkflow.slice(start + 4).match(/\n  [a-zA-Z0-9_-]+:\n/);
  const section = pushWorkflow.slice(start, next ? start + 4 + next.index : undefined);
  assert.match(section, /\[ATLAS-SPRINT14-MANUAL-QUALIFICATION\]/, `${job} must not launch redundantly for a manually qualified Sprint 14 push`);
}
for (const block of workflow.split(/(?=^      - name:)/m)) {
  if (/\| tee /.test(block)) assert.match(block, /set -euo pipefail/, 'workflow tee pipelines must preserve command failure');
}

console.log('PASS Sprint 14 workflow contract: two-attempt reservation, zero acquisition, exact retained identities, independent review lanes, shard capacity measurement and no production execution.');

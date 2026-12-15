import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workflowPath = '.github/workflows/atlas-bus-production-qualification.yml';
const workflow = fs.readFileSync(path.join(root, workflowPath), 'utf8');

assert.match(workflow, /^on:\s*\n\s+workflow_dispatch:/m, 'qualification route is manual only');
assert.doesNotMatch(workflow, /^\s+(?:push|schedule):/m, 'qualification route has no push or scheduled trigger');
assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
assert.match(workflow, /inputs\.qualification_only == true/);
assert.match(workflow, /github\.run_attempt == 1/);
assert.match(workflow, /runs-on: ubuntu-24\.04/, 'locked Playwright 1.58.2 uses a supported Ubuntu runner image');
assert.match(workflow, /permissions:\s*\n\s+actions: read\s*\n\s+contents: read/m);
assert.doesNotMatch(workflow, /pages:\s*write|id-token:\s*write|contents:\s*write|actions:\s*write/);
assert.doesNotMatch(workflow, /ATLAS_REFERENCE_DATA_TOKEN|ATLAS_BUS_DATA_REPOSITORY|ATLAS_TNDS_BANKS_JSON|deploy-pages|publish-bank\.mjs|publish-snapshot\.mjs|git push/i);
assert.match(workflow, /persist-credentials: false/);
assert.match(workflow, /refresh_bus_data\.py .*--prepared-schema v2/);
assert.match(workflow, /python -m unittest test_finalize_candidate_eligibility test_verify_github_candidate_evidence test_create_qualification_checkpoint/);
assert.match(workflow, /pnpm install --frozen-lockfile[\s\S]*pnpm exec playwright install --with-deps chromium/,
  'the pinned Playwright dependency and browser are installed before the suite uses them');
assert.match(workflow, /validate_candidate\.py .*--report/);
assert.match(workflow, /name: Run deterministic ATLAS checks/);
assert.match(workflow, /set -euo pipefail[\s\S]*node tests\/atlas\/run-all\.mjs 2>&1 \| tee qualification-evidence\/deterministic-atlas-suite\.log[\s\S]*grep -Fqx 'ATLAS Alpha\.15 deterministic suite passed\.'/,
  'deterministic run captures tee output without hiding Node failure and requires the exact completion marker');
assert.match(workflow, /verify_github_candidate_evidence\.py/);
assert.match(workflow, /--workflow-path \.github\/workflows\/atlas-bus-production-qualification\.yml/);
assert.match(workflow, /measure-both-banks\.mjs/);
assert.match(workflow, /qualification-five-root-banks\.json/);
assert.match(workflow, /verify-qualification-roots\.mjs/);
assert.match(workflow, /finalize_candidate_eligibility\.py/);
assert.match(workflow, /create_qualification_checkpoint\.py/);
assert.match(workflow, /SPRINT18_APPLICATION_COMMIT_SHA: [a-f0-9]{40}/);
assert.match(workflow, /s2c3-real-candidate-runtime-audit\.mjs/);
assert.match(workflow, /--application-commit-sha/);
assert.match(workflow, /restore_qualification_checkpoint\.py/);
assert.match(workflow, /sprint18-restored-checkpoint-audit\.json/);
const finalizerBlock = workflow.match(/name: Finalize candidate technical eligibility[\s\S]*?\n\s+      - name:/)?.[0] ?? '';
assert.match(finalizerBlock, /python tools\/atlas-bus-data\/finalize_candidate_eligibility\.py \\\n\s+--site-root pages-site \\\n\s+--validation-report qualification-evidence\/candidate-validation\.json \\\n\s+--run-evidence qualification-evidence\/github-run-evidence\.json \\\n\s+--measurement qualification-evidence\/capacity-primary-bank\.json \\\n\s+--alternate-measurement qualification-evidence\/capacity-alternate-bank\.json \\\n\s+--mode production > qualification-evidence\/eligibility-evidence\.json/,
  'the finalizer receives every required argument in one executable Bash command and writes its evidence');
assert.match(workflow, /actions\/upload-artifact@v4/);
assert.ok(workflow.indexOf('verify-qualification-roots.mjs') < workflow.indexOf('refresh_bus_data.py'), 'publication infrastructure must be checked before national acquisition');
assert.ok(workflow.indexOf('refresh_bus_data.py') < workflow.indexOf('validate_candidate.py'), 'acquisition precedes structural validation');
assert.ok(workflow.indexOf('validate_candidate.py') < workflow.indexOf('name: Run deterministic ATLAS checks'), 'candidate validation precedes deterministic testing');
assert.ok(workflow.indexOf('name: Run deterministic ATLAS checks') < workflow.indexOf('finalize_candidate_eligibility.py'), 'eligibility finalization waits for the deterministic suite');
assert.ok(workflow.indexOf('create_qualification_checkpoint.py') < workflow.indexOf('actions/upload-artifact@v4'), 'the candidate and checkpoint evidence are retained together');

const branch = 'codex/atlas-s18-safe-main-qualification';
const workflowDirectory = path.join(root, '.github/workflows');
for (const name of fs.readdirSync(workflowDirectory).filter(item => item.endsWith('.yml') || item.endsWith('.yaml'))) {
  const source = fs.readFileSync(path.join(workflowDirectory, name), 'utf8');
  const pushSections = [...source.matchAll(/^  push:\s*\n((?:^(?!  \S).*$|^    .*\n)*)/gm)].map(match => match[1]);
  for (const section of pushSections) {
    const branchFilters = [...section.matchAll(/^\s+-\s+['"]?([^'"\s]+)['"]?\s*$/gm)].map(match => match[1]);
    assert.ok(!branchFilters.some(filter => filter === branch || filter === '*' || filter === '**' || filter.includes('*')),
      `${name} must not start a hosted run when the isolated review branch is pushed`);
  }
}

const refresh = fs.readFileSync(path.join(workflowDirectory, 'atlas-bus-data-refresh.yml'), 'utf8');
assert.match(refresh, /^  schedule:/m, 'the existing weekly production refresh schedule remains present');
assert.doesNotMatch(refresh, /^  push:/m, 'the production refresh workflow has no push trigger');
assert.match(refresh, /pages: write/);
assert.match(refresh, /ATLAS_REFERENCE_DATA_TOKEN/);

for (const helper of ['create_qualification_checkpoint.py', 'finalize_candidate_eligibility.py', 'verify_github_candidate_evidence.py']) {
  assert.ok(fs.existsSync(path.join(root, 'tools/atlas-bus-data', helper)), `${helper} is present`);
}
console.log('Main production qualification workflow contract passed.');

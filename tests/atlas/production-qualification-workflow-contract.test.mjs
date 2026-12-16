import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workflowPath = '.github/workflows/atlas-bus-production-qualification.yml';
const workflow = fs.readFileSync(path.join(root, workflowPath), 'utf8').replace(/\r\n/g, '\n');
const workflowStep = (name) => {
  const start = workflow.indexOf(`- name: ${name}`);
  assert.notEqual(start, -1, `workflow contains ${name}`);
  const next = workflow.indexOf('\n      - name:', start + 1);
  return workflow.slice(start, next === -1 ? workflow.length : next);
};

assert.match(workflow, /^on:\s*\n\s+workflow_dispatch:/m, 'qualification route is manual only');
assert.doesNotMatch(workflow, /^\s+(?:push|schedule):/m, 'qualification route has no push or scheduled trigger');
assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
assert.match(workflow, /inputs\.qualification_only == true/);
assert.match(workflow, /github\.run_attempt == 1/);
assert.match(workflow, /runs-on: ubuntu-24\.04/, 'locked Playwright 1.58.2 uses a supported Ubuntu runner image');
assert.match(workflow, /python-version: '3\.12'/, 'the qualification Python interpreter is pinned to a supported stable minor');
assert.match(workflow, /Launch the installed Chromium before source acquisition[\s\S]*chromium\.launch\(\{ headless: true \}\)/,
  'the workflow proves the installed browser can launch and execute a page before acquisition');
assert.match(workflow, /MemAvailable bytes before acquisition/);
assert.match(workflow, /minimum_memory_bytes=\$\(\(8 \* 1024 \* 1024 \* 1024\)\)/,
  'national source acquisition is gated on measured runner memory headroom');
assert.match(workflow, /permissions:\s*\n\s+actions: read\s*\n\s+contents: read/m);
assert.doesNotMatch(workflow, /pages:\s*write|id-token:\s*write|contents:\s*write|actions:\s*write/);
assert.doesNotMatch(workflow, /ATLAS_REFERENCE_DATA_TOKEN|ATLAS_BUS_DATA_REPOSITORY|ATLAS_TNDS_BANKS_JSON|deploy-pages|publish-bank\.mjs|publish-snapshot\.mjs|git push/i);
assert.match(workflow, /persist-credentials: false/);
assert.match(workflow, /resume_source_run_id:/);
assert.match(workflowStep('Acquire or resume verified primary raw source checkpoint'), /if: inputs\.resume_source_run_id == ''/,
  'recovery must never reacquire primary sources');
assert.match(workflowStep('Acquire or resume verified quarantined TNDS raw checkpoint'), /if: inputs\.resume_source_run_id == ''/,
  'recovery must never reacquire TNDS sources');
assert.match(workflowStep('Run metadata-only TNDS authentication and archive gate'), /if: inputs\.resume_source_run_id == ''/);
assert.match(workflow, /if not valid\(primary\) or not valid\(tnds\):/);
assert.match(workflowStep('Preserve primary source checkpoint before preparation'), /if: always\(\) && steps\.primary-acquire\.outcome != 'skipped'/);
assert.match(workflowStep('Preserve raw TNDS checkpoint before extraction or preparation'), /if: always\(\) && steps\.tnds-acquire\.outcome != 'skipped'/);
assert.match(workflowStep('Preserve primary source checkpoint before preparation'), /include-hidden-files: true/,
  'primary source checkpoint upload retains hidden per-source partial downloads for safe resume');
assert.match(workflowStep('Preserve raw TNDS checkpoint before extraction or preparation'), /include-hidden-files: true/,
  'TNDS source checkpoint upload retains hidden per-region partial downloads for safe resume');
assert.match(workflow, /test ! -e pages-site\s+mkdir -p pages-site qualification-evidence/,
  'workspace reset preserves logs written by preliminary tests');
assert.doesNotMatch(workflow, /rm -rf pages-site qualification-evidence/);
assert.match(workflow, /rsync -a --exclude='\.git'[\s\S]*install -D -m 0644 application-under-test\/atlas\/config\/atlas-release\.json pages-site\/atlas\/config\/atlas-release\.json\s+cmp application-under-test\/atlas\/config\/atlas-release\.json pages-site\/atlas\/config\/atlas-release\.json[\s\S]*name: Verify all five-root bank identities/,
  'the isolated data candidate uses the release identity from the exact application-under-test checkout');
assert.match(workflow, /source_snapshot\.py --acquire --output source-snapshot/);
assert.match(workflow, /tnds_trust_diagnostic\.py --acquire-only/);
assert.match(workflow, /Preserve primary source checkpoint before preparation[\s\S]*retention-days: 1/);
assert.match(workflow, /Preserve raw TNDS checkpoint before extraction or preparation[\s\S]*retention-days: 1/);
assert.match(workflow, /source_snapshot\.py --verify source-snapshot --expected-source-count 11/);
assert.match(workflow, /Bind both raw snapshots to exact repository and candidate provenance/);
assert.match(workflow, /refresh_bus_data\.py[\s\S]*--prepared-schema v2 --acquisition-disabled --require-fresh-sources[\s\S]*--source-snapshot source-snapshot[\s\S]*--tnds-source-snapshot/);
assert.match(workflowStep('Prepare complete production-schema candidate from verified snapshots'), /--snapshot-week/,
  'retained-source qualification uses the source snapshot week so pre-holiday services are retained');
assert.doesNotMatch(workflow, /refresh_bus_data\.py .*TNDS_USERNAME|refresh_bus_data\.py .*--prepared-schema v2$/m,
  'preparation consumes retained verified source snapshots instead of mixing acquisition and preparation');
assert.match(workflow, /python -m unittest test_finalize_candidate_eligibility test_verify_github_candidate_evidence test_create_qualification_checkpoint/);
assert.match(workflow, /Run the complete national preparation and eligibility Python suite[\s\S]*python -m unittest discover -s tools\/atlas-bus-data -p 'test_\*\.py' -v[\s\S]*grep -Fqx 'OK'/,
  'the exact qualification candidate runs the complete Python suite and requires unittest success before acquisition');
assert.match(workflow, /ATLAS_NATIONAL_V2_TEST_TMP: \$\{\{ runner\.temp \}\}\/atlas-national-v2-main-test[\s\S]*ATLAS_V2_DIAGNOSTIC_TMP: \$\{\{ runner\.temp \}\}\/atlas-v2-diagnostic-main-test/,
  'the main-candidate Python suite receives isolated, short-lived fixture roots');
assert.match(workflow, /Run the exact Sprint 18 application national preparation Python suite[\s\S]*working-directory: application-under-test[\s\S]*python -m unittest discover -s tools\/atlas-bus-data -p 'test_\*\.py' -v[\s\S]*grep -Fqx 'OK'/,
  'the exact Sprint 18 application source/data implementation runs its complete Python suite before acquisition');
assert.match(workflow, /git worktree add --detach application-under-test "\$SPRINT18_APPLICATION_COMMIT_SHA"[\s\S]*git -C application-under-test rev-parse HEAD/,
  'the exact application candidate uses shared full-history objects and refs without a second checkout');
assert.match(workflow, /cmp package\.json application-under-test\/package\.json[\s\S]*cmp pnpm-lock\.yaml application-under-test\/pnpm-lock\.yaml/,
  'the shared dependency tree is used only after pinned dependency manifests match');
assert.equal((workflow.match(/^\s*uses: actions\/checkout@v4/gm) ?? []).length, 4,
  'each isolated runner checks out the exact qualification commit');
assert.equal((workflow.match(/^\s*pnpm install --frozen-lockfile/gm) ?? []).length, 3,
  'historical, lifecycle and recovery runners install their own locked dependencies');
assert.match(workflow, /needs: historical-regression[\s\S]*name: Restore protected historical application regression evidence/,
  'the protected Run 75 suite completes independently before national qualification');
assert.match(workflowStep('Run final Sprint 18 application and runtime regression suite'),
  /ATLAS_TEST_BUS_DATA_ROOT=.*retained-run75[\s\S]*ATLAS_TEST_BUS_TNDS_DATA_ROOT=.*retained-run75/,
  'both historical data roots are explicitly mounted for the protected suite');
assert.match(workflowStep('Authenticate immutable Run 75 artifact'), /restore_authenticated_qualification_artifact\.py --download-kind run75/);
assert.doesNotMatch(workflow, /restore_retained_qualification_artifact\.sh/, 'all restore routes use the executable authenticated Python downloader');
assert.match(workflowStep('Authenticate and restore the reviewed prepared national candidate'),
  /verify_retained_qualification\.py authenticate[\s\S]*restore_authenticated_qualification_artifact\.py --download-kind prepared/,
  'resumption authenticates the original producer before restoring the prepared candidate');
assert.match(workflow, /lifecycle-qualification:[\s\S]*needs: production-qualification[\s\S]*checkpoint-qualification:[\s\S]*needs: lifecycle-qualification/,
  'national preparation, lifecycle and checkpoint restoration use separate ordered runners');
assert.match(workflowStep('Check out exact application and independent rollback artifact'), /git worktree add --detach application-rollback-under-test "\$SPRINT18_ROLLBACK_COMMIT_SHA"/);
assert.match(workflowStep('Rehearse independent application and national data activation and rollback'), /sprint18-national-lifecycle\.mjs/);
assert.match(workflowStep('Require disk headroom for isolated lifecycle copies'), /required_bytes=\$\(\(2 \* candidate_bytes/);
assert.match(workflowStep('Require disk headroom for checkpoint recovery'), /required_bytes=\$\(\(2 \* candidate_bytes/);
assert.match(workflowStep('Retain checkpoint and lifecycle evidence for independent restore job'), /atlas-checkpoint-input/);
assert.match(workflowStep('Restore exact checkpoint and final status overlay'), /atlas-checkpoint-input/);
assert.match(workflow, /name: Run the exact Sprint 18 application national preparation Python suite[\s\S]*mkdir -p \.\.\/qualification-evidence[\s\S]*tee \.\.\/qualification-evidence\/sprint18-python-national-suite\.log/,
  'the application suite creates its evidence directory before tee writes the complete test log');
assert.match(workflow, /name: Check out exact main candidate without persisted credentials[\s\S]*ref: \$\{\{ github\.sha \}\}[\s\S]*fetch-depth: 0[\s\S]*persist-credentials: false/,
  'the main candidate checkout includes complete retained-checkpoint ancestry and origin/main for Git-backed tests');
assert.match(workflow, /ATLAS_NATIONAL_V2_TEST_TMP: \$\{\{ runner\.temp \}\}\/atlas-national-v2-app-test[\s\S]*ATLAS_V2_DIAGNOSTIC_TMP: \$\{\{ runner\.temp \}\}\/atlas-v2-diagnostic-app-test/,
  'the exact application Python suite also uses isolated fixture roots');
assert.match(workflow, /pnpm install --frozen-lockfile[\s\S]*pnpm exec playwright install --with-deps chromium/,
  'the pinned Playwright dependency and browser are installed before the suite uses them');
assert.match(workflow, /name: Verify exact Sprint 18 application identity[\s\S]*require\.resolve\('playwright'\)/,
  'the pinned application worktree resolves the shared Playwright dependency');
assert.match(workflow, /validate_candidate\.py .*--report/);
assert.match(workflow, /name: Run deterministic ATLAS checks/);
assert.match(workflow, /name: Rehearse publication preparation against the exact Sprint 18 loader[\s\S]*sprint18-preparation-loader-contract\.test\.mjs/,
  'actual publication preparation and the pinned application loader must agree before national acquisition');
assert.match(workflowStep('Run deterministic ATLAS checks'), /set -euo pipefail[\s\S]*log=qualification-evidence\/deterministic-atlas-suite\.log[\s\S]*log=qualification-evidence\/current-deterministic-atlas-suite\.log[\s\S]*node tests\/atlas\/run-all\.mjs 2>&1 \| tee "\$log"[\s\S]*grep -Fqx 'ATLAS Alpha\.15 deterministic suite passed\.' "\$log"/,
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
assert.match(workflow, /name: Exercise the final application through the isolated runtime and normal UI[\s\S]*sprint18-runtime-product-browser\.mjs[\s\S]*sprint18-app-candidate-runtime-audit\.json/,
  'the exact application must assess the prepared candidate through its isolated runtime loader and normal UI before checkpoint creation');
assert.match(workflow, /name: Re-run the normal UI from the restored qualification checkpoint[\s\S]*sprint18-runtime-product-browser\.mjs[\s\S]*restored-candidate-site/,
  'the restored checkpoint must pass a second normal-UI runtime/export replay');
assert.match(workflow, /--application-commit-sha/);
assert.match(workflow, /restore_qualification_checkpoint\.py/);
assert.match(workflow, /sprint18-restored-checkpoint-audit\.json/);
const finalizerBlock = workflow.match(/name: Finalize candidate technical eligibility[\s\S]*?\n\s+      - name:/)?.[0] ?? '';
assert.match(finalizerBlock, /python tools\/atlas-bus-data\/finalize_candidate_eligibility\.py \\\n\s+--site-root pages-site \\\n\s+--validation-report qualification-evidence\/candidate-validation\.json \\\n\s+--run-evidence qualification-evidence\/github-run-evidence\.json \\\n\s+--measurement qualification-evidence\/capacity-primary-bank\.json \\\n\s+--alternate-measurement qualification-evidence\/capacity-alternate-bank\.json \\\n\s+--mode production --require-fresh-sources > qualification-evidence\/eligibility-evidence\.json/,
  'the finalizer receives every required argument in one executable Bash command and writes its evidence');
assert.match(workflow, /actions\/upload-artifact@v4/);
assert.ok(workflow.indexOf('verify-qualification-roots.mjs') < workflow.indexOf('refresh_bus_data.py'), 'publication infrastructure must be checked before national acquisition');
assert.ok(workflow.indexOf('sprint18-preparation-loader-contract.test.mjs') < workflow.indexOf('Acquire or resume verified primary raw source checkpoint'), 'loader compatibility rehearsal must precede the one authorized national acquisition');
assert.ok(workflow.indexOf('Run the complete national preparation and eligibility Python suite') < workflow.indexOf('Acquire or resume verified primary raw source checkpoint'), 'all preparation and eligibility Python controls must pass before source acquisition');
assert.ok(workflow.indexOf('Run the exact Sprint 18 application national preparation Python suite') < workflow.indexOf('Acquire or resume verified primary raw source checkpoint'), 'the exact application’s source and preparation controls must pass before acquisition');
assert.ok(workflow.indexOf('refresh_bus_data.py') < workflow.indexOf('validate_candidate.py'), 'acquisition precedes structural validation');
assert.ok(workflow.indexOf('validate_candidate.py') < workflow.indexOf('name: Run deterministic ATLAS checks'), 'candidate validation precedes deterministic testing');
assert.ok(workflow.indexOf('name: Run deterministic ATLAS checks') < workflow.indexOf('finalize_candidate_eligibility.py'), 'eligibility finalization waits for the deterministic suite');
assert.ok(workflow.indexOf('finalize_candidate_eligibility.py') < workflow.indexOf('name: Exercise the final application through the isolated runtime and normal UI'), 'normal runtime qualification uses the exact production eligibility evidence and occurs before checkpoint retention');
assert.ok(workflow.indexOf('name: Exercise the final application through the isolated runtime and normal UI') < workflow.indexOf('create_qualification_checkpoint.py'), 'the normal-UI gate is mandatory before checkpoint creation');
assert.ok(workflow.indexOf('name: Re-run the normal UI from the restored qualification checkpoint') < workflow.indexOf('name: Require safe runner disk headroom before retaining evidence'), 'the restored checkpoint UI gate precedes final evidence retention');
assert.ok(workflow.indexOf('create_qualification_checkpoint.py') < workflow.indexOf('name: Retain candidate status overlay, checkpoint and qualification evidence'), 'the final candidate and checkpoint evidence are retained together after early raw-source checkpoints');
assert.ok(workflow.indexOf('validate_candidate.py') < workflow.indexOf('name: Retain prepared national candidate before downstream qualification'));
assert.ok(workflow.indexOf('name: Retain prepared national candidate before downstream qualification') < workflow.indexOf('name: Run deterministic ATLAS checks'));
assert.match(workflowStep('Prepare isolated candidate workspace'), /load_release_metadata/);
assert.match(workflowStep('Finalize candidate technical eligibility'), /--require-fresh-sources/);
assert.doesNotMatch(workflowStep('Retain candidate status overlay, checkpoint and qualification evidence'), /pages-site\/atlas\/data\s*$/m,
  'the final evidence upload must not duplicate the national payload');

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

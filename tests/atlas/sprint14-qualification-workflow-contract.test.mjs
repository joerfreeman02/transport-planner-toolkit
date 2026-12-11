import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const workflow = await fs.readFile(new URL('../../.github/workflows/atlas-sprint14-release-qualification.yml', import.meta.url), 'utf8');
const pushWorkflow = await fs.readFile(new URL('../../.github/workflows/atlas-au3-c3-validation.yml', import.meta.url), 'utf8');
const dispatcher = await fs.readFile(new URL('../../.github/workflows/atlas-sprint13-release-qualification.yml', import.meta.url), 'utf8');
const sourceLineage = await fs.readFile(new URL('../../tools/atlas-bus-data/source-snapshot-lineage.mjs', import.meta.url), 'utf8');
const attemptPolicy = await fs.readFile(new URL('../../tools/atlas-bus-data/sprint-attempt-policy.mjs', import.meta.url), 'utf8');
const dateQualification = await fs.readFile(new URL('../../tools/atlas-bus-data/assessment-date-qualification.mjs', import.meta.url), 'utf8');
const extractor = await fs.readFile(new URL('../../tools/atlas-review/extract_current_route_source_evidence.py', import.meta.url), 'utf8');

assert.match(workflow, /workflow_dispatch:[\s\S]*?authorize_sprint14:[\s\S]*?default:\s*false/);
assert.match(workflow, /authorize_sprint15:[\s\S]*?default:\s*false/);
assert.match(workflow, /workflow_call:[\s\S]*?authorize_sprint14:[\s\S]*?type:\s*boolean/);
assert.match(workflow, /workflow_call:[\s\S]*?authorize_sprint15:[\s\S]*?default:\s*false/);
assert.match(workflow, /workflow_call:[\s\S]*?secrets:[\s\S]*?ATLAS_REFERENCE_DATA_TOKEN:[\s\S]*?required:\s*false/);
assert.match(dispatcher, /authorize_sprint14:[\s\S]*?default:\s*false/);
assert.match(dispatcher, /sprint14_retained_qualification:[\s\S]*?inputs\.authorize_sprint14 == true[\s\S]*?inputs\.authorize_sprint13 != true[\s\S]*?uses: \.\/\.github\/workflows\/atlas-sprint14-release-qualification\.yml/);
assert.match(dispatcher, /authorize_sprint15:[\s\S]*?default:\s*false/);
assert.match(dispatcher, /sprint15_retained_qualification:[\s\S]*?inputs\.authorize_sprint15 == true[\s\S]*?inputs\.authorize_sprint14 != true[\s\S]*?inputs\.authorize_sprint13 != true[\s\S]*?authorize_sprint15: true/);
assert.match(dispatcher, /sprint15_retained_qualification:[\s\S]*?secrets:[\s\S]*?ATLAS_REFERENCE_DATA_TOKEN: \$\{\{ secrets\.ATLAS_REFERENCE_DATA_TOKEN \}\}/);
assert.match(workflow, /github\.ref == 'refs\/heads\/codex\/atlas-auto-updater-au3-c3-20261130'[\s\S]*?inputs\.authorize_sprint14 == true[\s\S]*?github\.run_attempt == 1/);
assert.match(workflow, /atlas-sprint14-attempt-reservation-/);
assert.match(workflow, /atlas-sprint15-attempt-reservation-/);
assert.match(workflow, /RESERVATION_MAX=1[\s\S]*?RESERVATION_PREFIX=atlas-sprint15-attempt-reservation-/);
assert.match(workflow, /RESERVATION_MAX=2[\s\S]*?RESERVATION_PREFIX=atlas-sprint14-attempt-reservation-/);
assert.match(workflow, /sprint-attempt-policy\.mjs[\s\S]*?sprint15-reservation-policy\.json/);
assert.match(attemptPolicy, /maximumHostedAttempts = sprint15 \? 1 : 2/);
assert.match(workflow, /authorize_sprint15 == true[\s\S]*?github\.run_attempt == 1/);
assert.match(workflow, /github\.event_name == 'workflow_dispatch' \|\| github\.event_name == 'workflow_call'/);
assert.match(workflow, /case "\$GITHUB_EVENT_NAME" in\s+workflow_dispatch\|workflow_call\)/);
assert.doesNotMatch(workflow, /test "\$GITHUB_EVENT_NAME" = 'workflow_dispatch'/, 'the reusable Sprint 15 workflow_call path must not be rejected inside preflight');
assert.match(workflow, /Exactly one Sprint 14 or Sprint 15 authorization must be true/);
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
assert.match(workflow, /source-snapshot-lineage\.mjs[\s\S]*?primary-artifact\.json[\s\S]*?EXPECTED_REPOSITORY_ID/);
assert.match(sourceLineage, /embeddedRunId !== runId \|\| embeddedCommitSha !== commitSha/);
assert.match(sourceLineage, /embeddedRepositoryAndRef: producer\.repository && producer\.ref/);
assert.match(sourceLineage, /runId !== String\(expected\.runId\)[\s\S]*?commitSha !== expected\.commitSha/);
assert.match(workflow, /--run-id "\$\{\{ steps\.source_lineage\.outputs\.run_id \}\}"[\s\S]*?--commit-sha "\$\{\{ steps\.source_lineage\.outputs\.commit_sha \}\}"/);
assert.match(workflow, /--verified-lineage "\$VERIFIED_LINEAGE"/);
assert.match(workflow, /e\.get\('extractionErrors'\)[\s\S]*?current source evidence is missing or incomplete/);
assert.match(workflow, /route657\.get\('historicalReferenceDate'\) != '2026-11-30'[\s\S]*?all\(day in calendar_dates for day in \(e\['assessmentDate'\],'2026-12-14','2026-11-30'\)\)/);
assert.match(extractor, /extraction_errors\["route230"\]/);
assert.match(workflow, /'blockerCode':detail\.get\('blockerCode'\)/);
assert.match(workflow, /'failureReason':reason/);
assert.match(workflow, /ATLAS_SPRINT15_CURRENT_ASSESSMENT_DATE/);
assert.match(workflow, /ATLAS_SPRINT15_DEMO_ASSESSMENT_DATE/);
assert.match(workflow, /ATLAS_OPTIONAL_CANDIDATE_ASSESSMENT_DATE="\$ATLAS_SPRINT15_CURRENT_ASSESSMENT_DATE"[\s\S]*?candidate-runtime\.json/);
assert.match(workflow, /ATLAS_OPTIONAL_CANDIDATE_ASSESSMENT_DATE="\$ATLAS_SPRINT15_DEMO_ASSESSMENT_DATE"[\s\S]*?candidate-runtime-demo\.json/);
assert.match(workflow, /ATLAS_OPTIONAL_CANDIDATE_ASSESSMENT_DATE="\$ATLAS_SPRINT15_DEMO_ASSESSMENT_DATE"[\s\S]*?optional-ibus-review-candidate-browser\.mjs/);
assert.match(dateQualification, /Bus snapshot window/);
assert.match(dateQualification, /prepared TNDS validity/);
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

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const workflow = await readFile(new URL('../../.github/workflows/atlas-sprint13-release-qualification.yml', import.meta.url), 'utf8');
const candidate = await readFile(new URL('../../.github/workflows/atlas-bus-beta-candidate.yml', import.meta.url), 'utf8');
const routeEvidence = await readFile(new URL('../../tools/atlas-review/extract_current_route_source_evidence.py', import.meta.url), 'utf8');

assert.match(workflow, /workflow_dispatch:[\s\S]*?authorize_sprint13:[\s\S]*?default:\s*false/);
assert.match(workflow, /github\.repository == 'joerfreeman02\/transport-planner-toolkit'[\s\S]*?github\.ref == 'refs\/heads\/codex\/atlas-auto-updater-au3-c3-20261130'[\s\S]*?inputs\.authorize_sprint13 == true[\s\S]*?github\.run_attempt == 1/);
const qualificationJobEnv = workflow.match(/  qualification:\r?\n[\s\S]*?    env:\r?\n([\s\S]*?)    steps:/)?.[1] ?? '';
assert.ok(qualificationJobEnv, 'qualification job environment block must exist');
assert.doesNotMatch(qualificationJobEnv, /\$\{\{\s*runner\./, 'the runner context is unavailable in job-level env; use the runner-provided environment variable in steps');
assert.match(workflow, /atlas-sprint13-attempt-reservation-/);
assert.match(workflow, /atlas-sprint13-acquisition-reservation-/);
assert.match(workflow, /attempt_number=\$\(\(count \+ 1\)\)/);
assert.match(workflow, /RAW_SOURCE_ARTIFACTS: \$\{\{ steps\.raw_source_artifacts\.outcome \}\}/);
assert.match(workflow, /keys=\([^\n]*'RAW_SOURCE_ARTIFACTS'[^\n]*\)/, 'the aggregate gate must include the raw source-artifact identity result');
assert.match(workflow, /CANDIDATE_CAPACITY: \$\{\{ steps\.candidate_capacity\.outcome \}\}/);
assert.match(workflow, /candidate_capacity[\s\S]*?configuredBankCapacityPassed[\s\S]*?if not proposed\['allRootsFitSafeLimit'\]/, 'candidate capacity must remain an explicit mandatory gate while later checks continue');
assert.match(workflow, /ATLAS_TFL_REPLAY_CAPTURE: \$\{\{ github\.workspace \}\}\/tests\/atlas\/fixtures\/tfl-replay\/tfl-replay-c2\.json\.gz/);
assert.match(workflow, /SPRINT13_PRIMARY_ROOT="\$RAW_ROOT\/primary"[\s\S]*?export SPRINT13_PRIMARY_ROOT SPRINT13_TNDS_ROOT[\s\S]*?extract_current_route_source_evidence\.py/);
assert.match(workflow, /'freshNationalAcquisitionCount':1 if results\['RAW_SOURCE_ARTIFACTS'\]=='success' else 0/);
assert.match(workflow, /reuse_retained_sources:/);
assert.match(workflow, /source_producer_run_id:/);
assert.match(workflow, /sprint13_source_reuse_authorized:/);
assert.match(workflow, /steps\.raw_source_artifacts\.outcome/);
assert.match(workflow, /inputs\.source_producer_run_id \|\| github\.run_id/);
assert.match(workflow, /maximumHostedAttempts':2/);
assert.match(workflow, /maximumFreshAcquisitions':1/);
assert.match(workflow, /uses: \.\/\.github\/workflows\/atlas-bus-beta-candidate\.yml/);
assert.match(workflow, /intentionally_omit_tfl_ibus: true/);
assert.match(workflow, /Run the actual optional-iBus Browser, source checks, Word, map and A3 workflows/);
assert.match(workflow, /for scenario in waltham pipers chingford/);
assert.match(workflow, /Run the complete immutable Run 75 regression suite in its isolated data lane/);
assert.match(workflow, /ATLAS_TEST_BUS_DATA_ROOT: \$\{\{ runner\.temp \}\}\/sprint13-run75/);
assert.match(workflow, /ATLAS_TEST_BUS_TNDS_DATA_ROOT: \$\{\{ runner\.temp \}\}\/sprint13-run75/);
assert.match(workflow, /EXPECTED_RUN75_ARTIFACT_ID: '12275615359'/);
assert.match(workflow, /EXPECTED_RUN75_DIGEST: 'sha256:5cad24e0a47a4c77a8ec8616d746bf9f538404420fcb9505f297607632e1a471'/);
assert.match(workflow, /expected_attempt='1'/);
assert.match(workflow, /Extract and retain authentic Route 230 TNDS and Route 657 GTFS source evidence/);
assert.match(workflow, /extract_current_route_source_evidence\.py/);
assert.match(workflow, /atlas-data-publication\/au3-readonly-preflight\.mjs/);
assert.match(workflow, /five-root Bank A/);
assert.match(workflow, /atlas-sprint13-qualification-diagnostics-/);
assert.match(workflow, /if: always\(\)[\s\S]*?upload-artifact@v4/);
assert.match(workflow, /steps\.candidate_artifact_identity\.outcome/);
assert.match(workflow, /steps\.raw_source_artifacts\.outcome/);
assert.match(workflow, /steps\.run75_regression\.outcome/);
assert.match(workflow, /failedGates/);
assert.match(workflow, /productionEligible':False/);
assert.match(workflow, /releaseEligible':False/);
assert.doesNotMatch(workflow, /build-tfl-ibus-operator-index|--all-service-lines|activate-bank|publish-snapshot|publish-bank|deploy-pages|environment:\s*production/);
assert.match(candidate, /optional-ibus-candidate\.mjs prepare-fresh/);
assert.match(candidate, /optional-ibus-candidate\.mjs verify-fresh/);
assert.match(candidate, /sprint13_source_reuse_authorized/);
assert.match(candidate, /inputs\.intentionally_omit_tfl_ibus != true/);
assert.equal((candidate.match(/measure-candidate\.mjs --candidate-site candidate-site[\s\S]*?--report-capacity-blockers/g) ?? []).length, 2, 'partial and full candidate measurements must report capacity blockers for downstream adjudication');
assert.match(routeEvidence, /load_and_verify\(primary_root\)/);
assert.match(routeEvidence, /load_and_verify_tnds_snapshot\(tnds_root\)/);
assert.match(routeEvidence, /tnds_route_evidence\(tnds_root, tnds, output_dir\)/);
assert.match(routeEvidence, /bods_evidence\(primary_root, primary, assessment_date\)/);
assert.match(routeEvidence, /raw_commit != expected_commit/);
assert.match(routeEvidence, /if verified_lineage is None:[\s\S]*?producer\.get\("repository"\) != expected_repository[\s\S]*?producer\.get\("ref"\) != expected_ref/);

for (const step of workflow.split(/(?=^      - name:)/m)) {
  if (/^\s+run:/m.test(step) && /\|\s*tee\b/.test(step)) {
    assert.match(step, /set -euo pipefail/, `tee must not mask command failure in ${step.match(/^      - name: (.*)$/m)?.[1] ?? 'unnamed workflow step'}`);
  }
}

console.log('PASS Sprint 13 workflow contract: exact branch authorization, one fresh acquisition reservation, Run 75 lane isolation, current-source extraction, review-only eligibility, and failure-safe diagnostics.');

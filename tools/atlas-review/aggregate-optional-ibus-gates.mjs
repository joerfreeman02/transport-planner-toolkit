import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const gateNames = [
  ['candidateAssessmentDate', 'CANDIDATE_ASSESSMENT_DATE'],
  ['candidateBrowser', 'CANDIDATE_BROWSER'],
  ['run75ProductAudit', 'RUN75_PRODUCT_AUDIT'],
  ['run75Regression', 'RUN75_REGRESSION'],
  ['candidateRuntime', 'CANDIDATE_RUNTIME'],
  ['busPythonTests', 'BUS_PYTHON_TESTS'],
  ['reviewPythonTests', 'REVIEW_PYTHON_TESTS'],
  ['checkpointRecovery', 'CHECKPOINT_RECOVERY'],
  ['sourceEvidence', 'SOURCE_EVIDENCE']
];
const outcomePath = process.env.ATLAS_GATE_OUTCOMES_PATH;
if (!outcomePath) throw new Error('ATLAS_GATE_OUTCOMES_PATH is required.');
const outcomes = gateNames.map(([label, envName]) => [label, process.env[envName] || 'missing']);
const report = `${outcomes.map(([label, outcome]) => `${label}=${outcome}`).join('\n')}\n`;
await mkdir(path.dirname(path.resolve(outcomePath)), { recursive: true });
await writeFile(outcomePath, report);
process.stdout.write(report);
if (outcomes.some(([, outcome]) => outcome !== 'success')) {
  console.error('At least one mandatory qualification gate did not pass; candidate remains review-only and is not eligible for acceptance.');
  process.exitCode = 1;
}

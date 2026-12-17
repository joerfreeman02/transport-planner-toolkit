import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function assertReviewedCandidate(sha, manifest, changedPaths = null) {
  if (manifest?.schema !== 'atlas-reviewed-application-candidate-v1'
      || !/^[0-9a-f]{40}$/.test(manifest.reviewedApplicationSha ?? '')
      || !/^[0-9a-f]{40}$/.test(manifest.candidateSha ?? '')
      || sha !== manifest.candidateSha) throw new Error('Application SHA is not the pinned reviewed candidate.');
  const expected = manifest.changedPaths;
  if (!Array.isArray(expected) || !expected.length || new Set(expected).size !== expected.length)
    throw new Error('Reviewed application delta must contain unique exact paths.');
  if (changedPaths !== null && (changedPaths.length !== expected.length
      || [...changedPaths].sort().some((file, index) => file !== [...expected].sort()[index])))
    throw new Error('Application delta differs from the reviewed exact file list.');
  return true;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const pinOnly = args[0] === '--pin-only';
  const sha = args[pinOnly ? 1 : 0];
  const manifest = JSON.parse(await fs.readFile(new URL('./reviewed-application-candidate.json', import.meta.url), 'utf8'));
  assertReviewedCandidate(sha, manifest);
  if (!pinOnly) {
    const git = (...args) => execFileSync('git', args, { encoding:'utf8' }).trim();
    git('merge-base', '--is-ancestor', manifest.reviewedApplicationSha, sha);
    const files = git('diff', '--no-renames', '--name-only', manifest.reviewedApplicationSha, sha).split(/\r?\n/).filter(Boolean);
    assertReviewedCandidate(sha, manifest, files);
  }
  console.log(pinOnly ? 'Reviewed application SHA pinned.' : 'Exact reviewed application delta verified.');
}

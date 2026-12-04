import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startReviewServer } from './review-server.mjs';

function option(name) {
  const index = process.argv.indexOf(name);
  return index < 0 ? null : process.argv[index + 1] ?? null;
}

async function main() {
  const candidateDataRoot = option('--candidate-data-root');
  if (!candidateDataRoot) throw new Error('Usage: node tools/atlas-review/optional-ibus-preview.mjs --candidate-data-root <retained-candidate-atlas-data-root>');
  const dataRoot = path.resolve(candidateDataRoot);
  for (const dataset of ['bus', 'bus-tnds']) {
    if (!existsSync(path.join(dataRoot, dataset, 'manifest.json'))) throw new Error(`Retained candidate is missing ${dataset}/manifest.json; no preparation or acquisition will be started.`);
  }
  const review = await startReviewServer({ v2DataRoot: dataRoot, tflIbusProfile: 'optional-preview', openBrowser: false });
  const identity = await (await fetch(new URL('/__atlas-review/identity', review.url))).json();
  console.log(JSON.stringify({ url: review.url, tflIbusProfile: identity.tflIbusProfile, tflIbusSourceState: identity.tflIbusSourceState, applicationSha: identity.gitRevision, applicationCodeSha256: identity.applicationCodeSha256, preparedSources: identity.preparedSources }, null, 2));
  if (review.reused) return;
  const shutdown = () => review.close?.();
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  await review.closed;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch(error => { console.error(`Optional-iBus preview could not start: ${error.message}`); process.exitCode = 1; });
}

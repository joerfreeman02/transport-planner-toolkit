import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export function assertRuntimePointer(pointer, expectedSha256) {
  if (pointer?.schema !== 'atlas-data-activation-v1' || pointer.qualificationMode !== undefined
      || !/^[A-Za-z0-9._-]+$/.test(pointer.publicationVersion ?? '')
      || !/^[0-9a-f]{64}$/.test(expectedSha256 ?? '')) throw new Error('A production pointer and approved digest are required.');
  const actual = createHash('sha256').update(`${JSON.stringify(pointer, null, 2)}\n`).digest('hex');
  if (actual !== expectedSha256) throw new Error('The active data pointer changed during the application-only release.');
  return true;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const response = await fetch('https://joerfreeman02.github.io/atlas-bus-data/active.json', {
    headers:{ 'Cache-Control':'no-cache' }, redirect:'error', signal:AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new Error(`Active data pointer unavailable (HTTP ${response.status}).`);
  assertRuntimePointer(await response.json(), process.argv[2]);
  console.log('Independent production data pointer is unchanged.');
}

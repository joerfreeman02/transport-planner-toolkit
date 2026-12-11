import fs from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function fail(message) {
  throw new Error(message);
}

export function bindSnapshotProducer(manifest, artifact, expected) {
  if (String(artifact?.id) !== String(expected.artifactId)) {
    fail('Retained source artifact ID does not match the authorized identity.');
  }
  if (artifact?.name !== expected.name || artifact?.digest !== expected.digest) {
    fail('Retained source artifact name or digest does not match the authorized identity.');
  }
  if (artifact?.expired !== false) {
    fail('Retained source artifact is expired or has no explicit unexpired status.');
  }

  const envelope = artifact?.workflow_run ?? {};
  const runId = String(envelope.id ?? '');
  const commitSha = String(envelope.head_sha ?? '');
  const ref = envelope.head_branch ? `refs/heads/${envelope.head_branch}` : '';
  if (
    String(envelope.repository_id ?? '') !== String(expected.repositoryId)
    || ref !== expected.ref
    || runId !== String(expected.runId)
    || commitSha !== expected.commitSha
    || !/^\d+$/.test(runId)
    || !/^[0-9a-f]{40}$/.test(commitSha)
  ) {
    fail('Retained source artifact envelope is not from the authorized repository, branch, run and commit.');
  }

  const producer = manifest?.producer ?? {};
  const embeddedRunId = String(producer.runId ?? '');
  const embeddedCommitSha = String(producer.repositoryCommitSha ?? '');
  if (embeddedRunId !== runId || embeddedCommitSha !== commitSha) {
    fail('Embedded source producer run or commit does not match the authenticated artifact envelope.');
  }

  if (producer.repository != null && producer.repository !== '' && producer.repository !== expected.repository) {
    fail('Embedded source repository conflicts with the authenticated artifact envelope.');
  }
  if (producer.ref != null && producer.ref !== '' && producer.ref !== expected.ref) {
    fail('Embedded source ref conflicts with the authenticated artifact envelope.');
  }

  return {
    repository: expected.repository,
    repositoryId: String(expected.repositoryId),
    runId,
    commitSha,
    ref,
    workflow: String(producer.workflow ?? envelope.name ?? ''),
    identityBinding: 'embedded run/commit matched to authenticated GitHub Actions artifact envelope',
    embeddedRepositoryAndRef: producer.repository && producer.ref
      ? 'verified'
      : 'derived from authenticated artifact envelope',
  };
}

export function bindSnapshotPair(primaryManifest, tndsManifest, primaryArtifact, tndsArtifact, expected) {
  const primary = bindSnapshotProducer(primaryManifest, primaryArtifact, {
    ...expected.primary,
    repository: expected.repository,
    repositoryId: expected.repositoryId,
    ref: expected.ref,
  });
  const tnds = bindSnapshotProducer(tndsManifest, tndsArtifact, {
    ...expected.tnds,
    repository: expected.repository,
    repositoryId: expected.repositoryId,
    ref: expected.ref,
  });
  const identityKeys = ['repository', 'repositoryId', 'runId', 'commitSha', 'ref'];
  if (identityKeys.some((key) => primary[key] !== tnds[key])) {
    fail('Primary and TNDS snapshots do not share one authenticated source producer identity.');
  }
  return { primary, tnds };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [primaryManifestPath, tndsManifestPath, primaryArtifactPath, tndsArtifactPath, outputPath, repository, repositoryId, ref] = process.argv.slice(2);
  if (![primaryManifestPath, tndsManifestPath, primaryArtifactPath, tndsArtifactPath, outputPath, repository, repositoryId, ref].every(Boolean)) {
    fail('Usage: source-snapshot-lineage.mjs <primary-manifest> <tnds-manifest> <primary-artifact> <tnds-artifact> <output> <repository> <repository-id> <ref>');
  }
  const read = (path) => JSON.parse(fs.readFileSync(path, 'utf8'));
  const primaryManifest = read(primaryManifestPath);
  const tndsManifest = read(tndsManifestPath);
  const identities = bindSnapshotPair(primaryManifest, tndsManifest, read(primaryArtifactPath), read(tndsArtifactPath), {
    repository,
    repositoryId,
    ref,
    primary: {
      artifactId: '16392658481',
      name: 'atlas-reference-source-snapshot-48523279592',
      digest: 'sha256:ad55944ef8d5986b869d943dc8eab224125bb61ae9de579f370ea145003ac8cb',
      runId: '48523279592',
      commitSha: '88deffb3cdfa505f3fdef43e69431789a3cccf9b',
    },
    tnds: {
      artifactId: '16397814991',
      name: 'atlas-tnds-quarantined-48523279592',
      digest: 'sha256:52a336f43051f8bdd7b6150f94ca8d597e06159d00b95b7d8eb1119892c69ff7',
      runId: '48523279592',
      commitSha: '88deffb3cdfa505f3fdef43e69431789a3cccf9b',
    },
  });
  const snapshots = {
    primary: { snapshotId: primaryManifest.snapshotId, producer: identities.primary },
    tnds: { snapshotId: tndsManifest.snapshotId, producer: identities.tnds },
  };
  const summary = {
    schema: 'atlas-sprint14-embedded-source-lineage-v1',
    artifactEnvelopeProducerRunId: '48523279592',
    artifactEnvelopeCommitSha: '88deffb3cdfa505f3fdef43e69431789a3cccf9b',
    rawArtifacts: {
      primary: { id: '16392658481', digest: 'sha256:ad55944ef8d5986b869d943dc8eab224125bb61ae9de579f370ea145003ac8cb' },
      tnds: { id: '16397814991', digest: 'sha256:52a336f43051f8bdd7b6150f94ca8d597e06159d00b95b7d8eb1119892c69ff7' },
    },
    snapshots,
    freshNationalAcquisitionCount: 0,
  };
  fs.writeFileSync(outputPath, `${JSON.stringify(summary, null, 2)}\n`);
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `run_id=${identities.primary.runId}\ncommit_sha=${identities.primary.commitSha}\nref=${identities.primary.ref}\n`);
  process.stdout.write(`${JSON.stringify(summary)}\n`);
}

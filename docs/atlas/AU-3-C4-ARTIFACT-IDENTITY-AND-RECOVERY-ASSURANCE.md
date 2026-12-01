# AU-3-C4 — Artifact Identity and Recovery Assurance

**Date:** 1 December 2026

**Branch:** `codex/atlas-auto-updater-au3-c3-20261130`

**Base checkpoint:** `be46d73d43866770c5b84caa3d911cb6bae7e1d8`

## Finding and preserved evidence

C3 validation Run `46652126883`, attempt `1`, at `94e92595c6d4db8da188b5f477251791cd72f516` passed the provisioned-storage preflight, exact-SHA regression, B0 upload, independent B0 restore/B rehearsal, and pinned historical-source integrity jobs. The C3 reservation job failed at the upload/API digest comparison. The national replay and national independent-restore jobs were skipped; national preparation did not start.

The original reservation remains artifact `15491061602`, `atlas-au3-c3-national-replay-reservation`, with API digest `sha256:178a09de8f70eb4c2d24edab5ef3e5def8d0832f7414d4c0f5e35336b274a817`, size 454 bytes, and `expired: false`. This artifact is preserved. No C3 or C4 replay has been started by this correction checkpoint.

The pinned source run is `45980750752`, branch `codex/atlas-auto-updater-au3-20261127`, commit `a88a56443e86c4e3ad35fef6d306c7a442181d71`. Its retained primary and TNDS artifacts are verified by the source-integrity job; the later candidate-composition job in that historical workflow is not treated as a successful source preparation result.

## Correction

`tools/atlas-bus-data/artifact_identity.py` defines one strict SHA-256 normalizer for the documented bare hexadecimal and `sha256:` forms. It rejects malformed values, whitespace, unsupported prefixes, and any digest that differs after canonical normalization. Artifact verification also binds the exact ID, name, producer run, attempt, branch, commit, repository identity, non-expiry state, and positive archive size.

The reusable candidate workflow now applies the helper to pinned primary/TNDS inputs, B0 upload API verification, and B upload API verification before capacity or iBus work. Checkpoint metadata and B0 creation use the same strict digest contract. The independent C3 restore validates API archive identity separately from the restored checkpoint payload. C3 reservation verification uses the same helper.

The validation workflow adds an isolated, non-consuming hosted integration probe. It uploads separate reservation-shaped, B0, and B artifacts under C4 probe names, checks upload outputs against GitHub artifact API metadata, then downloads by exact artifact ID on a separate runner and verifies reservation content plus B0/B checkpoint contents. These artifacts are not the C3 reservation and do not authorize or start national replay.

## Local validation

Completed locally:

- `test_artifact_identity.py`: 13 tests passed, including bare/prefixed digest equivalence and malformed digest rejection.
- `test_au3_c4_replacement.py`: 7 tests passed, including exact parent, attempt, original reservation lineage, and C3-marker rejection.
- `test_au3_c1_checkpoints.py`: 8 tests passed.
- `tests/atlas/au3-c3-national-recovery-workflow-contract.test.mjs`: passed.
- Both changed workflow files parsed as YAML.
- `git diff --check`: passed.

## Hosted gate and conditional replacement

The hosted integration run at this implementation commit is still required. The one-time replacement authorization is not yet recorded because it must cite that successful exact-head run and its separate-runner restore. Only after that integration run and all exact-SHA, storage, source, and B0/B rehearsal gates succeed may a separate direct-child commit carry the C4 replacement markers and a consumed-single-use authorization manifest. That workflow must revalidate the preserved C3 reservation and prove the C3 national replay/restore jobs were skipped. Any failed gate closes the attempt without retry.

No national data acquisition or refresh, production routing change, Bank B change, release, deployment, merge, tag, or publication is authorized by this record.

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

## Exact-head hosted integration gate

The corrective implementation and the artifact-path correction are verified by exact-head run `46674342302`, attempt `1`, at `754ed6c5360e6cc37266e2fc2d4eea7ceca05a68`. Overall conclusion: `success`. Successful jobs: `exact-sha-regression`, `provisioned-storage-preflight`, `pinned-historical-source-integrity`, `b0-create-and-upload`, `b0-independent-restore-and-b-verify`, `c4-artifact-identity-integration`, and the separate-runner `c4-artifact-identity-restore`. The two C4 probe jobs uploaded distinct reservation-shaped, B0, and B artifacts and passed upload-output versus GitHub API verification; the independent restore found the downloaded reservation by filename and verified its content plus full B0 and B checkpoint inventories. Local workflow contract, YAML parse, and diff checks also passed.

Run `46674342302` retained probe artifacts (all unexpired at verification): reservation `15503300069`, digest `sha256:fbc105b4bd7383874963d7f1e5213e52a3e887696d565482a5f34ca668ba8707`; B0 `15502412777`, digest `sha256:9657c4cd2a42d4468f212a60acc23f4c8a6bf7f210ea8e648c8fb0e34a69045e`; B `15503230087`, digest `sha256:730cb3f216504d1b0c86e19d2d86b118953e75b7d13811bbf4a123904430e813`. They are bounded integration evidence, not national checkpoints.

The exact-head run confirms the pinned historical source-integrity job passes for source run `45980750752` and the pinned primary/TNDS artifact IDs and digests recorded above. It did not reacquire source data. The original C3 reservation `15491061602` remains unexpired and unchanged; original run `46652126883` still shows reservation failure and national replay/restore skipped. The original attempt is closed and its preparation status remains `NOT STARTED`.

## Conditional replacement admission

The Product Owner and Technical Director authorized one replacement attempt, conditional on the gates above. All listed admission gates are now evidenced as passed: the shared strict identity contract is used at reservation/B0/B boundaries; the actual hosted upload/API integration and separate restore passed; exact Run #75 plus the relevant Python and review/source-integration suites passed; the original reservation and failed-run history remain preserved; GitHub confirms national preparation never started in the original run; no new material artifact/recovery interface blocker remains in the focused review and exact-head exercise; pinned source artifacts remain available and valid; and the existing zero-dollar budgets/usage blocks and storage, disk, source-integrity, and recovery guards remain in force.

The single-use manifest is `docs/atlas/AU-3-C4-REPLACEMENT-AUTHORIZATION.json`. It binds authorization `AU-3-C4-REPLACEMENT-2026-12-01-01` to integration run `46674342302`, exact parent/integration commit `754ed6c5360e6cc37266e2fc2d4eea7ceca05a68`, original reservation/run/commit, and the pinned historical sources. It is recorded as consumed before the attempt, requires both C4-specific commit markers, rejects C3 markers, checks direct-parent and `event.before` equality, requires integration run success and all required job conclusions, verifies the original run and artifact from GitHub, and is restricted to attempt 1 on the approved branch. The workflow concurrency group prevents concurrent reservation jobs. No retry or second replacement is authorized if this attempt fails.

The one authorized direct-child trigger was commit `8e658bf1bae227c9e41443d01002e09173f44425`; replacement workflow run `46676153059`, attempt `1`. Its exact Run #75 regression, storage preflight, pinned-source integrity, and B0/B rehearsal jobs all passed. The `c4-replacement-reservation` job passed its first complete authorization validation against the original C3 reservation, integration run, exact parent, and source lineage. The next step, **Create immutable replacement reservation bound to this workflow run**, failed with `KeyError: 'EVENT_BEFORE'`: that step calls the production authorization validator with `os.environ['EVENT_BEFORE']`, but its own step environment declares only `EXPECTED_REPOSITORY_ID`. The preceding step declared `EVENT_BEFORE`, but GitHub Actions step environment does not carry into later steps. The reservation payload was prepared on the runner, but the failure occurred before `actions/upload-artifact@v4`; GitHub lists no C4 replacement-reservation artifact for run `46676153059`. The C4 national historical replay and independent restore jobs were skipped. **National preparation did not start.**

This failure consumes the single C4 authorization; it is not retried or repaired under this authorization. The durable original C3 reservation remains unchanged. No replacement reservation was durably uploaded, no source acquisition occurred, no national B0/B checkpoint was produced, and no national capacity was measured. The exact failing workflow run, job logs, skipped downstream jobs, and retained bounded rehearsal artifacts are the preserved evidence. The actionable next decision is a separate TD/PO review and explicit assignment if another attempt is desired; this handover does not authorize it. Technical archive admission remains unverified; the accepted risk was one zero-cost attempt under the existing `$0` Actions budget with usage blocked and the other spending protections unchanged. Actual final billing telemetry is not available and must not be claimed as independently confirmed.

## Engineering understanding and professional competence

1. **SHA-256:** a cryptographic digest is a fixed-length fingerprint calculated from bytes. A changed byte is expected to produce a different digest; the digest is an integrity identifier, not encryption.
2. **Prefix equivalence:** `sha256:` names the algorithm. Removing only this exact supported label leaves the same 64 hexadecimal digits, and therefore the same digest value. It does not ignore or truncate the digest.
3. **Safe normalization:** the shared helper accepts exactly the documented bare or `sha256:` forms, validates all 64 hex characters, canonicalizes case, then compares the full value. It rejects absent, malformed, unsupported, and conflicting values.
4. **Why earlier tests missed it:** the old workflow-structure test checked that steps and names existed, not the runtime strings produced by `actions/upload-artifact` and GitHub’s artifact API. Both interfaces were individually valid but serialized the same digest differently.
5. **Why hosted integration is stronger:** the C4 job passed the real upload action outputs and API metadata into the production verifier, then downloaded distinct artifacts by exact IDs on a separate runner and checked the actual contents.
6. **Why retain the original reservation:** it is the audit record of an authorized attempt, even though the attempt stopped before preparation. Preserving it prevents a failed attempt from being erased or mistaken for unused approval.
7. **How replacement is controlled:** a committed consumed-single-use manifest names the original attempt, exact successful integration parent, fixed source snapshots, and joint approval. A direct-child check, event-before check, C4-only markers, attempt-1 limit, original artifact recheck, and workflow concurrency gate prevent marker reuse or concurrent double consumption.
8. **Why durable B0/B matters:** B0 is a verified recovery point before NPTG materialization; B is produced only after NPTG validation. Independent restore demonstrates that a lost or failed later stage can resume from retained checkpoints without repeating the expensive preparation stage.
9. **Alternatives and trade-offs:** skipping digest comparison would weaken integrity; comparing only suffixes could accept malformed identities; manually adding a prefix to test fixtures would hide the interface failure; repeating only the structure test would not exercise the producer/consumer boundary; paid storage or a larger runner is outside approval. The selected approach preserves full digest comparison and uses bounded free hosted artifacts, while accepting that actual national technical capacity remains unknown until the one authorized attempt.
10. **What has been demonstrated:** the actual hosted representation mismatch is corrected for reservation, B0 and B uploads; bounded real uploads and GitHub API metadata agree under the production helper; exact-ID restores verify the expected reservation and B0/B content; exact Run #75 and source-integrity gates pass. National data preparation, national capacity, iBus completeness, production readiness, and a fully integrated Beta.2 identity are not yet demonstrated at this point.

### Comprehension questions

1. Which exact digest transformations are accepted, and why does the helper still compare the complete SHA-256 value?
2. What runtime values caused the original reservation check to fail even though the uploaded artifact was intact?
3. Which evidence proves the original workflow never began national preparation?
4. What prevents a second commit or workflow attempt from reusing the replacement authorization?
5. What does a successful bounded B0/B restore prove, and what national-scale claims does it not prove?

### UK-SPEC A–E evidence opportunities

- **A — Knowledge and understanding:** explain cryptographic digests, GitHub artifact metadata, immutable inputs, checkpoint state, and the distinction between bounded and national evidence.
- **B — Design and problem solving:** develop a fail-closed artifact identity contract and a single-use recovery path while retaining source and production constraints.
- **C — Responsibility, management and leadership:** maintain an auditable approval trail, preserve the original reservation, protect the frozen main/production baseline, and coordinate conditional gates.
- **D — Communication and interpersonal skills:** present exact run, commit, artifact, test, limitation, and decision evidence in the handover; distinguish TD direction, PO authorization, and engineering implementation.
- **E — Professional commitment:** retain zero-cost controls, avoid unsupported capacity or billing claims, protect source integrity, and record that further attempts or paid changes are not authorized.

These are potential evidence prompts only. They do not establish an individual’s competence, registration, or CPD record. Codex performed the implementation and tests; the Technical Director supplied the independent root-cause findings and engineering direction; the Product Owner supplied constraints and the conditional authorization. No personal technical contribution or understanding is inferred beyond what the Product Owner has actually demonstrated.

## Current engineering gate status (1 December 2026)

- Shared digest helper and strict identity verification: **PASS**.
- Reservation, B0 and B verification contracts: **PASS**.
- Local tests: `test_artifact_identity.py` 13/13, `test_au3_c4_replacement.py` 7/7, `test_au3_c1_checkpoints.py` 8/8; workflow contract passed.
- Exact-head hosted Run #75 regression, storage preflight, pinned-source integrity, B0/B rehearsal and recovery, C4 upload/API integration and separate restore: **PASS**, run `46674342302` at `754ed6c5360e6cc37266e2fc2d4eea7ceca05a68`.
- Original C3 reservation: **PRESERVED**, artifact `15491061602`, unexpired; original national preparation: **NOT STARTED**.
- C4 replacement authorization: **CONSUMED** by run `46676153059`, attempt 1, commit `8e658bf1bae227c9e41443d01002e09173f44425`; no further attempt is authorized.
- Replacement reservation: **FAILED before artifact upload** at step `Create immutable replacement reservation bound to this workflow run`, `KeyError: 'EVENT_BEFORE'`.
- Replacement national replay and independent restore: **SKIPPED**; national preparation **NOT STARTED**.
- National B0/B, NPTG national materialization, capacity and five-root measurements: **NOT YET EXECUTED**.
- iBus source contract: **INCOMPLETE** for the already-recorded unresolved productive reference; no source semantics were changed.
- Combined national candidate, integrated Beta.2 release identity, production preparation, bank activation and release readiness: **NOT ESTABLISHED**.
- Main remains `8f1d8ae50405ec4acf38dd66d6c8f60896a5649e`; no merge, tag, release, deployment, publication, Bank B change, or Computer Use occurred.
- No corrective code change, replacement authorization, or retry followed the failed one-use C4 gate.

## GitHub tooling adoption review

Dependabot remains configured. Codecov, OpenSSF Scorecard, and Sentry remain deferred. Renovate remains deferred in favor of Dependabot. No tooling was installed or configured; any future adoption must preserve the zero-cost boundary.

No national data acquisition or refresh, production routing change, Bank B change, release, deployment, merge, tag, or publication is authorized by this record.

## AU-3-C4 correction continuation — 4 December 2026

The Product Owner and Technical Director issued a new joint instruction on 4 December authorizing one fresh, controlled national historical attempt, conditional on a successful exact-head hosted rehearsal and all required preflight gates. This supersedes the earlier stop after the 1 December reservation failure; it does not authorize a second attempt if any gate fails. The 1 December run `46676153059` remains a closed failed attempt at `KeyError: 'EVENT_BEFORE'`: no replacement artifact was uploaded, and national preparation and restore were skipped.

The first incorrect transformation was the workflow's use of an `EVENT_BEFORE` value exported only in a preceding step. GitHub Actions step environments are isolated, so the reservation step could not read it. The correction makes one command derive the push-event `before` SHA and commit identity from GitHub's own `GITHUB_EVENT_PATH`, check that event head equals `GITHUB_SHA`, and for the admitted national path require the checkout's direct parent to equal the event's `before` SHA. No admission authority is inferred from a prior step's environment.

The corrected command has two explicit modes. Hosted integration mode writes a non-consuming reservation probe with replay and authorization consumption both false. A separate job restores that artifact by exact artifact ID, verifies its complete content against the current run and push event, and independently restores B0 and B. National mode is restricted to the Friday approval and controlled-replay markers, attempt 1, the approved branch, exact integration parent/run, closed C3 and C4 evidence, preserved source artifact IDs/digests, successful preflight/regression/B0/B checks, and an immutable consumed-single-use manifest. The admitted job must upload the reservation, verify GitHub API identity, download that exact artifact ID, and verify its content before the national replay job can start. The workflow uses only existing free hosted infrastructure and retained inputs.

The correction is locally verified: workflow YAML parses; shared artifact identity tests passed 13/13; checkpoint tests passed 8/8; C4 authorization, command, and workflow-contract tests passed 13/13; the updated Node workflow-contract test passed; and the scale fixture now uses the current test checkout commit and passed 1/1 in 79.3 seconds. The first exact-head hosted run (`47298344267`, commit `7b8bc57827401256208dd62faa6fff65e6460cf7`) passed storage preflight, B0/B recovery and Run #75 restore, then failed in the full deterministic ATLAS suite at a stale workflow-contract assertion expecting the retired C4 integration marker. The C4 reservation integration and all national replay/restore jobs were skipped; no C4 reservation artifact was created and no national preparation started. The full local Bus-data suite reached 358 tests but encountered a local `git show origin/main` subprocess error; the isolated trust workflow-contract suite passed 19/19 when rerun. The review Python suite reached 15 tests and had one Windows-only path-separator assertion failure in the iBus source cache test; this is recorded as an environment limitation, not silently counted as passed. The corrected hosted rehearsal and exact-head Run #75 suite remain pending. The new one-attempt admission is not considered consumed or successful until the approved reservation workflow creates and validates its durable record; if any reservation or prerequisite job fails, national jobs must remain skipped and no further attempt is authorized.

### IET handover and UK-SPEC discussion prompts — 4 December

The engineering handover now includes the newly established step-scope root cause, the GitHub-event-derived correction, the different non-consuming and consuming modes, the exact-ID independent restore gate, and the conditional one-attempt boundary. The unresolved iBus evidence, national preparation capacity, source freshness and production activation remain outside what this correction proves.

Updated knowledge questions:

1. Why did a variable declared for one GitHub Actions step fail in a later step, and what authoritative workflow context replaces it?
2. Which checks bind the admitted reservation to the direct parent, push event, exact integration run, branch, repository and attempt number?
3. How does the rehearsal prove the reservation producer/consumer boundary without consuming approval or enabling a national replay?
4. Which exact artifact identity and restored-content checks must succeed before replay can start?
5. What does a successful Run #75/B0/B gate establish, and which national, iBus, capacity and production claims remain unproven?
6. What is the required response if the newly authorized single reservation or any prerequisite fails?

UK-SPEC A–E evidence opportunities are extended: **A** explain the event/step environment contract and immutable artifact identities; **B** design the two-mode reservation gate and fail-closed parent binding; **C** preserve closed attempts and coordinate a conditional, single-use approval; **D** explain which hosted evidence is pending, passed or out of scope; **E** honor the no-cost boundary and stop after the one approved attempt. These are reflection prompts, not evidence of the Product Owner's individual competence or CPD.

## Latest hosted verification and admission state — 4 December 2026

The corrected candidate `0c81a9cb194840dafbc0e6f61cd9516513c70f6b` passed hosted run `47299884265` (attempt 1). Run #75 restore and manifest hashes, the full deterministic ATLAS suite, all Bus preparation/publication Python tests, exact-head regression, read-only storage preflight, retained primary/TNDS source artifact identity, and B0/B independent recovery passed. The non-consuming reservation probe uploaded and passed GitHub API identity verification; the separate restore job downloaded by exact artifact ID and verified the complete event-bound content. The probe artifact was `15823951890`, 462 bytes, digest `sha256:2470a941135ffb51e8bce02adeb83d79d682446c69cdd12ad82aec1414ec4fbc`, expiring 11 December 2026. The B0 and B probe artifacts were `15822614382` (3,612 bytes; `sha256:c0afee4181a79465b699a68365e5ef20f46e4622a5f7befe45b1442546aa177d`) and `15823916936` (4,437 bytes; `sha256:3111bf53ab5b392823665fd78a48f26a5e24227e82403b2b690bbefd186833d2`); their separate-runner restore checks passed. The original retained sources were verified in this run, not reacquired.

The 1 December failed reservation (`46676153059`) remains closed and has no reservation artifact. The new consumed-single-use authorization manifest is now bound to this successful rehearsal run and exact parent: `docs/atlas/AU-3-C4-REPLACEMENT-AUTHORIZATION-2026-12-04.json`. It authorizes only one newly triggered national historical attempt on a direct child of this commit, with the approved markers, first workflow attempt, no-cost infrastructure, and the existing pinned inputs. The national reservation job must itself pass all exact-head checks, create the durable record, verify GitHub API identity, download that exact artifact ID and validate its full content before replay can start. The manifest is recorded as consumed before execution by design; no corresponding replacement reservation or national replay has yet been created. The next direct-child workflow is the single authorized attempt, with no further retry if any gate fails.

The earlier local caveats remain transparent: the full local Bus-data discovery had one `origin/main` subprocess error even though its isolated contract suite passed 19/19; the local review suite had one Windows path-separator assertion failure out of 15. Hosted Ubuntu exact-head checks for run `47299884265` passed both suites. The first hosted run `47298344267` remains a failed, non-consuming correction run with no reservation artifact and skipped replay.

## Final outcome of the one authorized attempt — 4 December 2026

The single direct-child workflow was run `47301404851`, attempt 1, commit `a2af14e3a3fe4ba107ebf3edbc405710fab52c01`, directly descended from the successful rehearsal commit `0c81a9cb194840dafbc0e6f61cd9516513c70f6b`. Exact-head Run #75 and full regression, storage preflight, and B0/B recovery passed. The corrected national reservation command validated the exact integration run, closed C3/C4 history, source artifact identities and direct-parent event, then created the single-use record. GitHub upload and API metadata verification passed for reservation artifact `15825491457`, `atlas-au3-c4-replacement-reservation-47301404851`, 696 bytes, digest `sha256:c27587500dafc935e644895fff713639d88d042a73cb40cecaac9269494d136f`; the artifact remains present and unexpired, with expiry 4 March 2027.

The immediately following `actions/download-artifact@v4` step, requesting that exact artifact ID from the same repository and run, failed with `Unable to download artifact(s): Not Found`. The restored-content verification was skipped. Consequently `c4-replacement-reservation` failed, `c4-national-historical-replay` and `c4-national-independent-restore` were skipped, and national source preparation/acquisition, B0/B, capacity measurement and candidate generation did not start. The previous C3 reservation and the Friday rehearsal artifacts remain preserved. No live data routing, Bank B, main, production data, deployment, merge, tag, release, paid service or fresh source acquisition was changed.

This is the terminal outcome of the one newly authorized attempt. Do not rerun the workflow, retry the download, retrieve the record by another path, or use another method to bypass the failed exact-ID restore gate. Any future attempt requires new explicit TD/Product Owner authorization. The immediate engineering finding is a second hosted-artifact boundary defect: an artifact can be finalized and visible through the Actions API while the action download path reports `Not Found` immediately afterward. Preserve the failed run and artifact as evidence; investigate propagation/restore behavior in a separately authorized, non-consuming test before any new national authorization.

Updated IET/UK-SPEC discussion questions: **A** distinguish successful archive finalization/API metadata from retrievable archive content; **B** explain why exact-ID restore is a separate admission gate and what evidence would distinguish propagation delay from identity/access failure; **C** maintain the one-use stop decision and preserve artifact/run evidence; **D** report clearly that upload passed while restore and replay did not; **E** refuse a retry or alternate download path without new authorization. These questions document engineering reflection only, not a personal competence or CPD claim.

## Production blocker review — 4 December 2026

The latest scheduled main workflow reviewed here is run `46472117100` on frozen main `8f1d8ae50405ec4acf38dd66d6c8f60896a5649e`. Its build/preflight job failed before source acquisition because production publication preflight requires exactly three TNDS Bank B roots, while the configured Bank B map has five roots; deployment was skipped. The deterministic ATLAS test job also failed because the runner could not import `playwright`, and deployment was skipped there as well. No production data publication or deployment occurred.

Shortest safe engineering path: correct the root-count/preflight schema and its map/allocator/capacity tests on a non-production branch; install the already locked Playwright/browser dependencies in the relevant CI job and prove the currently failing deterministic suite; validate application-only release checks without a publication secret; then exercise candidate creation, capacity, failure recovery, rollback and inactive configuration using deterministic fixtures. Only after those gates pass should a separate authorized production acquisition and candidate review be considered. Fixing these production blockers is not part of this AU-3-C4 correction.

## Friday delivery recovery — REST admission and single-use execution (4 December 2026)

The previous C4 outcome is preserved: run 47301404851 uploaded reservation artifact 15825491457 and passed API metadata identity, but actions/download-artifact@v4 immediately returned Not Found; replay and restore were skipped. The Technical Director independently retrieved the actual 696-byte ZIP, verified SHA-256 c27587500dafc935e644895fff713639d88d042a73cb40cecaac9269494d136f, and checked its reservation JSON. No definitive cause for the immediate action-download error is established.

The smallest correction tests retrieval of that same historical artifact, without creating another reservation archive. Non-consuming exact-head run 47308670419, commit a71b7a640e6c56e16eb76dbbc7202083e57d2f9c, passed:

- Frozen Run #75 manifest hashes and full deterministic ATLAS suite.
- 365 Bus-data/publication Python tests and 15 review/source-integration tests.
- Read-only storage preflight and exact pinned primary/TNDS/NPTG identity checks.
- B0/B rehearsal and separate-runner checkpoint recovery.
- REST metadata identity, supported artifact REST download, ZIP integrity, exact SHA-256 and reservation-content verification.

The REST job used at most four read-only retrieval attempts for transient transport/408/429/5xx responses, always against artifact ID 15825491457. Identity, permission, expiry, content and digest failures stop without retry. It retrieved the exact 696-byte archive; unzip reported no compressed-data errors. The archived JSON matched the closed single-use authorization, run, commit, attempt, integration run, prior-attempt lineage, and source artifact IDs/digests. This run was non-consuming: national replay and restore were skipped.

Metadata verification and actual archive retrieval prove different things. API metadata binds an artifact ID, producer run, commit, branch, expiry and declared digest; it does not demonstrate that the archive endpoint currently serves bytes. A separate successful retrieval verifies the response bytes against that digest and validates the ZIP and payload. A transient read failure can therefore be an availability or timing problem rather than evidence that the already-finalized archive is corrupt. The observed cause remains unconfirmed, and non-transient identity, permission, integrity or expiry failures are not retried.

The new authorization is separately recorded in AU-3-C4-REST-ADMISSION-AUTHORIZATION-2026-12-04.json as AU-3-C4-REST-REPLACEMENT-2026-12-04-02, bound to direct parent and rehearsal commit a71b7a640e6c56e16eb76dbbc7202083e57d2f9c and successful rehearsal run 47308670419. It retains the exact primary artifact 15189771956 / sha256:0ce5d2e363e1ac44786bc5f384a9f71f809940207bd7cb1e91dff8a9c5c1fe5c and TNDS artifact 15191935225 / sha256:201c2b47e2ee8c817f48ddc21b843528e5d62f76c386659d2d0196b4c09e482d from run 45980750752. The one direct-child workflow is bounded to branch, exact parent/event, attempt 1, the new approval markers, existing free infrastructure, and closed prior attempts. Its durable consumption record is the committed single-use manifest plus the exact workflow run and validation summary; it does not depend on uploading and immediately re-downloading another reservation. No further national execution or rerun is authorized.

The one newly authorized national historical preparation has completed with a workflow failure before national preparation. The authorization is consumed and terminal; there is no retry or second execution.

### Sole national attempt result — 4 December 2026

The one-use authorization was consumed by run `47309800362`, attempt 1, commit `445e4db79f6c3243d571e3446b01c3a9f412d379`, a direct child of the successful non-consuming rehearsal commit `a71b7a640e6c56e16eb76dbbc7202083e57d2f9c`. The run conclusion is `failure`. Its exact-admission validator passed; exact-head Run #75 regression passed (full deterministic ATLAS suite, 365 Bus-data/publication tests and 15 review/source-integration tests); read-only storage preflight passed; and the small synthetic B0/B rehearsal plus separate-runner recovery passed. These are rehearsal and regression results, not national checkpoints.

The national candidate job `144964480904` restored the explicitly pinned primary raw snapshot from run `45980750752` / artifact `15189771956`; no fresh acquisition path was used. It then failed at the inline primary-manifest identity validation with `ModuleNotFoundError: No module named 'artifact_identity'`: the workflow step imported `artifact_identity` without adding `tools/atlas-bus-data` to `PYTHONPATH`. This root cause is directly shown in the job log. TNDS artifact `15191935225` was not restored, and preparation/build did not proceed. The independent national restore job `144965579809` failed to locate national checkpoint artifacts because national B0 was never produced.

There is no national B0 or B checkpoint, no national independent restore, no candidate manifest, no five-root capacity result, no regional-payload or largest-file measurement, and no runner-disk measurement. The only run artifacts are preflight and synthetic rehearsal artifacts: preflight `15828725859` (1,090 bytes, `sha256:8b90dcb0d58198cb92e70c40c4949e23c68f443fa45710e36f01213f218bc569`); rehearsal B0 `15828710872` (6,796 bytes, `sha256:babec25ce7738c0c49631b4957ab2fa09125942f1e3926add2a0d51c7eaeb202`); rehearsal B `15828670946` (1,390 bytes, `sha256:4ca815af9b6f881bb4f2e850dd4b4fcae32777249f6c1ac8989ab5d7608aedb7`). The previously validated historical reservation ZIP and pinned primary/TNDS/NPTG artifacts remain unchanged. The missing module import is a workflow plumbing defect, but this consumed authorization does not permit a corrective rerun; a future national execution requires a new explicit authorization.

The bounded read-only REST verification had already established that artifact `15825491457` was retrievable intact by exact ID, its 696-byte archive SHA-256 was `c27587500dafc935e644895fff713639d88d042a73cb40cecaac9269494d136f`, ZIP integrity passed, and the embedded reservation matched its closed identity. Metadata identity and successful byte retrieval are separate checks; the earlier immediate action-download `Not Found` cause remains unconfirmed. The successful REST read does not change the one-use rule.

No production, main, PR #56, active Bank B, live routing, deployment, paid service or fresh source acquisition was used or changed. No national checkpoint was available to preserve. The `$0` restriction remained in force; actual billed usage for this run was not independently checked through billing telemetry. The authorization is terminal; do not rerun, retry, repair-and-replay, or bypass the gate.

### IET reflection on the failed national attempt

1. Why did a successful exact-ID historical ZIP retrieval satisfy the reservation content gate, while the missing `artifact_identity` import still correctly stopped national preparation?
2. Which workflow/job/run/commit identifies the one-use attempt, and how is its direct-parent relationship established?
3. Which source was restored before failure, which pinned source was never restored, and why does that not count as source reacquisition?
4. Which successful B0/B results were synthetic rehearsals, and what evidence would be required before claiming national recoverability or capacity?
5. What exact new approval is required before correcting the PYTHONPATH defect and attempting national preparation again?

UK-SPEC opportunities: **A** diagnose the runtime import environment from the hosted step; **B** design robust workflow module paths and regression coverage; **C** preserve single-use authorization and fail-closed recovery; **D** distinguish rehearsal, source restore and national checkpoint evidence; **E** honor no-cost and no-retry boundaries while communicating actual failure. These prompts do not establish personal competence or CPD.

### AU-1 production integration reconciliation

The AU-1 implementation is present on this engineering branch: publication preflight accepts 3–8 TNDS roots per bank with explicit IDs/region coverage and active-bank parity, and the refresh workflow installs locked dependencies plus Chromium before candidate tests. Frozen main remains 8f1d8ae50405ec4acf38dd66d6c8f60896a5649e and still has the exactly-three-root validator and no Playwright installation step. These AU-1 corrections are completed engineering on the candidate branch, but are not yet integrated into main; do not recreate them in this C4 work.

Release-critical blockers remain:

- Main needs a reviewed integration of the completed AU-1 root-topology and Playwright corrections before the five-root production topology can pass the refresh gate.
- Current release identity remains ATLAS-2.0.0-beta.1-20261025, not a released Beta.2 build. No version/build change is made here.
- The retained 20 October data snapshot is diagnostic-only and not production eligible; its static iBus pair expired 5 November 2026, and retained configuration has no NPTG dataset. Historical preparation and a successful checkpoint run do not make it production eligible.
- iBus Service 166 / pattern 5329 / sequence 52 / stop 25963 remains an unresolved source-contract limitation. ADR-018 is proposed only; do not invent a mapping or silently delete a pattern.
- A fresh, independently approved eligible snapshot, integrated NPTG evidence, valid iBus evidence, rollback validation and separate Product Owner release authorization remain prerequisites to production updater operation or Beta.2 release.

ADR-017 remains approved and preserves application/data release independence. Main, PR #56, production, active Bank B, national routing, published data and deployment were not changed in this work.

### IET handover and UK-SPEC A–E opportunities

The REST check distinguishes artifact identity metadata from successful byte retrieval, preserves the archive's exact digest/content, and treats retries as a bounded same-ID read operation. It does not treat a failed request as proof that underlying bytes are invalid, nor does it infer the cause of the earlier failure.

Comprehension questions:

1. What does GitHub artifact metadata prove, and what additional fact does a successful REST archive retrieval prove?
2. Why can an isolated transient read failure coexist with a valid, finalized artifact, and which failures must stop without retry?
3. How does the exact rehearsal commit/run bind the new one-use authorization to a single direct-child workflow?
4. Which evidence is necessary before a completed B0 or B checkpoint is treated as recoverable national state?
5. Why do passing Run #75 and historical source checks not establish current production-data eligibility?

UK-SPEC evidence opportunities:

- A: explain artifact digests, producer identities, event lineage, and the difference between metadata and content verification.
- B: design a bounded same-ID retry policy and a fail-closed one-use admission path.
- C: preserve closed approvals, checkpoints, branch protections and the no-repeat boundary while coordinating conditional gates.
- D: report exact run/commit/artifact/test evidence and separate verified facts from unresolved cause and production limitations.
- E: maintain the $0 boundary, protect frozen production assets, and avoid claiming eligibility from historical or diagnostic data.

These are learning prompts only, not a claim about the Product Owner's personal competence or CPD. GitHub tooling review remains: Dependabot retained; Codecov, OpenSSF Scorecard and Sentry deferred; Renovate deferred in favour of Dependabot. No tooling was installed or configured.

## AU-3-C4 corrected workflow path and national completion result — 4 December 2026

### Candidate workflow correction and exact-head rehearsal

The candidate workflow’s inline Python job now declares an absolute repository PYTHONPATH (${{ github.workspace }}/tools/atlas-bus-data), so both the primary snapshot validator and source-provenance generator can import the shared artifact-identity helpers. The first unused import was removed. A new runtime test extracts and executes the actual inline primary validator and provenance generator against bounded representative snapshots and GitHub Actions-like environment values.

Two successive exact-head rehearsals stopped only in that new test’s fixture/assertions: run **47315199560** rejected an uppercase `SHA256:` prefix, and run **47315993198** showed that canonical normalized digests retain the `sha256:` prefix. Those were test-fixture defects, not candidate data or pipeline failures. The corrected test commit `0427a9a6b355c20dce7621e8a7ac49aef5e54749` passed exact-head run **47316613602**:

- Immutable Run #75 verification and the full deterministic ATLAS suite passed.
- The Bus-data/publication Python suite passed **369/369**.
- The review/source-integration Python suite passed **15/15**.
- Read-only storage preflight, pinned historical primary/TNDS/NPTG integrity, synthetic B0/B creation, separate-runner B0/B recovery, and REST retrieval/content validation of the retained reservation all passed.
- The one-use national workflow jobs were skipped in this rehearsal; no national preparation was attempted in it.

### Sole newly authorized national attempt

The separate authorization `AU-3-C4-REST-REPLACEMENT-2026-12-04-03` was committed and consumed exactly once by run **47318198836**, attempt **1**, commit **03ed509328466c222c9b48330ad5fe948b45ac32**, direct child of the successful rehearsal commit `0427a9a6b355c20dce7621e8a7ac49aef5e54749`. The run’s exact-SHA regression, preflight, synthetic B0/B recovery, and one-use admission validation passed. Primary artifact `15189771956` and TNDS artifact `15191935225` were restored from run `45980750752`; no BODS/TNDS national refresh occurred.

The production Bus/TNDS preparation, identity check and structural validation passed. B0 was created, uploaded and verified before downstream work; isolated NPTG materialization passed; the `B_NATIONAL_PREPARED` checkpoint was created, validated, uploaded and API-identity-verified. The pre-iBus partial capacity step also passed and uploaded its report. The subsequent independent hosted restore downloaded and verified **both B0 and B**, job **145025569716**, conclusion **success**.

The retained artifacts for the national run are:

| Evidence | Artifact ID | GitHub archive size | SHA-256 |
|---|---:|---:|---|
| B0, national pre-materialization | `15837683104` | 2,589,676,635 bytes | `sha256:51d6dbe62827ac2ae649e2b47ca9e1c87a3ad36739594c968545cca701df183c` |
| B, national prepared Bus/TNDS/NPTG | `15839250365` | 2,590,976,838 bytes | `sha256:d0af8dd6169c559c09ebe27b36f153fe33b40aff15748c53ba6e22470bfbdf25` |
| Partial capacity before iBus | `15837813216` | 1,299,594 bytes | `sha256:850cc3b30ed89c7d73054a949c516c49f436bc3bf4669984ad7d682c43881090` |
| Candidate audit/readiness report | `15837598631` | 1,299,947 bytes | `sha256:e273414b344b456d5390f24ca8627a284454376253efbc3f87f02f54e802bd46` |

The pre-iBus report is `PARTIAL_BEFORE_IBUS`; its job also recorded runner disk and memory (`df`, `free`, and prepared-tree size). The report artifact was retained, but its numeric contents could not be read through the available artifact connector in this session. Therefore the precise per-root payload totals, largest-file figure and runner-disk values are **not reported here**. The subsequent full five-root candidate measurement did not run.

The full official TfL iBus index step failed. Full-candidate capacity, provenance binding, final candidate checkpoint, package audit and restored-candidate deterministic checks were consequently skipped. The run concluded `failure`, but national B0/B and their independent restores passed. The workflow-log connector returned `Transport closed` for the failed composite job, so the exact exception from the iBus step is not established in this handover. Do not claim the new failure was caused by the historically known NaPTAN omission without that log evidence.

The iBus command invoked `build-tfl-ibus-operator-index.py` for all official service lines with a fresh runner cache; the builder refreshes TfL `Base_Version.xml` and fetches source archives when absent from that cache. Thus a live TfL source refresh was attempted as part of the iBus investigation. Its exact downloaded-object outcome is not established from the unavailable job log. This is separate from the retained primary/TNDS artifacts: those national source snapshots were restored, not refreshed. No data was published, no bank was activated, and no production route was changed.

This consumes the authorized national attempt. Do not rerun, retry, or re-authorize national preparation within this assignment.

### iBus source finding and resolution

The retained authoritative TfL evidence remains a source-contract limitation: the `Base_Version_20261127` pair contains a `Stop_Point` row for line 166 / pattern 5329 / sequence 52 / `Stop_Point_Idx=25963`, “Hail & Ride Rose Bushes”, LBSL `HC880`, SMS `48035`, but no `NaPTAN_Code`. The TfL schema makes that field optional. The retained same-source audit found no unique source-backed identifier cross-reference. A stop name, SMS code, LBSL code or coordinate is not a safe substitute for NaPTAN.

The smallest defensible resolution is an authoritative TfL correction or a unique, source-backed NaPTAN mapping from the owner. Preserve the productive pattern and fail-closed production behavior meanwhile. Do not invent an identifier, silently remove the pattern, or apply partial-pattern serving semantics. Any partial-pattern semantics still require Technical Director approval of proposed ADR-018 and Product Owner acceptance of the resulting warnings. The failed 4 December live-index build is a separate observed failure whose exact cause is not recoverable from the available job-log response.

### Release integration readiness

Frozen GitHub `main` remains `8f1d8ae50405ec4acf38dd66d6c8f60896a5649e`. PR #56 remains open, unmerged and draft; its reviewed Beta.2 head remains `ada473174738ae9cc05664dafc0e9fc643a4f328`. The AU-3-C4 work is on the engineering branch, not production. No version/build change, merge, tag, deployment, publication, live routing change, Bank B change, or paid service was used.

Remaining release blockers:

- Integrate the already-implemented AU-1 root-topology and locked Playwright/Chromium CI corrections through a reviewed path; frozen main still has the old three-root preflight.
- Produce a current, production-eligible national snapshot with NPTG and date-valid, complete iBus source evidence; historical review checkpoints are diagnostic and are not production approval.
- Resolve the unresolved iBus source contract without fabricated identifiers or unapproved serving semantics.
- Complete a full five-root candidate-capacity measurement and a production-like rollback rehearsal.
- Complete weekly updater operation evidence, then obtain Product Owner acceptance of the exact Beta.2 app/data identities and a separate explicit release/deployment approval.

ADR-017’s application/data separation remains the intended release boundary. No production operation occurred.

### IET engineering understanding and UK-SPEC evidence opportunities

This work demonstrates the engineering process performed here: normalize artifact digests in the shared runtime path; execute the actual workflow inline commands in a bounded test; bind authorization to a direct-child exact SHA; create, upload, identity-check and independently restore national checkpoints; and stop candidate promotion when the current iBus index build failed. These statements describe this engineering work, not personal competence or CPD by the Product Owner.

Five comprehension questions:

1. Why did the corrected rehearsal need both a lowercase `sha256:` input prefix and an expected normalized value that retains that prefix?
2. What does B0 preserve before NPTG materialization, and what additional content does B preserve afterward?
3. Which exact run, commit and parent bound the one-use national attempt, and what evidence proves B0 and B restored independently?
4. Why is the TfL Rose Bushes row a source-contract limitation rather than proof that the stop is absent or that another code can substitute for NaPTAN?
5. Which additional evidence is still needed before the historical preparation can support production updater operation?

UK-SPEC opportunities: **A** explain Python module resolution, digest normalization and TfL identifier contracts; **B** design exact-SHA runtime regression and staged recovery; **C** preserve a one-use gate, immutable checkpoints and independent restore boundaries; **D** separate passed national preparation, failed iBus build, partial capacity and unavailable full-candidate evidence in the handover; **E** retain fail-closed source interpretation, no-cost authorization and production separation. These are evidence opportunities only, not a personal competence claim.

### GitHub tooling adoption review

- **Dependabot:** retain existing configuration.
- **Codecov:** deferred; no coverage service added.
- **OpenSSF Scorecard:** deferred; no workflow or permission changes.
- **Sentry:** deferred pending operational and privacy ownership for location data.
- **Renovate:** deferred in favour of Dependabot.

No tooling was installed or configured.

## Independent Technical Director evidence and checkpoint continuation authorization — 4 December 2026

The Technical Director independently retrieved and verified the partial capacity report for artifact `15837813216` from national run `47318198836`, archive SHA-256 `sha256:850cc3b30ed89c7d73054a949c516c49f436bc3bf4669984ad7d682c43881090`. Its measured historical pre-iBus values are:

| Measurement | Verified bytes |
|---|---:|
| Prepared Bus | 254,871,118 |
| Independent NPTG | 1,301,242 |
| Combined Bus/NPTG | 256,172,360 |
| Prepared TNDS | 3,467,567,444 |
| Largest Bus payload | 23,699,514 |
| Largest TNDS file | 13,401,289 |
| Runner available disk at measurement | 73,513,553,920 |

Proposed inactive Bank A projected footprints were A1 `813,161,061`, A2 `773,795,665`, A3 `707,619,811`, A4 `482,795,374`, and A5 `748,800,689` bytes. Each is below the 900,000,000-byte root limit. These are partial pre-iBus historical results and do not replace the full candidate capacity gate.

The exact protected PR #56 head is `12b2c1425cdf61ba997e9206ce6ffb078f3859a9`; older handover references to another head are stale. PR #56 remains open, draft and unmerged, and frozen `main` remains `8f1d8ae50405ec4acf38dd66d6c8f60896a5649e`.

The Technical Director inspected the actual failed candidate job `144992015350` and confirmed the exact error: `iBus operator-index build failed: Pattern 5329 references Stop_Point_Idx '25963' without a NaPTAN mapping.` This establishes the cause as the known optional-field source limitation for Service 166 / pattern 5329 / sequence 52 / “Hail & Ride Rose Bushes” / LBSL HC880 / SMS 48035. The official source permits NaPTAN to be absent. No mapping may be inferred from the name, LBSL, SMS or coordinates. This supersedes the previous uncertainty about the cause of the 4 December build failure.

The Product Owner authorized a new bounded continuation from the verified B checkpoint. This is not a replay reservation or a national preparation retry. Restore B artifact `15839250365` from run `47318198836`, verify GitHub artifact identity plus the full checkpoint inventory and pinned source lineage, keep B unchanged, derive a review candidate at the corrective application descendant, and retrieve only bounded official TfL iBus sources if needed. Do not reacquire BODS/TNDS or rematerialize NPTG. Do not change Bank B, routing, publication or production eligibility.

## ADR-018 isolated implementation handover — 4 December 2026

ADR-018 records the generic review-candidate implementation and retains pending production acceptance. The builder preserves full ordered source stop references, scopes missing optional NaPTAN mappings to individual patterns, records completeness counts and hashes, and continues to reject missing rows, corrupt sequence structure, conflicting mappings and invalid archives. Runtime qualification withholds an iBus-derived operator/complete-identity conclusion for a matched incomplete pattern, retains independently complete evidence, and surfaces the exact source/service/pattern/direction/stop limitation. The existing exact BODS/TNDS fallback contract is unchanged.

The derived candidate must bind the unchanged B checkpoint producer separately from the new application commit/run, capture the fresh iBus version/validity/acquisition outcomes/object hashes, measure complete Bus+NPTG+iBus and five-root capacity, and remain explicitly ineligible for planner, publication and production. Full candidate capacity and runtime/browser/Word/map audit outcomes are recorded only after the authorized continuation completes.

## Technical Director follow-up — post-iBus qualification blockers — 4 December 2026

The retained hosted run `47349155536`, job `145096701682`, checked out application `fb88b2d7d0ce56a7084d26929df7e0e88a0bcde8`. The run has no uploaded artifacts. GitHub reports that runtime audit step 20 failed and checkpoint creation, collection and review-candidate upload were skipped. The connected job-log endpoint returned `Transport closed`; consequently the five raw per-control rows, dates and source identities cannot be recovered from this session. They are not treated as service absences.

The runtime-audit code selected `stopIds[0]` from the first matching TNDS descriptor for each regional sweep. Descriptor membership proves only that a stop ID is listed in a shard index; it does not prove that this is a suitable representative site or that a planner row should be composed there. The audit now probes a bounded, deterministic set of distinct listed stops and records the initial failed sample, every rejected sample and the first stop where the adapter actually composes an in-region service. If none composes, it remains `UNRESOLVED` and fails the gate. The selector is unit-tested with NW control `100000008345` as an unsuitable initial sample. This corrects test selection; it does not certify the hosted NW/SW/Y results.

Individual control disposition from recoverable evidence:

| Control | Recoverable observation | Adjudication |
|---|---|---|
| Pipers Lane, TNDS 230 | The retained run summary says TNDS 230 was missing at the control; independent BODS 230 and TNDS 231 checks passed. Detailed stop, date and source records are absent. | **Unresolved** — could be test expectation/stop coverage or a real matching defect; do not infer no 230 service. |
| Normanshire Drive, 657 | The runtime gate reported missing school-day semantics. Earlier prepared-fixture documentation describes 657 as school-days-only, but the corresponding row and validity calendar from this candidate are unavailable. | **Unresolved** — a source-to-adapter calendar trace is required; retain the known fixture as context, not proof for this snapshot. |
| NW `100000008345` | No row composed at the first stop ID of the first matching descriptor. | **Test selection defect established** — this was not a demonstrated route/site control. The new bounded selector records and moves past unsuitable samples, otherwise leaving the region unresolved. |
| SW `1100014978` | Same first-descriptor/first-stop selection and no composed row; no source record was uploaded. | **Unresolved sample suitability** — corrected selector must be exercised on a retained candidate. No service-absence conclusion. |
| Y `100000008393` | Same first-descriptor/first-stop selection and no composed row; no source record was uploaded. | **Unresolved sample suitability** — corrected selector must be exercised on a retained candidate. No service-absence conclusion. |

The existing audit did exercise the application adapter/assessment code in Node and a headless Chromium harness. This is actual candidate runtime execution, but the five runtime failures make the run non-accepting. Its Word comparison used generated table rows, not a saved DOCX from the candidate UI. Run #75 deterministic tests include Word and map/export controls, but those are fixture-bound. No candidate-specific A3 export or end-to-end candidate DOCX was produced. The new runtime audit must not be described as having passed Browser/Word/map acceptance.

### iBus publication capacity finding

The continuation writes the complete iBus index to one dated JSON object referenced by `atlas/data/tfl-ibus/manifest.json`. The adapter fetches the manifest and then this single object; the last-known-good path restores the same manifest-referenced object. No iBus partition/shard loader, per-part rollback or existing alternate publication root is present in those paths. The latest measured index was `255,913,200` bytes, exceeding the existing `95 MiB` single Git blob guard (`99,614,720` bytes) by `156,298,480` bytes (about `2.57×` the limit). The earlier capacity exercise reported five TNDS roots but did not assign iBus to a compatible publication root. Therefore total capacity is **not qualified** for either bank, despite each reported TNDS root being below its separate 900,000,000-byte limit.

Do not add a new provider, split patterns, change the adapter contract or move iBus to another bank under this correction. A future ADR decision is required on a supported partitioned-object contract versus an existing compatible object store, including atomic manifest promotion, content hashes, browser cache behavior, full dual-bank/rollback footprint and maximum object sizes. Current evidence only establishes that the present single-file Git publication path cannot store the measured index safely.

### Checkpoint and workflow safeguards

The review-candidate checkpoint creator no longer requires Alpha.15. It reads the version and build from `atlas/config/atlas-release.json`, records that identity in the manifest, and keeps the candidate’s existing status/data-manifest and source-provenance checks. A regression uses the unchanged `2.0.0-beta.1` identity.

The iBus continuation is no longer triggered by a push. A manual dispatch requires the explicit `authorize_bounded_ibus_acquisition=true` input. Its always-run, separate diagnostic artifact records execution identity, logs and available runtime/source/capacity reports; its name and contents explicitly identify diagnostic, non-acceptance evidence. The successful-candidate checkpoint/upload remains behind the existing successful gates. The synthetic B0/NPTG recovery rehearsal on the C3 validation workflow now requires the dedicated `[AU-3-C3-B0-REHEARSAL]` commit marker, preventing routine pushes from rematerializing NPTG. No workflow was dispatched as part of this correction.

### Verification boundary and remaining gates

The region-sample selector, generic checkpoint identity, and workflow-control contracts passed locally. A new hosted candidate was not run, so the corrected selector has not adjudicated the three historical regional controls against retained national inputs, and the diagnostic upload path has not been exercised in GitHub Actions. The Pipers and Normanshire controls remain unresolved. Candidate-specific full browser, Word, map/A3 and failure-artifact verification also remains outstanding. The measured iBus single-file overage is a material publication-architecture decision, not a code defect to work around locally. No production eligibility, application release, data publication, bank activation, merge, push, tag or deployment is authorized by this follow-up.

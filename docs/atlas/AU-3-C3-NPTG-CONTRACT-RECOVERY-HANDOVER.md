# ATLAS AU-3-C3 — NPTG Contract and Durable Recovery Handover

**Date:** 30 November 2026

**Branch:** `codex/atlas-auto-updater-au3-c3-20261130`

**Base:** `fcb3495e117a1cf356fa4f1b6ff27a4a8baa306f`

## Engineering outcome

The C2 failure is explained by a concrete producer/consumer mismatch. `prepared_data_v2.source_metadata()` named an XML digest `sha256`; the V2 Bus manifest copied that metadata unchanged. The NPTG publication materializer required `sources.nptg.sourceHash`, even though `refresh_bus_data.py` separately wrote the same raw NPTG digest to refresh status as `sourceHash`. A second defect appeared when the real builder integration test crossed this boundary: locality sidecars are emitted as gzip-compressed `.json.gz`, while the JavaScript materializer initially parsed their compressed bytes as plain JSON. The consumer now decompresses those sidecars after verifying their raw compressed-byte hash. The first error was the C2 failure point; the second was exposed by exercising actual producer output rather than manually constructed JSON.

C2 had 43,900 locality records across three locality shards and recorded refresh-status hash `f47856a0d84363abf8b7be8d6c2feb76b94464429ce1e222b53399be9d0ffaa0`. Hosted validation downloaded the exact retained primary artifact (run `45980750752`, artifact `15189771956`) and TNDS artifact (`15191935225`), verified their pinned GitHub ZIP digests, then hashed the raw `sources/nptg.xml`. Its digest exactly matched both the primary snapshot manifest and the C2 refresh-status hash: `f47856a0d84363abf8b7be8d6c2feb76b94464429ce1e222b53399be9d0ffaa0`. No fresh source acquisition occurred.

New V2 manifests now emit both `sha256` and `sourceHash` aliases with the same hash of the retained raw NPTG XML. They also contain builder-time SHA-256 values for each locality sidecar. The shared browser-safe NPTG contract accepts a valid legacy `sha256`-only or `sourceHash`-only record, canonicalizes case, and rejects absent, malformed or conflicting aliases. The materializer reconciles the prepared Bus source with refresh status, validates path safety and sidecar structure, and compares each sidecar against its builder-time digest before generating the independent NPTG manifest. The NPTG schema/version fields continue to describe format compatibility; the raw source digest identifies the dataset bytes.

Consumers audited and updated include publication staging, the application runtime adapter, app-only release preflight, the Python eligibility finalizer, and AU-3 checkpoint validation. Runtime checks compare the Bus and independent manifest source identities, require exact matching locality-shard maps/descriptors, and verify fetched NPTG bytes against the independent manifest. B checkpoint validation now requires the independent NPTG manifest and every shard, verifies its hash against Bus and refresh status, and rejects missing/extra descriptors, unsafe paths, or altered contents. Capacity measurement remains a byte-footprint operation; it does not imply data validity or publication eligibility.

The previous C2 rehearsal concealed the mismatch by inserting synthetic `sourceHash` data after the real candidate helper and supplied an unrelated refresh-status hash. That rehearsal now reuses the builder-emitted digest. A Python integration test runs the production V2 builder on bounded NaPTAN, NPTG and GTFS fixtures, then passes its unmodified manifest and gzip-compressed locality shards to the production JavaScript materializer. It compares the raw fixture XML digest, V2 metadata, refresh status, independent NPTG manifest and compressed shard hashes, and tests mismatch/corruption rejection. It first failed on hosted C3 with `Unexpected token` while parsing gzip bytes; the materializer now hashes the original compressed file, decompresses `.gz` sidecars, validates JSON structure, and the exact-head hosted rerun passed. Python is unavailable in this Windows checkout, so execution evidence is from the hosted Ubuntu suite.

## Durable checkpoint and replay boundary

The new `B0_PRE_NPTG` checkpoint stage captures prepared Bus/TNDS data, embedded locality sidecars, app/status manifests and structural validation before independent NPTG materialization. B0 requires matching status/Bus NPTG identity and exact builder-sidecar hashes, carries exact producer and artifact lineage, and is explicitly `INCOMPLETE_FOR_PUBLICATION_REVIEW_ONLY` with planner, production and publication eligibility false. It cannot be mistaken for B. The B stage remains separate and requires the independently materialized NPTG manifest and payload to validate.

A hosted rehearsal workflow creates and uploads a small B0, downloads it in a separate hosted job, verifies its producer and full content inventory, simulates a downstream interruption, restores B0 without repeating preparation, materializes NPTG, creates/verifies B, and uploads the B evidence. These steps passed in exact-head run [46456338756](https://github.com/joerfreeman02/transport-planner-toolkit/actions/runs/46456338756). A separate job restored the pinned primary and TNDS source artifacts by their exact IDs, checked GitHub artifact digests, and verified raw NPTG XML against both the snapshot manifest and C2 status digest; it also passed. The workflow runs only on this C3 branch and does not acquire sources or invoke national preparation. This validates recovery with bounded synthetic inputs; no national B0 or national B checkpoint was created.

The C2 authorization for one national replay remains consumed. This assignment permits at most one separate C3 replay only after every integration gate passes. Exact-head regression, raw source hash reconciliation, bounded builder integration, B0 upload/restore, NPTG materialization and B checkpoint verification passed. The national capacity measurement and runner/artifact allowance gate remain incomplete, so no C3 replay reservation or national replay was started. The two explicit commit markers (`[AU-3-C3-CONTROLLED-REPLAY]` and `[AU-3-C3-ARTIFACT-QUOTA-VERIFIED]`) are absent. Do not add them until an administrator confirms plan quota, current artifact usage and sufficient headroom for anticipated national B0/B retention.

## Production path and integrated Beta.2 identity remain open

The separate `atlas-bus-data-refresh.yml` V1 weekly production/publication path has not been converted into, or proven equivalent to, a complete V2 updater path. AU-3-C3 does not change that production route or make a review-only V2 candidate production-eligible. The original Beta.2 application checkpoint remains `12b2c1425cdf61ba997e9206ce6ffb078f3859a9`; the AU-2/AU-3 runtime integration and prepared V2 metadata are separate identities. The V2 preparation path still carries Beta.1 release metadata (`2.0.0-beta.1` / `ATLAS-2.0.0-beta.1-20261025`). No renaming or release-identity consolidation was performed. A future integrated Beta.2 identity requires an explicitly approved descendant of the original checkpoint, traceable AU-2/AU-3 changes, and rerun Beta.2 acceptance evidence with Product Owner and Technical Director approval.

Artifact storage admission is still an outstanding operational gate. GitHub-hosted Actions artifact quotas vary by plan; the currently published limits are 500 MB (Free), 1 GB (Pro), 2 GB (Team), and 50 GB (Enterprise Cloud) ([GitHub Actions limits](https://docs.github.com/en/actions/reference/limits)). The repository Actions artifact endpoints expose retained artifact sizes but do not establish the account's applicable plan quota or remaining storage. The read-only repository token available to this assignment does not provide an administrator billing/usage view. Because national B0 is intentionally durable and is created after expensive preparation, its upload cannot be safely assumed to fit. Do not add the `[AU-3-C3-CONTROLLED-REPLAY]` and `[AU-3-C3-ARTIFACT-QUOTA-VERIFIED]` commit markers until an administrator confirms plan quota, current artifact usage, and sufficient headroom for the anticipated B0/B retention. No billing or settings endpoint was bypassed.

## Verification evidence and limits

Local focused checks passed:

- `tests/atlas/nptg-publication-runtime.test.mjs` — passed after adding alias, conflict, missing-hash and altered-shard checks.
- `tests/atlas/nptg-review-runtime.test.mjs` — passed.
- `tests/atlas/app-only-data-preflight.test.mjs` — passed with Bus/status/independent NPTG source identity reconciliation.
- `tests/atlas/prepared-bus-data-adapter.test.mjs` — all 16 tests passed after its legacy V2 fixture was updated to include its actual shard key.
- JavaScript syntax checks for the shared contract, adapter, HTTP client, materializer/publication module and app-only preflight — passed.
- `git diff --check` — passed at the initial implementation checkpoint.

The corrected final exact-head workflow run [46456338756](https://github.com/joerfreeman02/transport-planner-toolkit/actions/runs/46456338756) passed every enabled job on commit `4efd8e8c4d4291e80d1ee2852cce1c271f0598e4`: full deterministic ATLAS Node suite against immutable Run #75 Bus/TNDS manifests; 332 Bus preparation/publication Python tests; 15 review/source-integration Python tests; raw primary/TNDS artifact identity and NPTG XML digest verification; inactive Bank A read-only preflight; B0 creation/upload; and independent B0 restore, injected downstream interruption, NPTG materialization and B checkpoint verification. National replay jobs were skipped by the explicit marker gate. Earlier hosted runs exposed the stale workflow assertion and gzip-sidecar defect; neither failure is hidden as a passing result.

Final-head rehearsal evidence from run `46458022044`: synthetic B0 artifact `15396203989`, 6,793 bytes, digest `sha256:aec2d51e61b9d6fcf72e1d99eff698e1d2f3fbbc8d887306342713e8b4e26a64`; synthetic B checkpoint evidence artifact `15397820199`, 1,389 bytes, digest `sha256:67f70db30ccf5f7173a75f2344894e0460e857b9c0ab449e059e7eba729fe559`. Both were confirmed unexpired through the GitHub artifact API. They are bounded rehearsal artifacts, not national checkpoints.

The complete local Node suite was also attempted. It stops in the existing TNDS browser harness because this Windows sandbox blocks local HTTP navigation (`ERR_NETWORK_ACCESS_DENIED`) and file replacement can return `EPERM`. The local focused NPTG publication/runtime suite and workflow-contract suite passed. The hosted Ubuntu full suite is the exact-head regression evidence.

The pinned historical source artifacts and raw NPTG XML were verified in hosted CI. No national preparation replay occurred, so no national B0/B, national independent restore, national NPTG materialization or national capacity report exists. The complete combined candidate remains blocked. No national source acquisition, data routing change, publication, deployment, bank activation, production change, main change or PR #56 change occurred.

Proposed inactive Bank A remains A1 SW, A2 SE, A3 EA/NW, A4 NE/WM, A5 EM/Y. Required limits remain 900,000,000 bytes per root and 95 MiB per file. Regional payload sizes, per-root headroom, Bus/NPTG combined footprint, blue/green storage, rollback occupancy, and runner disk usage are unmeasured until a validated national prepared checkpoint exists. Any future partial report must remain explicitly partial while iBus is incomplete.

The retained iBus finding is unchanged: line 110 / pattern 1056 / sequence 1 / stop 20019 is `Pattern.Type 2` and nonproductive; line 166 / pattern 5329 / sequence 52 / stop 25963 is productive and unresolved (`Hail & Ride Rose Bushes`, LBSL `HC880`, SMS `48035`). One unresolved productive reference remains. No NaPTAN identifier inference or route-semantic change was made. ADR-018 remains proposed.

## Engineering Understanding and Professional Competence

### Contract and compatibility decisions

The boundary failure was not a missing national source: it was a JSON field-name disagreement between two independently implemented components. The raw SHA-256 is the content identity. `sha256` and `sourceHash` are compatible names for that same identity only when one field is present or both values agree. Missing/invalid/conflicting values are rejected rather than synthesized. Format/schema version remains separate from raw dataset identity, so a valid older V2 manifest can still be read without upgrading its format solely to repair this interface.

The builder now emits both field names to make the producer contract explicit for existing consumers while retaining compatibility with valid older manifests. It hashes locality sidecars at production time, because generating a fresh hash only in the materializer would bless an altered file as if it were original. The independent publication manifest then records byte length and digest for each copied shard. The materializer hashes the original compressed bytes, then decompresses `.gz` sidecars before JSON structure validation. The runtime compares dataset identity across Bus and NPTG manifests and verifies downloaded payload bytes; app-only preflight and eligibility checks retain their own fail-closed release boundary.

### Representative integration test and earlier test weakness

The new integration test uses actual parser, GTFS preparation and V2 builder functions, not a hand-authored Bus manifest. It sends the builder output directly to the materializer and reconciles the original NPTG XML digest through the builder, refresh-status record and independent NPTG manifest. This makes the test sensitive to the exact field names emitted by production code. Conflict, corruption, missing hash, unsafe path and shard descriptor cases are rejected.

C2's rehearsal edited the generated manifest to add the consumer's expected field and used a different synthetic hash for refresh status. That made the consumer precondition pass without proving agreement at the producer boundary. A source-contract test should not repair producer output inside its setup: the producer's unmodified output must cross the boundary. The new test follows that rule. The historical C2 Actions error remains evidence of the pre-correction failure; hosted C3 results are needed to establish the corrected real-builder path.

### B0/B separation, fault isolation and efficiency

B0 is a recovery point after expensive national preparation and structural validation, but before NPTG materialization, iBus indexing and combined-candidate assembly. It preserves the expensive output and exact source lineage while stating clearly that publication completeness has not been achieved. A later materialization or iBus error can therefore be investigated from a distinct hosted restore without repeating source preparation. B is produced only after NPTG materialization and independent hash/shard validation. These checkpoints preserve diagnostic evidence even when downstream work stops.

The trade-off is storage and artifact retention: durable copies consume Actions artifact allowance and require an explicit restore rehearsal. The new small rehearsal tests the mechanism without duplicating multi-gigabyte national data. A real B0 upload must still be checked against artifact size/retention limits and runner free space before replay. The implementation deliberately does not copy or reacquire national data during this code change.

### Alternatives considered

- Renaming `sha256` to `sourceHash` alone would break valid older V2 consumers. Accepting either name while requiring agreement when both are present preserves compatibility.
- Inserting `sourceHash` in the materializer would hide a missing producer contract and could substitute a guessed value. The correction belongs at the producer boundary and is covered by a real builder test.
- Hashing only when materializing proves copy integrity but not that the source sidecar was unchanged after preparation. Builder-time locality hashes close that gap for newly generated manifests.
- Combining B0 and B would eliminate a durable point before the failing operation. Separate stages preserve the recovery state and prevent an incomplete dataset from being described as complete.
- Restarting preparation after a downstream failure would waste runner time and risk changing source identity. B0 restore isolates downstream recovery from acquisition and preparation.

### Knowledge checks

1. Why is it safe to accept either `sha256` or `sourceHash`, but unsafe to accept both when they disagree?
2. What does the raw XML hash prove that the NPTG schema version does not?
3. Why must locality sidecar hashes be recorded by the builder instead of first being computed during materialization?
4. Which eligibility properties distinguish B0 from B, and what does an independent restore test prove?
5. What additional evidence is needed before a partial Bus/TNDS/NPTG footprint can be called full publication capacity?

### UK-SPEC learning/evidence map

| Area | Evidence from this engineering assignment |
|---|---|
| A — Knowledge and understanding | Analysed JSON producer/consumer interfaces, source digest semantics, schema compatibility and the distinction between format version and dataset identity. |
| B — Design and problem solving | Corrected the narrow metadata interface, designed B0/B state separation, and selected fail-closed behavior for ambiguous provenance and corrupted shards. |
| C — Responsibility, management and leadership | Preserved the single-replay gate, isolated hosted rehearsal from production, and kept Bank B, rollback, Run #75, main and PR #56 outside the change boundary. |
| D — Communication and interpersonal skills | Prepared a handover that separates verified hosted evidence, bounded rehearsal evidence, national-source evidence, and product/release decisions. |
| E — Professional commitment | Added integrity and recovery evidence while explicitly retaining unresolved iBus evidence, capacity limits and release ineligibility. |

These are mappings of Codex's implementation and evidence, not evidence of the Product Owner's personal engineering contributions or competence. The Product Owner retains the explicit decisions about whether to run the conditional historical replay and whether any later candidate is acceptable. No CPD activity is claimed.

## GitHub tooling adoption review

- **Dependabot:** retain the existing configuration.
- **Codecov:** defer pending a separate coverage-policy decision.
- **OpenSSF Scorecard:** defer to a separate security-governance review.
- **Sentry:** defer pending telemetry, privacy, retention and operational ownership decisions.
- **Renovate:** defer while Dependabot remains selected.

No tooling was installed or configured.

## Closeout state

Final implementation head: `4efd8e8c4d4291e80d1ee2852cce1c271f0598e4`, based on exact C2 checkpoint `fcb3495e117a1cf356fa4f1b6ff27a4a8baa306f`. It is pushed to `codex/atlas-auto-updater-au3-c3-20261130`, and exact-head Actions run `46456338756` passed all enabled jobs. A documentation-only closeout commit will be checked at its exact pushed head before final handover. The frozen main SHA remains `8f1d8ae50405ec4acf38dd66d6c8f60896a5649e`; Beta.2 checkpoint `12b2c1425cdf61ba997e9206ce6ffb078f3859a9` and PR #56 remain protected.

**AU-3-C3 ENGINEERING —** PARTIAL (contract, recovery rehearsal and exact-head regression passed; national replay/capacity and iBus gates remain)

**NPTG ROOT CAUSE —** CONFIRMED

**PRODUCER-CONSUMER CONTRACT —** PASS (actual V2 builder output and gzip sidecars materialized by production consumer)

**SOURCE HASH RECONCILIATION —** PASS (pinned raw XML, primary snapshot manifest and C2 refresh status agree)

**REAL BUILDER INTEGRATION TEST —** PASS (hosted Bus preparation/publication suite: 332 tests)

**B0 RECOVERY REHEARSAL —** PASS (hosted B0 create/upload, independent download/restore, injected interruption, NPTG materialization and B verification)

**B0 NATIONAL CHECKPOINT —** INCOMPLETE

**NPTG MATERIALISATION —** PASS for bounded actual-builder and hosted B0 rehearsal data; national replay not run

**B NATIONAL CHECKPOINT —** INCOMPLETE

**INDEPENDENT NATIONAL RESTORE —** FAIL (not executed; no national B0 exists)

**PARTIAL CAPACITY —** UNMEASURED

**IBUS SOURCE CONTRACT —** INCOMPLETE (one unresolved productive reference)

**COMPLETE COMBINED CANDIDATE —** BLOCKED

**EXACT-HEAD REGRESSION —** PASS on implementation SHA `4efd8e8c4d4291e80d1ee2852cce1c271f0598e4`; hosted Node suite and Python suites (332 + 15) passed

**IET HANDOVER —** COMPLETE

**READY FOR AU-4 REVIEW —** NO

**MAIN AND PRODUCTION —** UNCHANGED

**COMPUTER USE —** NOT PERFORMED

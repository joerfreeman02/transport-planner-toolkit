# ATLAS AU-3-C3 — NPTG Contract and Durable Recovery Handover

**Date:** 30 November 2026

**Branch:** `codex/atlas-auto-updater-au3-c3-20261130`

**Base:** `fcb3495e117a1cf356fa4f1b6ff27a4a8baa306f`

## Engineering outcome

The C2 failure is explained by a concrete producer/consumer mismatch. `prepared_data_v2.source_metadata()` names an XML digest `sha256`; the V2 Bus manifest copied that metadata unchanged. The NPTG publication materializer required `sources.nptg.sourceHash`, even though `refresh_bus_data.py` separately wrote the same raw NPTG digest to refresh status as `sourceHash`. Thus the C2 failure occurred at the boundary between the Python V2 manifest producer and the JavaScript NPTG materializer, before iBus processing. C2 had 43,900 locality records across three locality shards and recorded refresh-status hash `f47856a0d84363abf8b7be8d6c2feb76b94464429ce1e222b53399be9d0ffaa0`; that observation indicates prepared locality evidence existed, but is not yet a direct raw XML verification.

New V2 manifests now emit both `sha256` and `sourceHash` aliases with the same hash of the retained raw NPTG XML. They also contain builder-time SHA-256 values for each locality sidecar. The shared browser-safe NPTG contract accepts a valid legacy `sha256`-only or `sourceHash`-only record, canonicalizes case, and rejects absent, malformed or conflicting aliases. The materializer reconciles the prepared Bus source with refresh status, validates path safety and sidecar structure, and compares each sidecar against its builder-time digest before generating the independent NPTG manifest. The NPTG schema/version fields continue to describe format compatibility; the raw source digest identifies the dataset bytes.

Consumers audited and updated include publication staging, the application runtime adapter, app-only release preflight, the Python eligibility finalizer, and AU-3 checkpoint validation. Runtime checks compare the Bus and independent manifest source identities, require exact matching locality-shard maps/descriptors, and verify fetched NPTG bytes against the independent manifest. B checkpoint validation now requires the independent NPTG manifest and every shard, verifies its hash against Bus and refresh status, and rejects missing/extra descriptors, unsafe paths, or altered contents. Capacity measurement remains a byte-footprint operation; it does not imply data validity or publication eligibility.

The previous C2 rehearsal concealed the mismatch by inserting synthetic `sourceHash` data after the real candidate helper and supplied an unrelated refresh-status hash. That test has been corrected to reuse the builder-emitted digest, and a new Python integration test runs the production V2 builder on bounded NaPTAN, NPTG and GTFS fixtures, then passes its unmodified manifest to the production JavaScript materializer. It compares the raw fixture XML digest, V2 metadata, refresh status, independent NPTG manifest and shard hashes, and tests mismatch/corruption rejection. The test is present in the hosted Python suite; it could not be run in this Windows checkout because no Python interpreter is installed (the available `python.exe` is the Microsoft Store shim).

## Durable checkpoint and replay boundary

The new `B0_PRE_NPTG` checkpoint stage captures prepared Bus/TNDS data, embedded locality sidecars, app/status manifests and structural validation before independent NPTG materialization. B0 requires matching status/Bus NPTG identity and exact builder-sidecar hashes, carries exact producer and artifact lineage, and is explicitly `INCOMPLETE_FOR_PUBLICATION_REVIEW_ONLY` with planner, production and publication eligibility false. It cannot be mistaken for B. The B stage remains separate and requires the independently materialized NPTG manifest and payload to validate.

A hosted rehearsal workflow creates and uploads a small B0, downloads it in a separate hosted job, verifies its producer and full content inventory, simulates a downstream interruption, restores B0 without repeating preparation, materializes NPTG, creates/verifies B, and uploads the B evidence. A separate job restores the pinned primary and TNDS source artifacts by their exact IDs, checks GitHub artifact digests and verifies the raw NPTG XML against the snapshot manifest and C2 status digest. The workflow runs only on this C3 branch and does not acquire sources or invoke national preparation.

The C2 authorization for one national replay remains consumed. This assignment permits one new C3 replay only after every integration gate passes. At handover, do not dispatch it unless exact-head hosted regression, the raw source job, independent B0 restore/materialization/B verification, the downstream-recovery rehearsal, and the capacity/runner review have all passed. No C3 national replay has been started by this implementation. The source job is designed to prove the artifact identities; if the pinned raw NPTG XML does not match `f47856a0…0ffaa0`, treat that as an unresolved evidence discrepancy and stop.

Artifact storage admission is still an outstanding operational gate. GitHub-hosted Actions artifact quotas vary by plan; the currently published limits are 500 MB (Free), 1 GB (Pro), 2 GB (Team), and 50 GB (Enterprise Cloud) ([GitHub Actions limits](https://docs.github.com/en/actions/reference/limits)). The repository Actions artifact endpoints expose retained artifact sizes but do not establish the account's applicable plan quota or remaining storage. The read-only repository token available to this assignment does not provide an administrator billing/usage view. Because national B0 is intentionally durable and is created after expensive preparation, its upload cannot be safely assumed to fit. Do not add the `[AU-3-C3-CONTROLLED-REPLAY]` and `[AU-3-C3-ARTIFACT-QUOTA-VERIFIED]` commit markers until an administrator confirms plan quota, current artifact usage, and sufficient headroom for the anticipated B0/B retention. No billing or settings endpoint was bypassed.

## Verification evidence and limits

Local focused checks passed:

- `tests/atlas/nptg-publication-runtime.test.mjs` — passed after adding alias, conflict, missing-hash and altered-shard checks.
- `tests/atlas/nptg-review-runtime.test.mjs` — passed.
- `tests/atlas/app-only-data-preflight.test.mjs` — passed with Bus/status/independent NPTG source identity reconciliation.
- `tests/atlas/prepared-bus-data-adapter.test.mjs` — all 16 tests passed after its legacy V2 fixture was updated to include its actual shard key.
- JavaScript syntax checks for the shared contract, adapter, HTTP client, materializer/publication module and app-only preflight — passed.
- `git diff --check` — passed at the initial implementation checkpoint.

The complete local Node suite was attempted twice. It stops in the existing TNDS browser harness because the Windows environment blocks navigation to its local HTTP server (`ERR_NETWORK_ACCESS_DENIED`); the first attempt also hit the sandbox temp-directory rename restriction. The local failure is environmental and does not establish an application defect. The C3 workflow runs the full deterministic suite headlessly on Ubuntu against the immutable Run #75 manifests, plus all relevant Python tests. Hosted results are required before replay authorization is exercised.

The raw national artifacts have not been downloaded or revalidated from this workstation; the hosted exact-source workflow will attempt that check. No national B0/B exists from this C3 work, no national independent restore or capacity report exists, and the complete combined candidate remains blocked. No national source acquisition, data routing change, publication, deployment, bank activation, production change, main change, or PR #56 change occurred.

Proposed inactive Bank A remains A1 SW, A2 SE, A3 EA/NW, A4 NE/WM, A5 EM/Y. Required limits remain 900,000,000 bytes per root and 95 MiB per file. Regional payload sizes, per-root headroom, Bus/NPTG combined footprint, blue/green storage, rollback occupancy, and runner disk usage are unmeasured until a validated national prepared checkpoint exists. Any future partial report must remain explicitly partial while iBus is incomplete.

The retained iBus finding is unchanged: line 110 / pattern 1056 / sequence 1 / stop 20019 is `Pattern.Type 2` and nonproductive; line 166 / pattern 5329 / sequence 52 / stop 25963 is productive and unresolved (`Hail & Ride Rose Bushes`, LBSL `HC880`, SMS `48035`). One unresolved productive reference remains. No NaPTAN identifier inference or route-semantic change was made. ADR-018 remains proposed.

## Engineering Understanding and Professional Competence

### Contract and compatibility decisions

The boundary failure was not a missing national source: it was a JSON field-name disagreement between two independently implemented components. The raw SHA-256 is the content identity. `sha256` and `sourceHash` are compatible names for that same identity only when one field is present or both values agree. Missing/invalid/conflicting values are rejected rather than synthesized. Format/schema version remains separate from raw dataset identity, so a valid older V2 manifest can still be read without upgrading its format solely to repair this interface.

The builder now emits both field names to make the producer contract explicit for existing consumers while retaining compatibility with valid older manifests. It hashes locality sidecars at production time, because generating a fresh hash only in the materializer would bless an altered file as if it were original. The independent publication manifest then records byte length and digest for each copied shard. The runtime compares dataset identity across Bus and NPTG manifests and verifies downloaded payload bytes; app-only preflight and eligibility checks retain their own fail-closed release boundary.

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
| D — Communication and interpersonal skills | Prepared a handover that separates verified local behavior, pending hosted evidence, national-source evidence, and product/release decisions. |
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

The exact C3 commit, remote branch, exact-head Actions results, and post-push worktree state must be recorded after the authorized push. The frozen main SHA remains `8f1d8ae50405ec4acf38dd66d6c8f60896a5649e`; Beta.2 checkpoint `12b2c1425cdf61ba997e9206ce6ffb078f3859a9` and PR #56 remain protected.

**AU-3-C3 ENGINEERING —** PARTIAL pending hosted exact-head, raw-source and B0 restore results

**NPTG ROOT CAUSE —** CONFIRMED

**PRODUCER-CONSUMER CONTRACT —** PASS for bounded local JavaScript tests; hosted real-builder integration pending

**SOURCE HASH RECONCILIATION —** FAIL pending direct pinned raw XML verification

**REAL BUILDER INTEGRATION TEST —** FAIL pending hosted Python execution

**B0 RECOVERY REHEARSAL —** FAIL pending separate hosted restore

**B0 NATIONAL CHECKPOINT —** INCOMPLETE

**NPTG MATERIALISATION —** PASS for bounded local test fixture; national evidence unavailable

**B NATIONAL CHECKPOINT —** INCOMPLETE

**INDEPENDENT NATIONAL RESTORE —** FAIL

**PARTIAL CAPACITY —** UNMEASURED

**IBUS SOURCE CONTRACT —** INCOMPLETE (one unresolved productive reference)

**COMPLETE COMBINED CANDIDATE —** BLOCKED

**EXACT-HEAD REGRESSION —** FAIL pending hosted run

**IET HANDOVER —** COMPLETE

**READY FOR AU-4 REVIEW —** NO

**MAIN AND PRODUCTION —** UNCHANGED

**COMPUTER USE —** NOT PERFORMED

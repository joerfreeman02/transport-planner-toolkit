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

## Continuation — national recovery and platform assurance (1 December 2026)

This section supersedes the earlier closeout-state block above where the two conflict. The starting checkout was branch `codex/atlas-auto-updater-au3-c3-20261130` at `4a3b83595c5829f90896b4955682d048285d5f2c`, clean, with frozen `main` at `8f1d8ae50405ec4acf38dd66d6c8f60896a5649e`. No replay markers were present. PR #56 and the original Beta.2 checkpoint remain outside this continuation's write scope.

### Administrator storage evidence and replay decision

The Product Owner reports the 1 December account screenshots showed GitHub Free, a $0 subscription, 0.5 GB included Actions storage, 0 GB usage shown for December to date, $0.05 gross and $0.05 included discount, $0 due. The Technical Director confirmed the repository is public. These are accepted as the reported account evidence; they do not by themselves state whether public repository artifact storage is exempt, show the latest accrued storage after GitHub's reporting delay, or guarantee headroom for two new national checkpoints.

GitHub's current billing guide says standard GitHub-hosted runners in public repositories remain free. The same guide lists a 500 MB artifact allowance for GitHub Free and says Actions artifacts share that storage pool with GitHub Packages. The Actions limits table likewise lists 500 MB for Free and says limits may cancel jobs when reached. The public-runner compute exception is clear; the documentation does not clearly describe a public-repository artifact-storage exemption. Storage is reported on an hourly/GB-hour basis, and billing usage can lag by 6–12 hours. [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions) · [Actions limits](https://docs.github.com/en/actions/reference/limits)

Read-only GitHub artifact API inventory returned **16,084,073,583 bytes** of unexpired artifacts after continuation run `46612121112` (all pages, 100/page). This includes pinned primary source artifact `15189771956` at 2,305,014,336 bytes, pinned TNDS artifact `15191935225` at 987,536,309 bytes, and immutable Run #75 candidate artifact `12275615359` at 2,549,732,499 bytes. Continuation run `46612121112` added only a 6,792-byte synthetic B0, 1,392-byte synthetic B manifest, and 1,090-byte preflight report. These bounded files do not predict national checkpoint size. National B0 and B have not been generated, so their exact additional sizes and archive digests are unknown. Existing multi-gigabyte artifact upload/download success is operational evidence only; it does not prove future admission or zero cost.

**Storage admission remains BLOCKED. No replay marker was added, no reservation was consumed, and no national preparation was started.** To clear this gate, the Product Owner needs an administrator billing view or written GitHub/account confirmation that reconciles the unexpired artifact inventory with the displayed 0 GB for December, clarifies whether public-repository artifacts draw from the included 500 MB Actions/Packages allowance, and confirms the proposed B0+B retained storage can be uploaded without paid usage or an upgrade. The evidence must show current accrued/current storage after the reporting window. No artifact deletion, billing change, upgrade or quota override was attempted.

### National B0/B recovery path added (not yet run at national scale)

Inspection found the production compose path creates B0 after structural validation, uploads it immediately, verifies the GitHub artifact identity, then materializes independent NPTG. The later `B_NATIONAL_PREPARED` checkpoint includes NPTG and is uploaded before iBus work. There was no fresh-run job restoring the actual national B0/B artifacts from GitHub. B0 uses hard links where supported, but its upload occurs immediately after construction; no downstream preparation step runs between construction and upload. The artifact is then an independent GitHub archive. The upload condition is now success-only, so a failed or partial B0 construction is not uploaded under the national checkpoint name. A local full checkpoint re-verification now runs after GitHub has accepted B0 and before NPTG processing.

The C3 validation workflow now defines a separate Ubuntu restore job after the one authorized national replay. It retrieves the exact run's B0 and optional B artifact IDs from GitHub, verifies archive digest syntax, non-expiry, producer run and commit, downloads by exact artifact ID, and re-runs the full checkpoint file-inventory/content-hash/stage checks. It also checks the producer attempt and pinned primary/TNDS IDs, digests and source run against the replay authorization. If B is missing, the job still restores and reports B0; it records B as incomplete. The restore job emits evidence in the run summary and does not upload another copy. Replay is restricted to attempt 1 so a GitHub job rerun cannot repeat national preparation. The workflow-contract test asserts this ordering, identity checking and B0-only recovery behavior.

This new national restore path has not executed because storage admission is unresolved. The prior bounded synthetic rehearsal still passed in run `46460022743`; it is not national-scale evidence. The current checkpoint's expected producer/archive identities and the national capacity evidence remain unverified.

### CSS and component ownership — proposed, discovery complete

Read-only inspection found multiple active styling entry points rather than one platform stylesheet:

| Layer/file | Current ownership and evidence | Main risk |
|---|---|---|
| `assets/css/eas-theme.css` | ATLAS brand tokens and global rules for `body`, headings/headers, `.step`, primary buttons, table headers, panels, focus rings and hidden content. | Broad element and generic class selectors, several `!important` rules, and aliases also named for the legacy TPT theme. |
| `atlas/assets/css/atlas-shell.css` | ATLAS shell tokens, responsive shell/layout, shared controls and tables. | Defines overlapping `body`, `main`, buttons, `.step`, table and `th` rules already touched by EAS theme and Bus workspace CSS. |
| `atlas/assets/css/bus-beta-workspace.css` | 37,894-byte Bus workspace sheet; tokens plus shell-like home guidance, stage/step cards, tables and global control rules. | It currently carries platform-looking components and broad selectors; `atlas/index.html` loads it after `atlas-shell.css`, so later equal-specificity declarations win. |
| `assets/css/tpt-theme.css`, `assets/css/shell.css` | Earlier shared Toolkit theme and shell used by standalone modules; expose overlapping generic tokens and controls. | They are not the ATLAS shell contract and must not silently become the new platform layer. |
| `modules/bus/assets/css/bus.css` | Standalone Bus module styling with global `body`, `main`, `button`, `table`, `.panel`, `.step`, `.wide`, and route-specific selectors. | Generic classes overlap Atlas shell and standalone Bus, while stylesheet ordering varies by entry point. |
| `modules/railway/assets/css/railway.css`, `rail-4.2.css` | Railway-specific sheet plus module-level variables; contains global `body`, `.panel`, `.step`, controls and table styles. | Rail has its own competing variable values and global selectors. |

`atlas/index.html` currently loads `eas-theme.css`, Leaflet, `atlas-shell.css`, then `bus-beta-workspace.css`; the standalone Bus and Rail pages load different combinations and order. `eas-theme.css` supplies 33 custom-property declarations, `atlas-shell.css` and Bus workspace each define their own token groups, and Railway defines its own generic `--ink`, `--accent`, `--bg` and related names. This creates cascade/semantic collision risk. The existing stylesheet inventory also includes Site Research, accessibility, drawing-generator and vendor styles, which should remain independent unless a later approved platform review proves shared ownership.

**Proposed architecture decision (not approved):** ATLAS should own one versioned platform token and component layer. It should define semantic tokens (colour roles, spacing, typography, radii, focus, elevation and breakpoints), reset/base rules scoped under an ATLAS root, and accessible shared components for shell navigation, buttons, fields, cards/panels, tables, status/warning/empty/loading states. Each module should own only domain-specific layout and visuals, scoped under a module root such as `[data-atlas-module="bus"]` or `[data-atlas-module="rail"]`. Common mapping utilities may be shared as an independent platform component only after behavior and accessibility contracts are tested. Bus must cease being the implicit platform-style owner; Rail should consume shared ATLAS components instead of copying Bus CSS. Toolkit-wide CSS sharing, repository consolidation and monorepo work are excluded.

Recommended sequence after Beta.2 acceptance/deployment and Technical Director approval: (1) inventory selector ownership and capture existing Bus/Rail/Site Research screenshots at desktop, tablet and mobile widths; (2) define semantic tokens and the ATLAS root scope without changing output; (3) extract shell and common controls/status components behind opt-in classes; (4) migrate Bus in small visual-parity slices; (5) migrate Rail before further feature growth; (6) use screenshot/DOM regressions, keyboard focus and reduced-motion checks at every step; (7) remove duplicate legacy rules only after all entry points pass. CSS migration and visual redesign are not authorized in AU-3-C3.

### Application/data independence and release integration

Existing AU-3/2 workflows and exact-head tests provide code-level separation and several identity checks: review preparation invokes `--acquisition-disabled`, preserves checked-out application version/build, and records repository commit/run in data status; application-only preflight checks the selected application and published data status; the V1 refresh workflow remains a separate data path. These are useful implementation/contract evidence. The hosted exact-head run did **not** execute a production application-only release or a production data-only pointer update, so bidirectional operational independence is **PARTIAL**, not demonstrated. Temporary Actions artifacts remain engineering recovery objects, not production hosting.

Integration recommendation: retain Beta.2 application checkpoint `12b2c1425cdf61ba997e9206ce6ffb078f3859a9` as the product baseline; treat AU-2/AU-3 changes and prepared-data schema changes as separate engineering/data identities; do not relabel the current integrated work, which still reports Beta.1 release metadata, as Beta.2. Before an integrated Beta.2 candidate, Technical Director and Product Owner should approve the source/allowlist relationship, derive an explicit descendant from the protected application baseline, confirm v2 runtime compatibility against immutable Run #75, and rerun Beta.2 browser/Word/export acceptance. A future application-only release must execute without national acquisition/preparation and preserve the selected data pointer; a data-only update must preserve the exact selected app identity and support independent data rollback. The existing V1 weekly production refresh is not evidence of V2 production readiness. Keep V2 production preparation and activation disabled until both operational paths, schema incompatibility handling, rollback and owner acceptance are exercised.

### IET handover extension — understanding and competence

The workflow first checks source identity, prepares review-only Bus/TNDS data, validates structure, then takes a B0 snapshot before it creates an independent NPTG index. B0 preserves prepared Bus/TNDS and raw NPTG locality sidecars plus status and structural evidence. B is a later checkpoint that includes independently materialized NPTG shards. Each checkpoint manifest records a complete file path/size/SHA-256 inventory and a canonical fingerprint, alongside producer repository/workflow/run/attempt/commit, original source artifact IDs/digests, application compatibility and explicit ineligibility. A restore is accepted only if the archive is tied to the exact run/commit, every path and hash matches, and stage-specific source and schema contracts hold.

B0 and B are separate because the NPTG materialization is a downstream transformation with its own validation boundary. If it fails, B0 can still preserve expensive successful Bus/TNDS preparation. Hard links reduce local runner duplication during B0 construction, but a later mutable write to any linked file would also change the checkpoint working tree; therefore upload is adjacent to creation and successful upload is followed by integrity verification before downstream work. GitHub archives are temporary, can expire, and storage is finite; production rollback must use independently managed production storage and immutable release identities.

For UK-SPEC, the work provides possible evidence of Codex implementation in A (data format/hash and compatibility knowledge), B (checkpoint and fault-isolation design), C (workflow sequencing and bounded resource controls), D (this handover's evidence/limitations), and E (integrity, explicit uncertainty and passenger/transport-data responsibility). The CSS proposal also demonstrates the platform/module/data ownership alternatives and their cascade and migration trade-offs. These mappings describe the agent's code and reasoning only. Product-owner confirmations and approvals belong to the Product Owner; they do not prove the Product Owner's personal engineering competence, contribution, CPD hours or registration. No national-scale recovery, manual acceptance or production operation has been performed in this continuation.

Comprehension questions for review:
1. Which data files and evidence does B0 preserve that allow the team to avoid repeating national preparation?
2. Why can B0 pass its integrity checks while still being ineligible for planner or publication use?
3. Which exact identities must agree before a restored artifact can be trusted as the output of the authorized replay?
4. Why is a separate restore runner useful, and what does it still fail to prove until a national replay occurs?
5. Which CSS layer should own semantic colours and controls in the proposed ATLAS architecture, and what should remain module-specific?

### Current continuation status (authoritative)

Exact-head hosted run `46612121112` passed on `8ca6416b00f6ad2c1074d354b7291c452cd879fb`: the complete deterministic ATLAS Node suite against immutable Run #75; all 332 Bus preparation/publication Python tests; all 15 review/source-integration Python tests; pinned primary/TNDS artifact IDs/digests and raw NPTG XML SHA; inactive Bank A preflight; bounded synthetic B0 upload and separate-runner restore; interruption recovery; NPTG materialization; B verification; and the new national recovery workflow contract. The C3 reservation, national replay and new national independent-restore jobs were all skipped because the commit contained no replay markers. The exact-head hosted run added only the three small bounded artifacts listed above. A local full Node-suite attempt stopped at the existing Windows TNDS browser harness because the sandbox denied an atomic rename with `EPERM`; the hosted Ubuntu suite passed. Focused local application/data and new workflow contract tests also passed. No national replay or capacity measurement has occurred. No source acquisition, data routing change, production publication/deployment, bank activation, version/build change, main change, PR #56 change, billing change, artifact deletion or Computer Use occurred.

**AU-3-C3 ENGINEERING —** PARTIAL

**STORAGE ADMISSION —** BLOCKED

**C3 NATIONAL REPLAY —** NOT EXECUTED

**B0 NATIONAL CHECKPOINT —** INCOMPLETE

**B0 INDEPENDENT NATIONAL RESTORE —** NOT RUN

**NPTG NATIONAL MATERIALISATION —** NOT RUN

**B NATIONAL CHECKPOINT —** INCOMPLETE

**B INDEPENDENT NATIONAL RESTORE —** NOT RUN

**PARTIAL CAPACITY —** UNMEASURED

**FIVE-ROOT CAPACITY —** UNMEASURED

**APPLICATION/DATA INDEPENDENCE —** PARTIAL

**APPLICATION-ONLY NO-ACQUISITION CONTRACT —** INCOMPLETE (code and workflow contracts exist; live application-only release not executed)

**DATA-ONLY APPLICATION-PRESERVATION CONTRACT —** INCOMPLETE (identity guards exist; live data-only update not executed)

**ATLAS SHARED CSS ARCHITECTURE —** PROPOSED / DISCOVERY COMPLETE

**CSS MIGRATION —** NOT AUTHORISED

**IBUS SOURCE CONTRACT —** INCOMPLETE (productive Service 166 / pattern 5329 / sequence 52 / stop 25963 remains unresolved; ADR-018 remains proposed)

**COMPLETE COMBINED CANDIDATE —** BLOCKED

**PRODUCTION PREPARATION PATH —** UNRESOLVED

**INTEGRATED BETA.2 IDENTITY —** UNRESOLVED

**EXACT-HEAD REGRESSION —** PASS on `8ca6416b00f6ad2c1074d354b7291c452cd879fb`, hosted run `46612121112` (Node suite plus 332 + 15 Python tests; exact Node aggregate not reported by runner)

**IET HANDOVER —** COMPLETE (with national recovery and CSS platform proposal explicitly marked unverified/proposed)

**READY FOR AU-4 REVIEW —** NO

**MAIN AND PRODUCTION —** UNCHANGED

**COMPUTER USE —** NOT PERFORMED

**Remaining Product Owner administrator requirement:** reconcile current public-repository Actions artifact storage and billing after the reporting delay; confirm effective free/public artifact headroom and that retaining the forthcoming national B0+B pair cannot incur paid usage. Until documented, do not add either replay marker.

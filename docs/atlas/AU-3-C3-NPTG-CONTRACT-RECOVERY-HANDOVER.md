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

The C2 authorization for one national replay remains consumed. The earlier C3 readiness decision withheld a replay because national capacity had not yet been measured; no C3 replay reservation or national replay had been started. The earlier two-marker rule is superseded by the joint TD and Product Owner authorization recorded in the latest supplement below. The exact national capacity remains unverified and must be measured by the single controlled attempt; no quota-verification claim is permitted.

## Production path and integrated Beta.2 identity remain open

The separate `atlas-bus-data-refresh.yml` V1 weekly production/publication path has not been converted into, or proven equivalent to, a complete V2 updater path. AU-3-C3 does not change that production route or make a review-only V2 candidate production-eligible. The original Beta.2 application checkpoint remains `12b2c1425cdf61ba997e9206ce6ffb078f3859a9`; the AU-2/AU-3 runtime integration and prepared V2 metadata are separate identities. The V2 preparation path still carries Beta.1 release metadata (`2.0.0-beta.1` / `ATLAS-2.0.0-beta.1-20261025`). No renaming or release-identity consolidation was performed. A future integrated Beta.2 identity requires an explicitly approved descendant of the original checkpoint, traceable AU-2/AU-3 changes, and rerun Beta.2 acceptance evidence with Product Owner and Technical Director approval.

Before the joint authorization, artifact storage admission was treated as an outstanding operational gate. GitHub-hosted Actions artifact quotas vary by plan; the published limits are documented at [GitHub Actions limits](https://docs.github.com/en/actions/reference/limits). Retained artifact sizes and historical zero-net billing did not establish the exact account quota or future national archive headroom. The joint authorization accepts that technical uncertainty for one attempt while preserving $0 budgets and usage blocks. It does not claim the archive will fit, and no billing or settings endpoint was bypassed.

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

## Administrator evidence follow-up — zero-cost storage and replay approval (1 December 2026)

This follow-up supersedes the previous storage-admission conclusion that relied on the nominal Free allowance alone. It uses the supplied November CSV and the two supplied screenshots; those account materials were supplied by the Product Owner. The CSV was independently summed in this checkout. I did not access or independently inspect the private GitHub billing dashboard.

### Reconciled usage and financial controls

The November CSV contains 64 records; all 64 have `$0` net amount. Recomputed totals are:

| Scope | Actions Linux | Actions storage | Gross usage | Discount | Net |
|---|---:|---:|---:|---:|---:|
| Account | 770 min; $4.620 | 9,305.217674157 GB-hours; $3.126738874 | $7.746738874 | $7.746738874 | $0 |
| `transport-planner-toolkit` | 749 min; $4.494 | 9,305.034834095 GB-hours; $3.126677587 | $7.620677587 | $7.620677587 | $0 |

The repository’s storage usage averages **12.923659 GB** over November (GB-hours divided by 720 hours). This is historical metered usage, not an instantaneous size. The December 1 account screenshot rounds storage gross to $3.13 and billed to $0. The separate budget screenshot shows an Actions budget of $0 with “Usage blocked”; Packages, Git LFS, Codespaces and AI Credit SKUs also show $0 budgets and blocked status. The Product Owner also reports GitHub Free and a $0 subscription. These screenshots are account-specific evidence supplied by the Product Owner, not direct GitHub API observations. No billing setting was changed.

This is materially stronger than the earlier evidence: the repository was actually metered for over 9,305 GB-hours of storage, and the supplied account report shows the full gross storage value discounted with no net charge. The account’s $0 Actions budget and blocked-usage state is a financial safeguard against an uncovered bill, as represented in the supplied screenshot. It could also stop a future upload or job if GitHub treats that operation as blocked usage. It does not turn a failed upload into an admitted checkpoint. No additional expenditure was incurred or authorised.

The official documentation continues to distinguish free standard runner compute in public repositories from artifact/storage allowances and hourly billing. It lists 500 MB as the Free artifact-storage allowance and says Actions artifacts share the allowance with Packages. [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions) · [Actions limits](https://docs.github.com/en/actions/reference/limits). The observed account data now establishes full discounting at the historical volume actually consumed; it does not establish a public-repository exception for every future upload or unlimited storage. The evidence supports **zero-cost financial protection at observed historical usage**, subject to the budget block, while exact future technical admission remains unverified.

### Current artifact and runner evidence

The GitHub Actions artifact API currently reports **16,084,082,849 bytes** in unexpired repository artifacts. The retained primary snapshot `15189771956` is 2,305,014,336 bytes, unexpired through 25 February 2027, digest `sha256:0ce5d2e363e1ac44786bc5f384a9f71f809940207bd7cb1e91dff8a9c5c1fe5c`. The retained TNDS snapshot `15191935225` is 987,536,309 bytes, unexpired through 25 February 2027, digest `sha256:201c2b47e2ee8c817f48ddc21b843528e5d62f76c386659d2d0196b4c09e482d`. The immutable Run #75 review candidate artifact `12275615359` is 2,549,732,499 bytes, unexpired through 18 January 2027, digest `sha256:5cad24e0a47a4c77a8ec8616d746bf9f538404420fcb9505f297607632e1a471`. The latest exact-head hosted run restored the pinned primary and TNDS artifacts and the frozen Run #75 candidate successfully.

These records show that GitHub has admitted and retained multi-gigabyte artifacts and that the current store exceeds the earlier 16 GB inventory by the small artifacts from the exact-head validation. The Run #75 archive is a planning reference only, **not** a measured size or safe upper bound for B0 or B. No national B0/B archive exists; their compressed size, combined retention increment and exact archive digest are unknown. No artificial filler or redundant storage rehearsal was performed: a further small upload would add no useful information, while re-uploading Run #75 would duplicate multi-gigabyte evidence without testing the actual national checkpoint.

The existing workflow records runner free disk at start and during preparation. It gates primary materialization on `2 × source bytes + 1 GiB` free space, and TNDS extraction on `compressed source bytes + 3 × largest expanded region + 3 GiB reserve`. Actual source expansion, runner free space and peak working-space values for this national snapshot have not been measured in a C3 replay. These existing guards are appropriate and remain unchanged.

### Admission and authorization decision

**Financial spending protection: PASS based on Product Owner supplied account evidence.** November Actions storage and Linux usage netted to zero; the supplied screenshot shows a $0 Actions budget and blocked usage. This provides a strong no-charge safeguard, but if GitHub blocks an upload, the artifact must remain unverified and the replay must not continue as though B0 were durable.

**Technical admission of the exact national B0+B pair: PARTIAL / NOT ESTABLISHED.** Existing public-repository artifacts and a 2.55 GB single candidate prove successful admission at substantial historical scale. The national checkpoints have not yet been generated or sized; future upload acceptance cannot be guaranteed from November billing evidence alone. Actual runner capacity is guarded by workflow checks but not measured for this national source snapshot. At the previous checkpoint, neither replay marker had been added; the joint authorization below now approves one measured attempt without claiming capacity is already verified.

**National replay approval: NOW GRANTED for one attempt by the 1 December 2026 joint TD/PO instruction.** C2 remains consumed; the separate C3 reservation is still unused. No national replay has yet begun. If the $0 usage block prevents a national checkpoint upload, the attempt must stop at that failed upload, retain any verified recovery evidence, and report the exact result; no paid workaround or automatic retry is allowed.

### Current repository and test status

Before the documentation follow-up, head was `0bda203fe879faead73115eb4786b27ea3e0c291`; the documentation commit is `7bde3da6e844af5b963ad7b87912387dc4df35fa` on branch `codex/atlas-auto-updater-au3-c3-20261130`. Frozen `main` remained `8f1d8ae50405ec4acf38dd66d6c8f60896a5649e`. PR #56 remained open/draft with head `12b2c1425cdf61ba997e9206ce6ffb078f3859a9` and base `main`. Run `46626169495` on `7bde3da` passed the exact-SHA deterministic regression job, pinned-source integrity and bounded B0/B recovery, but the overall workflow failed in the read-only provisioned Bank A preflight: the existing TNDS B/B4 site-health marker returned HTTP 503. Without any Bank B change or workaround, subsequent exact-head run `46627517139` passed the read-only preflight, pinned-source integrity, exact-SHA regression and bounded B0/B recovery. Thus the prior 503 was transient and is retained as run history, not a current preflight failure. Neither run executed a national replay, reservation or national recovery. The exact source/code recovery implementation was last changed at `8ca6416b00f6ad2c1074d354b7291c452cd879fb` and passed in run `46612121112`; `0bda203` also passed all enabled jobs in run `46613226316`.

### Zero-cost IET explanation and knowledge check

The CSV separates gross metered value, discounts and net expenditure. A usage line can therefore show several dollars of gross value and still cost $0 after discounts. Storage is accumulated in GB-hours: 9,305 GB-hours over a 720-hour month corresponds to roughly 12.92 GB on average; it is not a claim that the store had exactly that size at every moment. The API’s current artifact bytes are an instantaneous retained-object inventory. Neither figure alone predicts whether a new archive will upload. A zero-dollar budget with “usage blocked” protects against an unapproved bill, but may prevent the upload needed to create a durable recovery point. The workflow must verify B0 before proceeding, and GitHub Actions artifacts remain temporary engineering recovery—not permanent production hosting.

The actual alternatives considered remain: rely on the nominal Free allowance (insufficiently reconciled with observed public-repository use); assume public artifacts are unlimited (unsupported); perform another small synthetic upload (already proven and not representative); or use the existing observed billing and artifact evidence, retain zero-dollar blocking, and require exact B0/B size and upload verification during the one approved replay. The last option avoids speculative extra storage and financial changes while preserving the existing recovery design. It still leaves the precise national artifact admission unknown until a separately approved attempt.

Knowledge check for Product Owner review:

1. Why does `$3.13` gross storage usage alongside a `$0` net amount demonstrate historical zero cost without proving future upload capacity?
2. How do 9,305 GB-hours relate to, and differ from, the API’s 16.08 GB current artifact inventory?
3. What must be verified before the workflow may proceed from B0 into NPTG materialisation?
4. What would the zero-dollar “usage blocked” budget do if a future checkpoint upload is not admitted?
5. Why can the 2.55 GB Run #75 artifact guide planning but not serve as a national B0/B size guarantee?

The UK-SPEC A–E evidence map earlier in this handover remains applicable. This reconciliation is an opportunity for Product Owner learning about metering, discounts, controls and capacity evidence, not proof of personal engineering competence. The CSV arithmetic was independently recomputed from the supplied file; the dashboard settings and screenshot values remain Product Owner-supplied evidence. No personal CPD hours or competence are claimed.

### Latest status (supersedes previous storage/replay statuses above)

**ZERO-COST INFRASTRUCTURE REQUIREMENT — PARTIAL** (zero net charge established at observed scale; future national artifact admission remains conditional)

**FINANCIAL SPENDING PROTECTION — PASS, REPORTED** (November all-net-zero CSV; supplied $0 Actions budget shows blocked usage; dashboard not independently inspected)

**ADDITIONAL EXPENDITURE — NO PAID RESOURCES SELECTED** (no billing change, upgrade, payment change or paid runner; final billed telemetry for the current run is not independently available)

**CONTROLLED ATTEMPT ADMISSION — STOPPED AT RESERVATION DURABILITY CHECK** (joint TD/PO approval; admission correction passed on `400c1968c5615bb6fb731d7cbf0bf391a2bdf3ff` in run `46651409004`; final attempt's preflight, regression, source integrity and bounded recovery passed, but post-upload reservation digest comparison failed; the reservation artifact remains durable)

**TECHNICAL STORAGE ADMISSION — PARTIAL / NOT ESTABLISHED FOR NATIONAL B0+B** (16.084 GB current repository artifacts and 2.549 GB Run #75 artifact are admitted; national archive sizes and actual disk headroom are unknown)

**C3 NATIONAL REPLAY AUTHORISATION — ONE ATTEMPT CONSUMED AT RESERVATION** (joint TD/PO instruction dated 1 December 2026; workflow run `46652126883`, attempt 1, uploaded the durable reservation before verification failed)

**C3 NATIONAL REPLAY — NOT STARTED** (reservation durability verification failed before national preparation; replay and national independent-restore jobs were skipped; no retry is authorized)

**B0 NATIONAL CHECKPOINT — INCOMPLETE**

**B0 INDEPENDENT NATIONAL RESTORE — NOT RUN**

**NPTG NATIONAL MATERIALISATION — NOT RUN**

**B NATIONAL CHECKPOINT — INCOMPLETE**

**B INDEPENDENT NATIONAL RESTORE — NOT RUN**

**PARTIAL CAPACITY — UNMEASURED**

**FIVE-ROOT CAPACITY — UNMEASURED**

**IBUS SOURCE CONTRACT — INCOMPLETE** (productive Service 166 / pattern 5329 / sequence 52 / stop 25963 unresolved; ADR-018 proposed)

**COMPLETE COMBINED CANDIDATE — BLOCKED**

**APPLICATION/DATA INDEPENDENCE — PARTIAL** (contracts and identities exist; no live application-only release or data-only production update executed)

**APPLICATION-ONLY NO-ACQUISITION CONTRACT — INCOMPLETE**

**DATA-ONLY APPLICATION-PRESERVATION CONTRACT — INCOMPLETE**

**PRODUCTION PREPARATION PATH — UNRESOLVED**

**INTEGRATED BETA.2 IDENTITY — UNRESOLVED**

**ATLAS SHARED CSS ARCHITECTURE — PROPOSED / DISCOVERY COMPLETE**

**CSS MIGRATION — NOT AUTHORISED**

**EXACT-HEAD REGRESSION — PASS** (job `exact-sha-regression` in run `46651409004` on `400c196`; 332 + 15 Python suites and complete deterministic Node suite passed)

**EXACT-HEAD AU-3-C3 VALIDATION WORKFLOW — FAIL AT RESERVATION** (run `46652126883`, attempt 1, head `94e92595c6d4db8da188b5f477251791cd72f516`; preflight, regression, pinned-source integrity and bounded recovery passed; reservation upload succeeded but its API identity check failed; national replay and national restore skipped. Admission-only validation run `46651409004` passed. The earlier transient B4 HTTP 503 cleared in run `46627517139` without a Bank B change.)

**IET HANDOVER — COMPLETE** (this evidence update is recorded; dashboard evidence provenance is explicit)

**GITHUB TOOLING ADOPTION REVIEW — COMPLETE** (Dependabot retained; Codecov, Scorecard, Sentry and Renovate deferred; no tooling installed)

**READY FOR AU-4 REVIEW — NO**

**MAIN AND PRODUCTION — UNCHANGED**

**COMPUTER USE — NOT PERFORMED**

**Next action:** stop. The single C3 reservation is consumed, and the national replay did not start. Do not rerun or bypass the durability check under this authorization. Any future recovery decision requires a separate explicit authorization; no next sprint is started here.

## Joint TD and Product Owner authorization — 1 December 2026

The Technical Director's written decision and Product Owner instruction authorize **one** controlled C3 national historical replay from approved starting checkpoint `d51b72b447d6e84fcc7d2d890ef872b3f2eaec1f`, after exact-head validation of the admission-contract correction. Latest verified hosted run `46628488369` passed on that starting checkpoint. Frozen `main` (`8f1d8ae50405ec4acf38dd66d6c8f60896a5649e`), Beta.2 application checkpoint (`12b2c1425cdf61ba997e9206ce6ffb078f3859a9`), draft PR #56, and immutable Run #75 remain protected.

The authorization accepts the technical risk that national B0/B artifact upload may be rejected. It does not assert national capacity or unlimited storage is proven. The November usage evidence shows zero net charges at observed scale; the Product Owner supplied screenshot shows a `$0` Actions budget with usage blocked. Keep all budgets and blocks unchanged. No paid runner, upgrade, external storage, artifact deletion, retention change, billing setting change, or workaround is allowed. A rejected upload stops the flow at that checkpoint and is an acceptable engineering outcome.

The admission correction replaces the old `[AU-3-C3-ARTIFACT-QUOTA-VERIFIED]` requirement with `[AU-3-C3-ZERO-COST-ATTEMPT-APPROVED]`. The old quota marker must not be used: actual national sizes remain unknown until generated. The existing `[AU-3-C3-CONTROLLED-REPLAY]` marker, exact C3 branch, separate durable single-use reservation, required passing preflight/regression/source-integrity/bounded-recovery jobs, and attempt-1 restriction remain. Reservation and replay are gated to the approved branch and first workflow attempt; the durable reservation check refuses a second reservation. The independent restore still runs only after a replay was actually admitted and retains B0 recovery if downstream B is absent. The admission amendment is validated in an unmarked hosted run before a separate marker-bearing descendant can consume the authorized attempt.

The only source inputs authorized are the retained primary and TNDS snapshots from run `45980750752`, artifact IDs `15189771956` and `15191935225`, with their pinned archive digests and the retained NPTG XML SHA-256 already recorded above. Do not reacquire national sources. No serving-semantics changes, bank activation, publication, deployment, production preparation, main change, PR #56 change, version/build change, AU-4, or Computer Use is authorized.

### Engineering understanding and professional competence

The decision permits one measured attempt because actual national checkpoint sizes cannot be known before creating them. Historical billing and the `$0` usage block address financial exposure; they do not prove technical storage admission. B0 is created and structurally validated after preparation, uploaded, and verified before NPTG work; B is created after materialisation. A separate hosted job downloads by exact artifact IDs and checks digests, producer run/commit/attempt, stage and complete file inventory. This makes the recovery evidence independent of the original runner. The amendment changes only how the authorized zero-cost attempt is represented. It preserves the replay marker, exact-branch and attempt gate, single-use reservation, pinned source identities, B0-before-NPTG order, integrity checks and recovery path.

This attempt did not reach national preparation, so it provides no national checkpoint-size, runner-capacity, five-root or national restore evidence. The iBus Service 166 / pattern 5329 / sequence 52 / stop 25963 reference remains unresolved; it must stay explicitly incomplete and cannot be inferred or fabricated. Alternatives included waiting indefinitely for pre-execution sizes, trying another small synthetic upload, assuming public artifacts are unlimited, or enabling paid storage. The approved attempt used existing evidence and preserved the financial block, then stopped at the failed reservation identity check. The earlier five-question knowledge check and UK-SPEC A–E evidence opportunities remain; they support review and learning, not a claim of the Product Owner's personal competence or CPD.

### Authorized run result — 1 December 2026

The single marker-bearing descendant was `94e92595c6d4db8da188b5f477251791cd72f516`; hosted run `46652126883`, attempt 1. The unmarked admission-validation run `46651409004` on parent `400c1968c5615bb6fb731d7cbf0bf391a2bdf3ff` passed first. In the authorized run, provisioned-storage preflight, exact Run #75 regression (332 Bus preparation/publication Python tests, 15 review/source-integration Python tests and the full deterministic ATLAS suite), pinned primary/TNDS/NPTG source integrity, and bounded synthetic B0/B creation, upload, independent restore and verification all passed. No sources were reacquired.

The `c3-national-replay-reservation` job created and uploaded artifact `15491061602`, `atlas-au3-c3-national-replay-reservation`, 454 bytes, digest reported by the artifact API as `sha256:178a09de8f70eb4c2d24edab5ef3e5def8d0832f7414d4c0f5e35336b274a817`, attached to run `46652126883` and commit `94e92595c6d4db8da188b5f477251791cd72f516`. The upload step succeeded. The following “Verify C3 replay reservation is durably recorded” step failed with `C3 replay reservation failed its GitHub durability identity check.` The workflow output variable was the bare digest `178a09de8f70eb4c2d24edab5ef3e5def8d0832f7414d4c0f5e35336b274a817`, while the API reports that digest with the `sha256:` prefix; the implementation compares the two strings directly. This explains the exact gate failure. The artifact remains present and unexpired; do not delete it or attempt another reservation.

Because the reservation job failed, `c3-national-historical-replay` and `c3-national-independent-restore` were skipped. National source preparation, national B0, NPTG national materialisation, national B, independent national restore and national capacity measurements did not occur. The small rehearsal B0/B artifacts from this run are synthetic test evidence, not national checkpoints. The `$0` budgets, usage blocks, protected artifacts, main, PR #56, Bank B and production were not changed. No paid resource was selected; final billed expenditure for this run has not been independently confirmed from billing telemetry. The C3 single-use reservation is now consumed. This is the terminal outcome of the authorized attempt; there was no retry or workaround.

## AU-3-C4 continuation — artifact identity and conditional recovery (1 December 2026)

The C3 reservation defect was corrected in the narrow C4 continuation. The shared strict digest/identity helper is applied to reservation, national B0, national B, pinned source metadata, and checkpoint provenance. Exact-head hosted run `46674342302`, attempt 1, commit `754ed6c5360e6cc37266e2fc2d4eea7ceca05a68`, passed the full Run #75 regression, storage preflight, pinned-source integrity, B0 creation/upload, independent B0/B rehearsal, bounded real upload/API integration for reservation/B0/B, and separate-runner artifact restoration. The restore initially exposed an artifact nesting assumption; the corrected job locates the exact expected filename under the download root and now passes. Local targeted tests also pass: digest identity 13/13, C4 replacement admission 7/7, checkpoint verification 8/8, and workflow-contract suite.

Original C3 reservation artifact `15491061602` remains unexpired and preserved with its original run `46652126883` and commit `94e92595c6d4db8da188b5f477251791cd72f516`. GitHub still reports the original reservation job failed and both national replay and independent restore skipped. No national preparation was started in that C3 attempt.

The joint TD/PO conditional approval is recorded as a separate consumed-single-use C4 manifest, `docs/atlas/AU-3-C4-REPLACEMENT-AUTHORIZATION.json`, bound to successful integration run `46674342302`, direct parent `754ed6c5360e6cc37266e2fc2d4eea7ceca05a68`, the preserved C3 reservation, and pinned source artifacts from run `45980750752`. Its one direct-child workflow was run `46676153059`, attempt 1, at `8e658bf1bae227c9e41443d01002e09173f44425`. Run #75, storage preflight, pinned sources, and B0/B rehearsal passed. Replacement-reservation creation then failed before artifact upload with `KeyError: 'EVENT_BEFORE'`; the step used an environment value only declared in the preceding step. No replacement reservation artifact was retained, and C4 national replay/restore were skipped. National preparation did not start. The consumed authorization is not retried. See [AU-3-C4-ARTIFACT-IDENTITY-AND-RECOVERY-ASSURANCE.md](AU-3-C4-ARTIFACT-IDENTITY-AND-RECOVERY-ASSURANCE.md) for implementation detail, exact probe artifact IDs/digests, IET handover, UK-SPEC evidence opportunities, and the current national/capacity/iBus limitations.

### Friday authorization and correction — 4 December 2026

The 4 December joint TD/Product Owner instruction supersedes the prior no-retry decision only to permit one fresh controlled national historical attempt after a corrected hosted reservation rehearsal and exact-head gates pass. The earlier run remains a closed failure; the correction reads GitHub's actual push-event `before` SHA from `GITHUB_EVENT_PATH`, verifies event head against `GITHUB_SHA`, and binds the national reservation to the checked-out direct parent. Rehearsal mode remains non-consuming and proves upload, GitHub API identity and exact-ID restore on a separate runner; national mode is a distinct marked, attempt-1-only path with a consumed single-use reservation that must be restored and checked before replay. Local artifact identity 13/13, checkpoint 8/8, C4 13/13 and the isolated scale-test fixture rerun 1/1 passed. The first hosted run `47298344267` failed in the Run #75 JavaScript workflow-contract test because it still expected the retired marker; storage preflight and B0/B passed, but reservation integration and national replay/restore were skipped. A separate correction updates that contract and makes the scale fixture branch-relative; a corrected exact-head hosted rerun remains pending. No national attempt has been consumed, and no national retry is authorized if any gate fails. Production remains separately blocked by main run `46472117100`: the current validator requires three TNDS Bank B roots although production configuration supplies five, and the deterministic test job lacks the Playwright import; deployment was skipped. See the C4 handover for the production path and the IET/UK-SPEC questions.

**Latest verification:** the corrected branch-relative contract passed full hosted run `47299884265`, commit `0c81a9cb194840dafbc0e6f61cd9516513c70f6b`, including Run #75, all Bus-data/review Python suites, retained source identity, storage preflight and B0/B exact-ID restore. The non-consuming reservation probe (`15823951890`, `sha256:2470a941135ffb51e8bce02adeb83d79d682446c69cdd12ad82aec1414ec4fbc`) passed API identity and separate-runner content restore with authorization consumption false. New manifest `AU-3-C4-REPLACEMENT-2026-12-04-01` binds the one authorized direct-child attempt to that exact run/commit. The national attempt remains pending; no source reacquisition occurred. It must not start unless its reservation validation succeeds, and a failure ends the authorization without retry. Production blockers remain separate and unchanged.

**Final attempt result:** the sole direct-child run `47301404851`, commit `a2af14e3a3fe4ba107ebf3edbc405710fab52c01`, passed current-head regression, storage and B0/B gates. Its consumed C4 reservation was uploaded and passed GitHub API identity (`15825491457`, 696 bytes, `sha256:c27587500dafc935e644895fff713639d88d042a73cb40cecaac9269494d136f`) but exact-ID `actions/download-artifact` immediately returned `Not Found`. Restored-content validation, national replay and independent national restore were skipped; national preparation did not begin. The durable artifact remains preserved and unexpired. The one authorization is terminal; no rerun, alternate download path or further national attempt is authorized. See the C4 handover for the exact error, retention/expiry and IET/UK-SPEC questions.

### Friday REST admission update — 4 December 2026

The Product Owner/Technical Director Friday delivery recovery instruction supersedes only the prior terminal stop to authorize one new, separately identified national historical attempt after non-consuming admission succeeds. Run 47308670419 at a71b7a640e6c56e16eb76dbbc7202083e57d2f9c passed the exact Run #75, source identity, preflight, B0/B recovery and full Python/Node checks. It retrieved and checked the same historical reservation artifact 15825491457 by supported REST download, SHA-256 c27587500dafc935e644895fff713639d88d042a73cb40cecaac9269494d136f, ZIP integrity, and exact reservation content. National replay remained skipped in that rehearsal.

New authorization AU-3-C4-REST-REPLACEMENT-2026-12-04-02 binds the one direct-child run to that exact successful rehearsal commit/run. It uses no newly uploaded reservation archive; the consumed manifest and exact GitHub run summary preserve single-use evidence. Any gate failure ends this authorization. There is no rerun, second attempt or fresh source acquisition. See AU-3-C4-ARTIFACT-IDENTITY-AND-RECOVERY-ASSURANCE.md for exact archive evidence, the actual national outcome/capacity section, and the AU-1/main release reconciliation.

**Terminal national result — 4 December 2026:** the single authorized direct-child run was `47309800362`, attempt 1, commit `445e4db79f6c3243d571e3446b01c3a9f412d379`. Admission, exact-head Run #75 (full deterministic ATLAS, 365 Bus-data/publication Python tests, 15 review/source-integration tests), preflight and synthetic B0/B recovery passed. The national job restored the pinned primary artifact `15189771956` from run `45980750752` but failed before TNDS restore or preparation with `ModuleNotFoundError: No module named 'artifact_identity'` in the inline primary-manifest validator; the step lacks `PYTHONPATH=tools/atlas-bus-data`. Independent national restore then found no national B0. No national B0/B checkpoint, national restore, candidate or capacity evidence was produced. The consumed authorization is terminal: no retry, workflow rerun or workaround. No fresh source acquisition, main/PR #56/production/Bank B/live routing/deployment change or paid service was used. See the C4 handover's “Sole national attempt result” for complete job IDs, artifact IDs/digests, boundaries, IET questions and UK-SPEC A–E opportunities.

## AU-3-C4 national completion continuation — 4 December 2026

The workflow module-path correction and its exact runtime test passed exact-head rehearsal run `47316613602` on `0427a9a6b355c20dce7621e8a7ac49aef5e54749`: immutable Run #75/full deterministic ATLAS, 369 Bus-data Python tests, 15 review/source-integration Python tests, read-only preflight, pinned historical source integrity, synthetic checkpoint recovery and REST artifact admission all passed.

The separately authorized one-use national attempt was run `47318198836`, attempt 1, commit `03ed509328466c222c9b48330ad5fe948b45ac32`, directly descended from that rehearsal. Restored pinned primary/TNDS inputs were prepared and structurally validated; NPTG was materialized from locality shards; national B0 and B were uploaded and verified; partial pre-iBus capacity evidence was preserved. Independent restore job `145025569716` successfully verified both national checkpoints. B0 is artifact `15837683104` (2,589,676,635 bytes; `sha256:51d6dbe62827ac2ae649e2b47ca9e1c87a3ad36739594c968545cca701df183c`) and B is artifact `15839250365` (2,590,976,838 bytes; `sha256:d0af8dd6169c559c09ebe27b36f153fe33b40aff15748c53ba6e22470bfbdf25`).

The all-lines official TfL iBus index step failed, so full-candidate capacity, candidate checkpoint, full-candidate audit and downstream replay were skipped. Its exact exception was not recoverable from the GitHub connector logs. The older retained source evidence still establishes a missing NaPTAN identifier on one productive line 166 pattern record; do not assume that was the cause of this run’s failure. The full handover, source resolution and release blockers are in [AU-3-C4-ARTIFACT-IDENTITY-AND-RECOVERY-ASSURANCE.md](AU-3-C4-ARTIFACT-IDENTITY-AND-RECOVERY-ASSURANCE.md).

No fresh BODS/TNDS acquisition occurred; the national source artifacts were restored by their pinned IDs. The iBus builder refreshed TfL root metadata and attempted official-source preparation with a fresh runner cache. No publication, production routing, Bank B change, main change, merge, tag, release, deployment or paid service occurred. Frozen main remains `8f1d8ae50405ec4acf38dd66d6c8f60896a5649e`; PR #56 remains open, unmerged and draft.

The exact one-use authorization is consumed. There is no further national retry in this assignment. Dependabot remains configured; Codecov, OpenSSF Scorecard and Sentry remain deferred; Renovate remains deferred in favour of Dependabot. No tooling was installed.

## Independent capacity evidence and iBus checkpoint continuation — 4 December 2026

The Technical Director independently verified pre-iBus artifact `15837813216`, archive SHA-256 `sha256:850cc3b30ed89c7d73054a949c516c49f436bc3bf4669984ad7d682c43881090`. Measured historical values: Bus `254871118` bytes; NPTG `1301242`; combined Bus/NPTG `256172360`; TNDS `3467567444`; largest Bus payload `23699514`; largest TNDS file `13401289`; runner available disk `73513553920`. Proposed Bank A root projections are A1 `813161061`, A2 `773795665`, A3 `707619811`, A4 `482795374`, and A5 `748800689` bytes. All are below 900,000,000 bytes, but these pre-iBus figures are not full-candidate capacity approval.

The Technical Director inspected failed job `144992015350` and confirmed the exact error: Pattern `5329` references `Stop_Point_Idx 25963` without a NaPTAN mapping. This is the known optional-field TfL source limitation on line 166 / sequence 52, not a missing Stop_Point row. Do not infer an identifier from its label, LBSL or SMS values.

The authorized next stage is a B-checkpoint continuation, not national preparation: restore B artifact `15839250365` from run `47318198836`, verify the complete immutable checkpoint and source lineage, keep that checkpoint unchanged, and derive a review-only candidate from the corrective application commit. Retrieve only official TfL iBus sources if needed. Do not reacquire BODS/TNDS, rematerialize NPTG, alter Bank B or routing, or promote candidate eligibility. The exact protected PR #56 head is `12b2c1425cdf61ba997e9206ce6ffb078f3859a9`; frozen main remains `8f1d8ae50405ec4acf38dd66d6c8f60896a5649e`.

# Sprint 18 independent data activation — engineering record

## Candidate and boundary

This work is based on qualified application commit `e4ecd58072df62a535606e53b9f14ef5fa8acc2d` in the isolated branch `codex/atlas-s18-independent-data-activation`. The qualified Monday review server on port 8770 and the original engineering worktree are not modified. No Pages repository, `main`, PR 56, production configuration, schedule, or live data was written. No hosted workflow was dispatched.

## Runtime configuration contract implemented locally

The shipped application has a fixed same-origin activation endpoint and an application-owned allow-list for the Bus data repository and the ten existing TNDS bank repositories. The mutable activation pointer cannot add an origin or broaden those paths. At application start, the loader fetches the pointer without cache, then verifies a version-pinned configuration by SHA-256, exact Beta.2 compatibility, freshness, the five-root balanced TNDS bank and its complete bank declarations, routing-map containment, and exact Bus/TNDS/NPTG/status manifest hashes. Each data request is pinned to the selected publication version, so one open assessment session does not mix active versions. Invalid or unavailable runtime data prevents a Bus assessment and surfaces a reason; it does not silently fall back to the bundled data.

The review and local-development paths retain their existing bundled/V2 configuration selection. Public GitHub Pages endpoints in the current same-host `joerfreeman02.github.io` setup were previously observed over HTTPS and returned same-origin-compatible content types and ETags. The existing Pages response advertised a 600-second cache lifetime. The new `active.json` pointer is not live, and GitHub Pages cache behaviour for its query-string refresh and version-pinned data files has not been exercised against a staged activation. That remains a release gate.

## Optional iBus policy changes

iBus is optional in the candidate eligibility record, data identity and app-only preflight. Absence is recorded as `unavailable`; a present but expired source is recorded as `expired`; malformed or partial files still fail closed. The source is copied into an app-only artifact only when a complete verified pair exists. Mandatory Bus, TNDS and NPTG requirements remain intact. The publication configuration builder now labels every TNDS bank with `service-shard-balanced-v1`.

Candidate eligibility records iBus as optional: a complete present pair is checked, absence is recorded as unavailable, expiry is distinguished, and partial/corrupt pairs fail. The current data-refresh workflow now stages immutable runtime config/status and an activation pointer in the Bus data repository only after all five TNDS roots validate. It no longer uploads or deploys an application Pages artifact. The app-only workflow still uses its separate Pages artifact path and has not yet been adapted to the runtime data pointer.

## Evidence

- Focused Node checks passed for runtime identity and failure controls, optional iBus omission and partial-source rejection, app-only artifact identities, publication safeguards and optional-iBus application presentation.
- The complete `node tests/atlas/run-all.mjs` suite passed on 14 December with immutable Run #75 Bus/TNDS data mounted and the separate checked-in iBus control fixture retained. The test run used temporary loopback servers; it did not acquire or publish data.
- `actionlint` passed for the current data refresh, app-only release and registered C4 workflow files.
- Python eligibility tests could not be run in this Windows execution environment: `python.exe` and the `py` launcher are unavailable. The production workflow’s optional-iBus checks are not yet corrected, so this limitation is not the only outstanding gate.
- Runtime loader tests use deterministic fixture responses. They do not establish a real-data activation, real Browser assessment through the new remote pointer, or live CDN cache consistency.

## Remaining release blockers

1. Add an offline staging/validation helper that writes versioned configuration, status, exact root-manifest hashes and the `active.json` pointer into an isolated clone of `atlas-bus-data`; verify staged A/B/A rollback using the existing Sprint 17 real data without writing to GitHub.
2. Update `atlas-bus-data-refresh.yml` to build, validate and publish data to `atlas-bus-data`, then activate the pointer only after every root passes. It must not upload or deploy an application Pages artifact for a routine data refresh. Preserve inactive-bank, capacity, Git-blob and rollback safeguards.
3. Update app-only release and live verification to consume the independent data identity and preserve the active pointer/data repository unchanged. Prove the app-only artifact with an eligible real retained data identity; no such production-eligible identity has been demonstrated in this local run.
4. Change workflow source-identity checks to accept correctly recorded absent/expired/unsuitable iBus while rejecting partial or corrupt pairs; retain the immutable Run #75 iBus regression lane separately.
5. Run Python eligibility tests in a trusted Python environment and perform an actual local browser assessment through the versioned data repository clone. Exercise failed activation, data-only activation/rollback, and app-only release/rollback with genuine retained data.
6. Re-run actionlint and relevant workflow contract tests after workflow edits. Consider the one authorised hosted attempt only after those local gates pass and when it materially verifies the corrected lifecycle.

## Controlled release sequence after engineering qualification

1. Build a non-active versioned data configuration from a fully validated five-root candidate; publish it to a staging clone and verify every file and manifest identity.
2. Run real-data Browser/Word/map/A3 checks and both directions of local data activation rollback. Keep the active pointer unchanged until the staged evidence is reviewed.
3. Integrate the compatible application candidate separately. Verify its release identity and that it can read the already-staged runtime contract; do not yet activate new data.
4. With explicit Product Owner release approval, deploy the application independently, then activate the staged data pointer. Confirm the live app SHA and data publication identity separately.
5. Verify data rollback by restoring the prior pointer while keeping the application SHA fixed. Verify application rollback by restoring the prior compatible app while keeping the chosen data pointer fixed.
6. After production acceptance, run one controlled updater execution, prove it changes only the data repository/pointer, then approve the Monday 05:37 UTC schedule separately.
7. Consider ATLAS Bus `2.0.0` only after both release directions, rollback paths and the updater have operational evidence and explicit Product Owner acceptance. This candidate is not a release and does not change the accepted Beta.1 identity.

## Monday 14 December continuation — local qualification status

The isolated Sprint 18 checkout remains at `4a52159831de4d424197679c6d1c95dd8150f8a5` on `codex/atlas-s18-independent-data-activation`. The protected application checkout remains at `e4ecd58072df62a535606e53b9f14ef5fa8acc2d`; frozen `main` and `origin/main` remain `8f1d8ae50405ec4acf38dd66d6c8f60896a5649e`. No production repository, PR 56, publication repository, or schedule was changed. No hosted attempt was dispatched.

The local Git object database lacked historical commit `9cc16add6639e2120721d7e36d88e6192f8a4d49`, a parent needed to prove the frozen-main ancestry. A narrowly scoped read-only fetch from the public repository restored that object in the Sprint 18 clone and created only `refs/remotes/sprint18-recovery/main`; the candidate’s frozen `refs/remotes/origin/main` identity was unchanged. The ancestry-sensitive Python tests and the test that reads `origin/main` then passed without changing assertions or protected references.

Verification rerun on 14 December:

- Python national-data suite: **371 tests passed** (`unittest discover -s tools/atlas-bus-data -p 'test*.py' -v`, 143.633 seconds).
- Python history-sensitive selection: **26 tests passed**, including `test_run_reconciliation` and `test_tnds_trust_workflow_contract`.
- ATLAS JavaScript regression suite: **passed** with the separate immutable Run #75 Bus and TNDS data roots mounted; the headless multi-shard browser test passed and all remaining suite controls completed. The initial attempt without these environment variables was not a valid Run #75 execution and failed its route-212 data expectation; the rerun used the retained immutable data paths and passed.
- `actionlint` **passed** for `atlas-bus-data-refresh.yml`, `atlas-app-only-release.yml`, and the registered C4 dispatcher. The validator was reused from the retained local Sprint 16 tool directory; no tool was installed.
- No national source acquisition, data regeneration, publication, hosted workflow, push, or additional spend occurred.

The retained Sprint 17 local publication tree contains both five-root TNDS banks and the Bus slots, with 15,489 shard paths, 1,645 prepared Bus files, and a source snapshot dated 10 December. Its recorded assessment evidence includes Waltham/Pipers service output and source qualifications. These are retained publication-rehearsal artifacts, not a verified Sprint 18 runtime-pointer activation. The saved Sprint 17 rehearsal config uses the non-routable `atlas-rehearsal.invalid` host; it cannot be treated as a production-compatible pointer or live Browser run.

The qualified preview was **not available** on port 8770 when checked. The retained local `v2-review` cache is a September diagnostic snapshot whose generation fingerprint no longer matches the protected application, and the immutable Run #75 candidate-site is an Alpha.15 diagnostic snapshot from 19 October. Neither satisfies the required Monday Beta.2 preview identity or current national-data proof. Starting either would misrepresent the candidate, so the review server was left untouched. The 3.05 GB exact qualified artifact remains the recovery candidate; prior native download attempts did not complete. No current Sprint 18 browser assessment through the new runtime pointer, Word, or standalone A3 output has been established.

## Remaining Sprint 18 gates — not qualified

1. Runtime-pointer activation, rollback, CDN caching, mixed-version refusal under reused national banks, and open-assessment behavior have only synthetic fixture coverage. The Sprint 17 real-data repositories are staged locally but still carry rehearsal-only hostnames; they have not been mounted through the new runtime pointer for Browser, Sources & Checks, Word, map or A3 verification.
2. The refresh workflow has been changed locally to publish a versioned config/status and `active.json` after Bus/TNDS publication validation, without application Pages upload/deploy. It refuses activation unless the deployed Beta.2 application commit contains the runtime loader and approved endpoint. This workflow has passed actionlint and contract tests, but it has not run against live publication repositories. The live schedule was not changed or activated.
3. Application-only release still uses its separate full Pages artifact path. It must be adapted so app release and rollback preserve the active data pointer and do not republish national data.
4. The exact qualified preview on port 8770 has not been recovered; the 3.05 GB artifact download remains incomplete. No current Sprint 18 real-data browser assessment or professional output through the new pointer has been reproduced.
5. The hosted qualification allowance remains unused. It must not be dispatched until the real-data lifecycle, app-only release/rollback, browser and professional outputs, recovery and rollback gates pass locally.

The local continuation added `runtimeFileIntegrity` to the loaded runtime configuration, exact byte/hash verification for every fetched Bus/TNDS payload, and a fixture-tested `runtime-activation.mjs` staging helper. The helper writes immutable versioned config/status files, saves the prior activation pointer for rollback, and replaces `active.json` last after checking version, freshness, eligibility, Bus slot, NPTG placement and five TNDS root publication identities. The generated runtime config now retains full five-root URLs for both TNDS banks, instead of only root IDs. The refresh workflow stages and publishes the data pointer separately from the app. These changes pass fixture and workflow-contract checks, but do not exercise a real data pointer or live publication.

The corrected full JavaScript suite passed again with Run #75 data mounted. The first local attempt was denied loopback access; the successful run used only the authorized temporary localhost fixture server. Actionlint passed after the data-only workflow changes. The latest local worktree has not yet been committed or pushed. No hosted attempt was dispatched.

**Decision:** Sprint 18 remains blocked for release qualification. The Python and JavaScript regressions and workflow syntax checks pass, but those results do not establish independent data activation, updater operation, or production release readiness. The 10 December retained snapshot was reported as fresh through 18 December; Friday eligibility still requires a fresh, separately approved production acquisition at the appropriate release stage. This record does not authorize production activation, application deployment, merge, tag, or release.

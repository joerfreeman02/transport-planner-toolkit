# Sprint 18 independent data activation — engineering record

## Candidate and boundary

This work is based on qualified application commit `e4ecd58072df62a535606e53b9f14ef5fa8acc2d` in the isolated branch `codex/atlas-s18-independent-data-activation`. The qualified Monday review server on port 8770 and the original engineering worktree are not modified. No Pages repository, `main`, PR 56, production configuration, schedule, or live data was written. No hosted workflow was dispatched.

## Runtime configuration contract implemented locally

The shipped application has a fixed same-origin activation endpoint and an application-owned allow-list for the Bus data repository and the ten existing TNDS bank repositories. The mutable activation pointer cannot add an origin or broaden those paths. At application start, the loader fetches the pointer without cache, then verifies a version-pinned configuration by SHA-256, exact Beta.2 compatibility, freshness, the five-root balanced TNDS bank and its complete bank declarations, routing-map containment, and exact Bus/TNDS/NPTG/status manifest hashes. Each data request is pinned to the selected publication version, so one open assessment session does not mix active versions. Invalid or unavailable runtime data prevents a Bus assessment and surfaces a reason; it does not silently fall back to the bundled data.

The review and local-development paths retain their existing bundled/V2 configuration selection. Public GitHub Pages endpoints in the current same-host `joerfreeman02.github.io` setup were previously observed over HTTPS and returned same-origin-compatible content types and ETags. The existing Pages response advertised a 600-second cache lifetime. The new `active.json` pointer is not live, and GitHub Pages cache behaviour for its query-string refresh and version-pinned data files has not been exercised against a staged activation. That remains a release gate.

## Optional iBus policy changes

iBus is optional in the candidate eligibility record, data identity and app-only preflight. Absence is recorded as `unavailable`; a present but expired source is recorded as `expired`; malformed or partial files still fail closed. The source is copied into an app-only artifact only when a complete verified pair exists. Mandatory Bus, TNDS and NPTG requirements remain intact. The publication configuration builder now labels every TNDS bank with `service-shard-balanced-v1`.

The scheduled refresh and app-only release workflows now verify optional iBus identities conditionally: a complete present pair is hash-checked, absent/unsuitable states may omit it, and partial pairs fail. The scheduled refresh still assembles and deploys a full application Pages artifact; the app-only flow also publishes a Pages artifact. Neither workflow yet uses the independent runtime pointer to maintain data without application deployment. Thus the optional-source contract is integrated farther into workflow validation, but the independent weekly updater objective remains incomplete.

## Evidence

- Focused Node checks passed for runtime identity and failure controls, optional iBus omission and partial-source rejection, app-only artifact identities, publication safeguards and optional-iBus application presentation.
- The complete `node tests/atlas/run-all.mjs` suite passed with immutable Run #75 Bus/TNDS data mounted and the separate checked-in iBus control fixture retained. The test run used temporary loopback servers; it did not acquire or publish data.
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

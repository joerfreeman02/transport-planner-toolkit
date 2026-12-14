# Sprint 18 isolated qualification — 14 December 2026

## Candidate and boundaries

- Engineering base: `d99840ad502d873ed3bcd5346bdd0ae56ba825fe`, branch `codex/atlas-s18-independent-data-activation`.
- Qualification is local and isolated. No hosted run was dispatched; the single hosted allowance remains unused.
- Protected Beta.2 meeting preview on port 8770 was not modified. The qualification app served on 8772 and used a separately marked local publication root.
- No source acquisition, national payload regeneration, production publication, deployment, pointer activation, spending, main or PR #56 changes occurred.

## Implemented qualification controls

- `finalize_candidate_eligibility.py` now supports an explicit `isolated-test` evidence mode using the same source, freshness, identity, integrity, deterministic-suite and balanced-capacity checks as the production finalizer. It preserves every original review-only/ineligible flag and emits a separately versioned test attestation; it never promotes the input status.
- The activation tool accepts that attestation only with `--mode isolated-test`, a marked test repository, and loopback-only HTTP publication URLs. It preserves immutable config/status/manifests and records the test mode in the pointer. Activation and rollback default to production mode.
- The runtime loader has a production-default mode. Production rejects test pointers, test attestations, test statuses, and non-HTTPS origins. Isolated mode is limited to loopback, same-origin, marked test publications and validates the full attestation and pinned publication files.
- Production app-only preflight and artifact assembly reject isolated-test identity/configuration. Existing production eligibility and publication requirements remain unchanged.
- Runtime integrity now pins each TNDS root manifest independently rather than merging root-specific `manifest.json` records into the shared service-file index. Missing optional iBus source status is derived from the attestation, with conflicting source state rejected.
- The review-mode app now uses the configured runtime-resolved national data when its isolated qualification loader succeeds; ordinary review mode retains its established mounted-data behavior.

## Retained-data derivation and activation evidence

- Preserved the original review candidate and its source manifests. Derived isolated publication versions `s17-retained-data-cycle-2` and `s17-retained-data-cycle-3` from authentic staged BODS, TNDS and NPTG payloads using production configuration builders and `service-shard-balanced-v1` for both banks.
- Original Bus/source generation remains `2026-12-10T11:05:52Z`; TNDS source generation remains `2026-12-10T10:22:35Z`. The publication composition timestamp is recorded separately. No source timestamps were rewritten.
- The finalizer passed for both staged bank assignments with genuine source, structural, deterministic and capacity evidence. Each of the five TNDS roots measured about 822.8 MB, within the 900 MB safe limit; the existing status remained diagnostic/review-only and all production eligibility flags remained false.
- The local Run #75 evidence is bound to producer `88deffb3cdfa505f3fdef43e69431789a3cccf9b`, run `48523279592`, and application `d99840ad502d873ed3bcd5346bdd0ae56ba825fe`. The passing immutable Run #75 Node log SHA-256 is `6daaf2b54a09fb17dd9692434776f01e3920196ef702bf0279d46ab0bc4da740`.
- The isolated runtime pointer was activated to bank A, then bank B, rolled back to A, and rolled back to B. The current pointer is `s17-retained-data-cycle-3` with configuration SHA-256 `ce3ca84f48ed21d2a2ee49d1f64cfaeb0462aa7b56663378cf8e794aa16e2094`. The pointer is local test state only.
- A production-mode activation negative control rejected the review-only/test attestation before changing a production pointer. Production app-only preflight and assembly likewise reject test-only markers.

## Product and regression verification

- Full Node Run #75 deterministic suite passed against the immutable retained Run #75 Bus and TNDS roots. The final native/localhost run ended `ATLAS Alpha.15 deterministic suite passed.` SHA-256 of `.tmp-s18-run75-final-native.log`: `6daaf2b54a09fb17dd9692434776f01e3920196ef702bf0279d46ab0bc4da740`.
- Focused Node checks passed: `runtime-activation.test.mjs`, `runtime-data-configuration.test.mjs`, `app-only-data-preflight.test.mjs`, and `app-data-release.test.mjs`.
- `test_finalize_candidate_eligibility.py`: 10 tests passed. The targeted checkpoint reconciliation module passed 7/7 when run alone. A later broad Python discovery run executed 373 tests but ended with 4 failures and 8 errors in older workflow-contract/reconciliation tests; these include assumptions about historical branch workflow text and one `origin/main` subprocess lookup. It is not counted as a passing full suite. The frozen `origin/main` reference itself resolves to `8f1d8ae50405ec4acf38dd66d6c8f60896a5649e`, and direct Git/Python checks can read its workflow file.
- Headless browser assessment of the real national retained payload returned HTTP 200, completed a 700 m Abbotts Rise assessment with 4 stops and 13 service rows (7 summaries selected), and loaded current Bus/TNDS data. The optional iBus information was neutral; it did not require acknowledgement. Genuine calendar/timetable source qualifications remained visible.
- Browser generated a 4,467,831-byte DOCX and a 965,763-byte A3 PDF with valid ZIP/PDF signatures. No browser page or console errors or failed data responses were recorded. External OpenStreetMap tile requests were blocked in this execution environment; the standalone map PDF still generated.

## Operational limits and next gates

- This is genuine isolated qualification, not production eligibility or approval. The retained producer candidate is explicitly review-only, uses Beta.1 source release metadata, and lacks a successful hosted deterministic run bound to the exact producer candidate; therefore the production finalizer must continue to refuse it. The test attestation cannot be used to cross that boundary.
- The independent data activation and rollback were exercised against real retained national payloads. App-only release contract tests and the production refusal controls passed, but the actual app-only artifact switch/rollback was not accepted: attempts to roll back older app snapshots against the test pointer produced an incomplete assessment/404 source path result. The protected 8770 preview continued returning HTTP 200 on its own existing data mount. A production-compatible app-only release and independent app rollback against a separately identified eligible publication remain outstanding.
- Initial migration was rehearsed side-by-side: the qualified Beta.2 preview remained available on 8770 while the isolated pointer and loader on 8772 were exercised. No live cutover was attempted. A compatible, technically eligible production publication and explicit release authority remain prerequisites for a live migration.
- Some national service records still expose genuine calendar/date qualifications. No missing global TNDS validity interval was used to declare individual services invalid or valid. Optional iBus remains absent and is treated only as enrichment.
- The only hosted allowance remains unused. It should be considered only after the outstanding app-only artifact/rollback rehearsal is completed locally and the exact corrected candidate is approved for that one non-production qualification dispatch. No release, merge, push or deployment is authorized by this report.

## Working tree

This local commit contains the isolated qualification implementation and this report. Previously retained evidence directories and temporary test outputs remain untracked and were not deleted or included in the commit.

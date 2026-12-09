# Sprint 11 — local qualification correction closeout

**Date:** 9 December 2026  
**Base:** `f1a83ef2959211f4fa2d7967b3b22f780c5dd162` on `codex/atlas-auto-updater-au3-c3-20261130`  
**Scope:** local qualification corrections only. No push, hosted execution, acquisition, publication, deployment, or production change.

## Verified changes

- Shell evidence pipelines now use `set -euo pipefail`; the candidate runtime audit no longer has its exit status hidden by `tee`.
- The Run #75 product audit now enables `ATLAS_C4_TRACE_OPERATOR_STAGES=1` and propagates audit failure. The all-`tee` workflow contract checks these protections.
- Mandatory gate collection is a small shared Node helper. A behavioral test verifies all-success passes and one failed gate remains recorded and fails aggregation. The hosted workflow also contains intentional failing-command and failing-gate negative controls.
- The optional-iBus Browser harness records TfL response summaries and, before returning failure, retains the actual Sources & Checks text, selected site, assessed stops, rendered rows, screenshot and export results where reached. Missing-operator qualification is required when positive live TfL timetable evidence was actually returned; an empty/failed response is recorded separately.
- Candidate Browser/Word parity now compares operator, direction, served-at/destination, principal locations, frequency and operating period, filters planner review-note rows, and verifies the standalone PDF A3 landscape MediaBox.
- The candidate runtime browser audit now confirms the assessment point at the candidate’s source-derived assessment date. The historical Run #75 iBus test fixture is no longer passed into that candidate audit environment.

## Evidence and limits

**Local passes:** workflow contract; failure-aggregator behavior; pre-iBus checkpoint rehearsal; exact candidate Browser harness against a mounted representative fixture. That UI rehearsal completed a normal site-selection/confirmation path, partial assessment, Sources & Checks, detailed Browser/Word parity, DOCX export and A3 PDF export. The fixture is synthetic and offline; it is not candidate-data acceptance.

**Full deterministic suite:** reached the TNDS multi-subshard browser test, which passed. It then stopped at `tests/atlas/bus-timetable-merge.test.mjs` because this checkout does not contain `atlas/data/bus-tnds/manifest.json`. The retained B and Run #75 archives are not mounted locally. An earlier sandbox attempt also encountered loopback denial; an elevated loopback run progressed farther and exposed the missing manifest. The official historical product audit and national runtime controls therefore cannot be adjudicated locally here.

**Python suites:** not rerun; the configured Windows `python.exe` is an inaccessible App Execution Alias in this environment. Sprint 10 reported 369 bus-data and 17 review-tool Python tests passing on hosted Linux, but that is prior-run evidence, not a Sprint 11 rerun.

**Prior hosted evidence (reported, not repeated):** run `48296632891`, attempt 1, candidate `f1a83ef2959211f4fa2d7967b3b22f780c5dd162`, failed. Its diagnostics artifact `16282193432` is available in GitHub; the read-only connector confirmed its identity but its log/download transport closed during this investigation. The recorded findings were: candidate Browser missing-operator qualification failure; runtime audit 34/36 with Pipers Lane TNDS 230 and Chingford 657 school-day controls failing; Run #75 product audit stopped before assertions because its trace flag was absent; workflow step outcomes masked some nonzero exits. The official Route 166 / pattern 5329 source control remains unavailable and is not passed.

The local candidate B data is absent. Consequently, there is no independent source-derived adjudication yet for whether Pipers 230 or Chingford 657 is a source gap, a product transformation defect, a stale date/expectation, or a harness defect. No route-specific fix or changed golden expectation was made. The next authenticated candidate Browser run must show whether live TfL timetable rows were returned, what operator attribution appeared, whether the optional-iBus qualification was rendered, and any unavailable-source result. No national test result is upgraded by the synthetic fixture.

## Next qualification readiness

The local workflow-contract and behavioral fixture gates pass, but the candidate’s source-dependent controls remain unresolved. The corrected qualification is **prepared for Technical Director review, not yet authorized or executed**. Before another hosted attempt, review this diff and ensure the retained B/Run #75 artifact identities and expiry are still valid. The assignment expressly withholds hosted execution authority. The workflow preserves separate B and Run #75 inputs, independent `continue-on-error` evidence steps and a final fail-closed aggregate. Diagnostics remain failure-safe; large review-candidate artifacts remain gated on all mandatory checks to respect existing storage/cost constraints.

## Release critical path

1. Complete and adjudicate the corrected retained-B qualification under separate hosted authority; resolve the three candidate Browser/runtime failures with authentic evidence. Keep the official 166/5329 limitation explicit.
2. Obtain separate Technical Director and Product Owner approval for the exact application candidate and production source contract.
3. Acquire and validate a current authoritative Bus/TNDS snapshot (outside this assignment), review freshness and source identities, and approve the exact data/status manifest digests. The optional-iBus review candidate is not a production publication approval.
4. Publish the validated dataset to the inactive bank, verify every configured root and manifest, preserve the known-good active bank/rollback snapshot, then separately authorize data activation.
5. If application code needs release, use the manual main-only application publication path with its explicit authorization and exact application SHA. ADR-017 requires app-only release and weekly data release to remain independently deployable and rollbackable.
6. Verify the scheduled refresh on the accepted production main and its credentials, source eligibility, publication/rollback gates, and failure notifications. The repository workflow declares a Monday 05:37 UTC schedule; this inspection did not verify a live scheduled run or deployed configuration.
7. Verify colleague access through the approved hosted/internal URL and obtain explicit Product Owner acceptance before release.

The proposed **Friday 18 December 2026** internal target is **at risk**: the source-specific candidate failures, current-data approval/publication, hosted release assurance and Product Owner acceptance remain outstanding. This is a schedule assessment, not production acceptance.

## IET learning note

Fail-fast shell semantics matter because a passing log copier must never overwrite a failing producer’s exit status. Independent evidence steps should continue after safe failures, while a separate aggregate retains each step’s true outcome and fails closed. An assessment timestamp must be derived from and validated against the selected source snapshot; historical fixture identity and current candidate identity must remain separate. Where authentic source material is absent, the right engineering result is an explicit unresolved evidence limit, not a route-specific patch or a synthetic “pass.” These decisions can provide UK-SPEC evidence opportunities in analysis, implementation, verification, risk control and communication (A–E); they are not a competence claim.

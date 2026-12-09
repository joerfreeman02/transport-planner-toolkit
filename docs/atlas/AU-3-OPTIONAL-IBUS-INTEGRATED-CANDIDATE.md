# AU-3 Optional iBus Integrated Candidate

Date: 4 December 2026
Starting commit: `7cf5559644c220e216f3fe3e10d141f6084b8c3d`
Branch: `codex/atlas-auto-updater-au3-c3-20261130`

## Candidate behavior

The normal application and production release contract remain on the required-iBus profile. A separate `optional-preview` profile is available only from the loopback review server with a mounted V2 candidate. The server identifies this profile in its runtime identity and the served page; the application accepts it only when the host is `127.0.0.1`/`localhost`, the page is a V2 review, and the injected profile marker and URL query agree.

With the preview profile, ATLAS does not construct or call the iBus operator adapter. TfL, BODS and TNDS timetable evidence continues through the existing authority composition. An operator independently resolved from TfL or safe BODS consensus remains present. Where no operator is supplied, the planner row says “Operator not supplied in the timetable”; Sources & Checks and Word carry a route-scoped unresolved-operator qualification and the candidate-wide note states that iBus was intentionally omitted. No operator is inferred.

The local preview launcher is:

```powershell
$candidateDataRoot = 'C:\path\to\restored\candidate\atlas\data'
node tools/atlas-review/optional-ibus-preview.mjs --candidate-data-root $candidateDataRoot
```

It requires existing Bus and TNDS manifests, mounts only the supplied data directory, binds the review server to `127.0.0.1`, opens no browser, and starts no updater or acquisition. It refuses to start if the candidate data is absent. The optional-source experiment also models manifest/release identity, preflight, checkpoint recovery, capacity validation, preview-only publication and independent application/data rollback; this prototype does not replace the production release APIs.

## Route 313 endpoint finding

The 4 December TfL route record for StopPoint `490001063D` reports the outbound endpoints Chingford Station (`490001063D`) and Dame Alice Owen’s School (`210021085060`), valid 27 November 2026–23 December 2027. Its ordered outbound TfL route sequence independently has the same endpoints. [TfL route metadata](https://api.tfl.gov.uk/Line/313/Route) [TfL timetable](https://api.tfl.gov.uk/Line/313/Timetable/490001063D)

The application adapter returned four timetable variants. One variant had those exact endpoint names; three had no deterministically matched route origin/destination. The application-level reconciliation retained their calendars and departures, but the combined planner row showed “Destination requires review.” The row retained downstream locations and TfL route topology. This is **not caused by omitting iBus**: timetable records and `identityForPattern` are evaluated before operator enrichment, and `withIbusOperatorEvidence` changes operator/provenance fields only. The endpoint match intentionally does not promote a generic line terminus onto every schedule variant. The exact short-working/variant identity for the three incomplete patterns remains a source-linkage limitation to adjudicate against the retained checkpoint; no endpoint was invented.

## Local verification

Passed focused checks:

- `ibus-optional-experiment.test.mjs` — deliberate omission versus failure, source identity, preview publication/checkpoint recovery, capacity thresholds, Sources & Checks and separate rollback plans.
- `ibus-optional-application.test.mjs` — nearest-group application composition, timetable/calendar retention, unresolved operator qualification, BODS operator retention, Browser/Word planner-value parity, map extent and A3 PDF container. This is fixture-backed, not a live candidate assessment.
- `ibus-optional-review-profile.test.mjs` — actual headless page loads the optional V2 profile without requesting the iBus manifest; profile guard and loopback server identity pass.
- `bus-robustness-1a4f-tfl-ibus-operator.test.mjs` — historical Run #75 iBus evidence, run with `ATLAS_TEST_TFL_IBUS_ROOT=tests/atlas/fixtures/run75-ibus-20261009`.
- `tfl-operating-period-1c.test.mjs` — authority-population separation and presentation controls.
- `region-runtime-sample.test.mjs` — corrected bounded selector retains rejected sample evidence and does not treat unsuitable stops as service absence.

The separate live TfL adapter/domain check was run against route 313 on 4 December with no iBus adapter. It retained four variants and calendar groups; the source-derived complete route topology was present, but the planner destination remained under review as described above.

The full deterministic suite and a candidate-root Browser/Word/map/A3 audit were not run locally. This worktree has no prepared national manifest or restored B candidate. `review-environment.test.mjs` was attempted; it starts the server but cannot serve the required `/atlas/data/bus/manifest.json` from this checkout. The authenticated checkpoint remains remote: producer run `47318198836`, artifact `15839250365`, digest `sha256:d0af8dd6169c559c09ebe27b36f153fe33b40aff15748c53ba6e22470bfbdf25`, producer commit `03ed509328466c222c9b48330ad5fe948b45ac32`. It was not downloaded or modified.

The corrected regional sampling selector is present and its focused test passes, but the five historical outcomes remain unadjudicated against B’s source-derived records:

| Control | Retained evidence status |
| --- | --- |
| Pipers Lane, TNDS 230 | Unresolved; BODS 230 and TNDS 231 were recorded as passing, exact candidate stop/date/source absent. |
| Normanshire Drive, 657 | Unresolved; expected school-day-only pattern is known from a prepared fixture, candidate calendar not retained locally. |
| NW `100000008345` | Initial sample unsuitable; selector fix is locally tested, but no restored candidate replay. |
| SW `1100014978` | Sample suitability unresolved until replay against B. |
| Y `100000008393` | Sample suitability unresolved until replay against B. |

## Hosted qualification plan

The current authenticated AU-3 continuation workflow is not suitable for this assignment: it mandates a fresh complete iBus build and the dated iBus candidate test. Do not dispatch it for optional-iBus qualification. The next hosted run must use a separately reviewed workflow path with these fixed gates:

1. Run only on `codex/atlas-auto-updater-au3-c3-20261130`, checking out the exact committed candidate SHA. Require an explicit boolean dispatch input defaulting to false; require the exact B producer run `47318198836`, artifact `15839250365`, digest above, and producer commit above. Reject any mismatch.
2. Verify the GitHub artifact metadata and producer-run identity, restore B to a new runner-temp directory, and run the existing B checkpoint verifier. Do not reacquire BODS/TNDS, rematerialize NPTG, change active Bank B, or replace the retained checkpoint.
3. Derive a candidate by copying the committed application and the restored B data. Mark iBus `intentionally-omitted` in the candidate-only source manifest/identity. Keep the physical restored data immutable. Reject corruption, missing required Bus/TNDS inputs, and invalid/expired evidence when a source is declared present.
4. Recheck the exact inactive five-root Bank A plan and active Bank B. Measure every root and largest file for the complete no-iBus candidate; record runner disk/memory. Do not claim capacity from the partial pre-iBus C4 measurement.
5. Run the complete immutable Run #75 deterministic suite with its retained historical iBus fixture, then candidate runtime controls. Retain Pipers 230, Normanshire 657, NW, SW and Y results with source/date/stop identities. Use the corrected bounded regional sampler and independently confirm every expected route against B records before adjudication.
6. Run actual candidate nearest/full assessments through the normal app adapter and headless Browser path. Compare service, operator and Sources & Checks results. Produce candidate UI Word, map and A3 exports from the same result and verify acknowledgement/export gates. Record these as distinct from fixture tests.
7. Create a review-only candidate checkpoint that binds current application SHA/run separately from B’s immutable source identities. Upload diagnostics even on failure. Prove restore and tamper rejection. Do not publish to Pages, activate Bank A, or change production routing.
8. Separately assert ADR-017: app-only publication leaves all data identities unchanged; weekly data-only publication leaves application version/build/SHA unchanged; verify each rollback points to its own prior identity.

No hosted qualification was dispatched, and no workflow was modified in this local continuation. An optional-path hosted workflow is still required before this candidate can be called ready for hosted qualification. Existing app-only and weekly data-release workflows remain on their current required-iBus contract.

## Protected state

No iBus source data was acquired or built. Frozen Run #75 and the remote B checkpoint were not changed. There was no push, hosted run, production data/configuration change, release or deployment. Main, PR #56, Bank B and the five-root active routing remain untouched.

## Sprint 9 continuation — 9 December 2026

Starting HEAD was verified as `b9cc28e92f6c9696039bc366c558a656d9677bd5` on `codex/atlas-auto-updater-au3-c3-20261130`, with a clean worktree before this continuation. The optional-iBus application work above was preserved.

### Executable qualification workflow and retained B

Added `.github/workflows/atlas-au3-optional-ibus-qualification.yml`. It is manual-dispatch only, defaults its explicit authorization boolean to false, accepts only the named repository and branch, and checks out the exact triggering SHA. It authenticates with the workflow token, verifies artifact/run/repository/branch/producer identity, archive size, digest and expiry before restore, then invokes the existing B checkpoint inventory/hash verifier. It rechecks the active-B and exact five-root inactive-A topology without changing routing.

The workflow derives a review-only candidate from B and the checked-out application. Only the derived candidate has `atlas/data/tfl-ibus` omitted. `tools/atlas-review/optional-ibus-candidate.mjs` writes and verifies an explicit `intentionally-omitted` source profile, binds application SHA, exact B artifact identity and Bus/TNDS manifest hashes, records embedded source dates and the Bus declared refresh window, and fails closed if iBus files remain or required source manifests are invalid. The review checkpoint now binds the optional-source profile and rejects a recovered candidate whose profile or iBus file state differs. Production release identity and eligibility checks remain required-iBus and were not loosened.

GitHub’s connected service verified artifact `15839250365` in run `47318198836`: name `atlas-au3-c1-national-prepared-47318198836`, size 2,590,976,838 bytes, digest `sha256:d0af8dd6169c559c09ebe27b36f153fe33b40aff15748c53ba6e22470bfbdf25`, producer commit `03ed509328466c222c9b48330ad5fe948b45ac32`, created 4 December 2026, expires 4 March 2027. The connected artifact-download action failed with `error_code=UNKNOWN`. Local `gh auth status` showed its token invalid, and its API attempt could not resolve `api.github.com`. Local C: storage has approximately 653.8 GB free, so storage capacity is adequate; authenticated transfer is the blocker. The archive was not locally restored, altered or replaced. Its creation date has not been treated as source freshness.

The workflow records freshness from embedded Bus/TNDS manifests and keeps a stale or historical candidate review-only. It measures complete candidate publication capacity and runner disk/memory, runs immutable Run #75 tests using the retained iBus fixture, runs the candidate runtime audit plus a headless Browser shell check against mounted candidate Bus/TNDS manifests, creates and verifies a review-only checkpoint, and uploads diagnostics on success or failure. It does not dispatch itself, acquire fresh national data, build iBus, publish, activate Bank A or deploy. The workflow has not been hosted-run or end-to-end executed; its static contract test passes.

### Retained local data and freshness

The latest candidate checkout has no prepared `atlas/data`. Other linked worktrees contain only older snapshots. The best-covered retained sample is Bus V2 from 19 October 2026 with `refreshAfterDays=8` and all nine BODS regions, TNDS V2 generated 19 October, and a TfL iBus manifest valid only through 5 November. These files are not used for Ben or qualification. They are not current enough for a present-day practical assessment. Their schema families are supported by the current prepared-data adapter, but schema compatibility does not make their source snapshot fresh.

### Hatfield product leads

The original and manually corrected Hatfield assessments, exact assessed point/nearest-stop group, and date-aligned operator evidence were not attached or available in the accessible worktree evidence. The Route 243, 301, 302, 230, 312, 653, 725, 737 and SHTL/Shuttle allegations therefore remain unadjudicated in this continuation. Existing local controls include the Pipers route 230 prepared-data/Browser/Word control, but that does not prove Hatfield stop allocation, service days, termini or frequency. No route-specific correction or golden expectation was added without source evidence. The hosted candidate audit retains the established regional and five failed controls; it cannot turn absent evidence into a pass.

### Updater and ADR-017 status

The existing `ATLAS Bus data refresh` workflow has a weekly `37 5 * * 1` schedule and a guarded manual path; it retains its current production iBus requirement. The separate application-only release workflow preserves data identities and does not perform national acquisition. Local app/data release workflow-contract, release-artifact and RE-1 boundary tests pass. No updater was activated and no workflow was dispatched. These tests establish the existing separation contracts at the tested code boundary; they are not a live Pages publication or rollback rehearsal.

Minimum fresh-data execution, after separate authorization: use the existing refresh workflow’s normal fresh-source path; acquire current NaPTAN/NPTG, all nine BODS regions and all eight TNDS regions with recorded producer IDs, dates and hashes; prepare and validate the candidate; reject stale/invalid required evidence; run the full deterministic, source-derived regional, runtime and export gates; measure every inactive Bank A root and largest file; create and verify a recovery checkpoint; then obtain separate publication authority before writing inactive roots or changing routing. Keep application SHA/version/build constant for the weekly data release. Application-only release remains a separately gated path that pins all data identities and does not refresh or republish them. No data was acquired in this Sprint 9 continuation.

### Sprint 9 verification boundaries

Passed locally: optional-source workflow static contract; optional-source application fixture tests; optional preview headless profile test; review-candidate checkpoint including optional omission binding and tamper rejection; app/data workflow contract; app/data release artifact contract; RE-1 release boundary; existing AU-3 workflow safety contract; updater transaction test; syntax and whitespace checks. The checkpoint and updater transaction tests required unrestricted temp-directory rename access after sandbox `EPERM` failures.

Not run: artifact restoration, full `tests/atlas/run-all.mjs` against B, candidate-root Browser/Word/map/A3 assessment, the new candidate-mounted Browser test, Hatfield assessment replay, hosted workflow, live source acquisition, publication or rollback. These require the retained artifact to be restored and, for Hatfield adjudication, original assessment identity and authoritative date-aligned evidence. Existing unit/fixture map and A3 checks are not candidate-export evidence.

The local workflow is ready for Technical Director review. It is not remotely dispatchable until the reviewed commit and workflow are available on the target branch, and it is not production-ready: current source freshness, candidate-root verification and all independent release gates remain outstanding.

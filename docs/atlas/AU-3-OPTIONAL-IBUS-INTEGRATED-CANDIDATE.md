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

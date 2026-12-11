# Sprint 14 Capacity, Resilience and Qualification

## Scope and safeguards

Sprint 14 is restricted to `codex/atlas-auto-updater-au3-c3-20261130`. The authenticated prepared B checkpoint (producer run `48523279592`, artifact `16408184118`, digest `sha256:7fa046e12e24e78af394f9e32ff25e249eb09bf9f71d3ab711edcc3cf605baa7`) is the only national candidate input. Run #75 remains a separate immutable product/regression lane. The S14 workflow has an explicit two-reservation ceiling and records zero new source acquisitions and zero national regenerations.

No production publication, active-bank change, release, deployment, merge, tag, or iBus rebuild is included. All candidate outputs are marked review-only and ineligible for publication and production.

## Capacity design

The previous allocator assigns whole authoritative regions. The retained S13 measurement found that South West alone projected to `909337540` bytes against the unchanged `900000000` byte safe root ceiling. The prepared TNDS manifest already divides service records into deterministic `services/` shards, and the client already resolves each exact service path through `tnds.pathMap`.

The new opt-in `service-shard-balanced-v1` allocator sorts shards by descending stored size, then assigns each shard to the root with the smallest resulting footprint (configured root order breaks ties). It duplicates common files across roots, counts the existing metadata allowance for each root, records region coverage and per-file hashes, checks every shard exactly once, and keeps the 900 MB and Git blob limits fail-closed. The existing region allocator remains the default. Allocation mode is preserved through bank selection, generated data-source configuration, publication manifests and audit records so a future inactive-bank run can reproduce the same contract.

The isolated Sprint 14 workflow measures both the prior A1–A5 region layout and the shard-balanced proposal from exact B. It also recompresses each retained TNDS gzip shard at level 9 in memory and requires byte-identical decompressed content. That is an assessment only; it does not rewrite prepared data or claim savings before measurement.

## Publication health retries

Read-only Pages marker checks make at most four HTTP attempts, with 250 ms, 750 ms and 1.5 s backoff. Only transient statuses and fetch transport `TypeError`s are retried. Authentication and other permanent HTTP failures, invalid JSON, wrong marker schema, and wrong Pages identity fail immediately. Reports retain response status, attempt count and delays. A marker passes only after the exact expected schema is returned.

## Qualification lanes

The existing Sprint 13 dispatcher retains its workflow ID and legacy flow. Its separate `authorize_sprint14` input delegates to the Sprint 14 reusable workflow only when Sprint 13 authorization is false. This reuses the existing registered workflow identity without changing frozen `main`. The S14 workflow uses independent hosted jobs for retained-B candidate qualification, frozen Run #75, raw Route 230/657 evidence, Python/JavaScript contracts, and read-only publication infrastructure. Publication health or candidate capacity can therefore remain blocked while safe review tests finish. The final summary keeps product qualification, capacity, infrastructure, production eligibility and Product Owner acceptance distinct.

The candidate lane restores B, verifies its checkpoint manifest, copies the prepared Bus/TNDS trees without regeneration, and checks those trees remain byte-identical. It adds the current application identity and truthful deliberate-iBus-omission profile, then runs normal Browser assessments for Waltham, Pipers and Chingford, professional Word/map/A3 checks and a real runtime audit using the candidate's source-derived assessment date.

Run #75 is restored independently and checked against its frozen manifests and authentic TfL replay capture. Its product audit and full deterministic suite are separate controls so an audit failure does not skip deterministic regression results.

## Current evidence status

The S14 implementation and local regression outcomes are being recorded in the hosted qualification artifacts. Actual national byte measurements, current route evidence, hosted product outcomes, source freshness, and publication infrastructure health must be taken from those artifacts. Synthetic allocator fixtures establish algorithm behavior only; they do not establish national fit, product qualification, or publication readiness.

## Sprint 14 verified outcome — 11 December 2026

Both authorized Sprint 14 attempts are complete. Run `48584500054` finished with failure at 16:54 UTC on 10 December, on candidate `7ec70f1b532a2c6d1d00be61d4c41bde8062b574`. The final candidate, source, infrastructure and summary artifacts were downloaded and inspected; the exact Run #75 and source artifacts remain available on GitHub. No Sprint 14 run remains active.

Verified passes are the complete immutable Run #75 deterministic suite and product audit, Python and release contract suites, current Waltham/Pipers/Chingford Browser and export scenarios, national structure/checkpoint recovery, and the measured shard-balanced capacity proposal. The proposal fits all five roots under the unchanged 900,000,000-byte ceiling, with minimum headroom of 76,192,831 bytes. Runtime intelligence passed 35 of 37 controls; the outstanding Pipers Route 230 and Chingford Route 657 controls still require source adjudication. The historical Route 166/pattern 5329 official-source limitation remains explicit.

The retained source artifacts were authenticated and restored, but extraction was skipped because older embedded manifests have run/commit provenance and omit repository/ref. GitHub's authenticated artifact envelope supplies those omitted values. The original workflow rejected the legitimate legacy shape. A saved generic correction binds exact artifact ID/name/digest and authenticated repository ID/ref/run/commit to embedded manifest run/commit, rejects conflicts, and passes local Node tests. A follow-on bridge now passes that authenticated lineage to the source extractor without changing the hash-verified raw manifests; both corrections still require the complete Python suite and hosted source extraction against the exact retained data.

The infrastructure report is **BLOCKED**, not ready. The actual probe log identifies the cause: `ATLAS_REFERENCE_DATA_TOKEN` was not configured in the hosted job. The empty JSON output was a secondary reporting defect. The probe now emits structured failure JSON, and the gate preserves a blocker code and reason. Production-equivalent infrastructure and publication/rollback readiness remain unverified until the correctly scoped publication credential is configured and the read-only checks pass.

The exact prepared B candidate artifact and source artifacts remain unexpired. No fresh source acquisition or national regeneration occurred. Local copies of S14 evidence are retained in `.s14-evidence-48570570329/` and `.s14-evidence-48584500054/`; they are untracked and must remain preserved during Sprint 15.

### Sprint 15 continuation

The active local base is `7ec70f1b532a2c6d1d00be61d4c41bde8062b574` on `codex/atlas-auto-updater-au3-c3-20261130`. On 11 December, native authenticated GitHub access verified that the remote engineering branch has the same SHA and frozen `main` remains `8f1d8ae50405ec4acf38dd66d6c8f60896a5649e`. The earlier local DNS failure occurred inside the restricted execution environment; read-only GitHub CLI operations succeeded with the approved narrowly scoped native execution permission.

The review worktree remains intentionally dirty. Its source-lineage, workflow and documentation edits and both untracked S14 evidence folders are preserved. The generic legacy-lineage bridge is complete and tested: exact artifact ID, name, digest, expiry, repository, branch, producer run and commit are bound to the embedded snapshot identity; only omitted legacy repository/ref values may be supplied from that authenticated envelope, while contradictions and missing producer identity fail closed. The extractor also retains independent Route 657 evidence when Route 230 parsing fails, so a downstream gate failure does not erase the source evidence already recovered.

The existing Sprint 14 reusable workflow originally guarded its preflight as `workflow_dispatch` only, although the registered Sprint 13 dispatcher invokes it through `workflow_call`. That would have skipped preflight and all dependent S15 jobs. The guard now accepts either event only with the exact branch, exclusive sprint authorization and first run attempt. A workflow contract test covers the reusable path, and the one-shot reservation helper has positive and negative CLI tests. No hosted attempt has been reserved or dispatched.

Local verification on 11 December: the source-lineage Python tests pass (6/6); the entire Atlas review-tools Python suite passes (27/27); targeted JS release, lineage, date, infrastructure-report and workflow tests pass; YAML parses; `git diff --check` passes; and the local Git-backed publication lifecycle plus Recovery-0F rollback integration tests pass when run with native execution. The full 369-test Bus data suite has five local failures in two Git-dependent test modules when run as one discovery process (364 pass, 3 failures, 2 errors); each affected module passes when run alone. This combined-suite discrepancy remains for hosted adjudication and must not be reported as a full local pass.

The execution environment's default network cannot resolve `api.github.com`; the same read-only check through approved native execution resolves DNS, reaches port 443 and confirms the existing `joerfreeman02` GitHub CLI login. This is an execution-environment restriction, not a laptop connectivity or credential failure. GitHub reports the exact retained TNDS and primary source artifacts as unexpired, with expected digests and producer run `48523279592`; they total about 4.0 GB, so source extraction remains in the authorized hosted path without a redundant local download.

The saved S14 candidate-runtime evidence independently contains Route 657's current prepared weekday calendar (10 December 2026–10 September 2027, 63 date exceptions). It does not run on 30 November, before that current validity interval, and does run on 11 and 14 December. The corrected audit now evaluates current-date and Monday-demo operation separately and retains the historical November assertion only as a contract fixture. This source-derived prior artifact is not a substitute for the authorized current raw-source and candidate replay.

The retained South East TNDS archive was subsequently restored and fully authenticated locally without source acquisition. Its snapshot is `346a82e0a87c545de5af5bf6c2a7c3fdf53406f0acfaddfd147487f2c5cae184`, from run `48523279592` / producer SHA `88deffb3cdfa505f3fdef43e69431789a3cccf9b`; the South East ZIP hash and all eight regional archive hashes match the signed snapshot manifest. Scanning its 3,775 XML documents found current Route 230 source `bed_52-230-_-y08-1.xml` (SHA-256 `f37041bd490665a6c28631bd68088dd0d863cc4a9840fcb0349c5fa3e99896a1`). It covers Pipers stops `021028151` and `021013517`, Centrebus South Route 230 toward Caddington Woods, valid 30 November 2026–31 July 2027. The exact production `prepare_tnds.mjs` retained it in the expected five-character shards. The source's partially resolved weekday/Saturday calendar conflict remains a qualification; no more specific operating-day claim is inferred.

For Route 657, the source extractor now reports calendar activity for the actual current assessment date, Monday 14 December demonstration date, and historical 30 November 2026 control from the same authenticated GTFS snapshot. It retains the raw weekday calendar, validity bounds and raw date exceptions. The candidate audit separately requires its selected date to fall within both the prepared Bus freshness window and TNDS validity, and tests that the prepared weekday calendar is resolved and retains its date-exception array. The historical fixture still checks the former 30 November no-service exception; current-source extraction reports what the new source actually says instead of requiring the old validity interval or exception to remain applicable.

The first loss was in `prepared-bus-data-adapter.mjs`: the TNDS matcher reused the stop-to-shard map keyed at the BODS prefix length (three characters) to find selected StopPoints under TNDS's independently configured five-character prefix. That map lookup always returned an empty selected set for this source, so the adapter requested zero matching TNDS files despite the verified shards. The matcher now compares each TNDS prefix directly with the selected physical StopPoint IDs. A regression test uses nine-character stop IDs, BODS prefix length three, TNDS prefix length five, two selected prefixes and an unrelated prefix; it requires one matching TNDS shard to be loaded and excludes the unrelated shard.

After the correction, the application adapter loaded both authentic Route 230 shards from the retained prepared output. The normal `buildServiceSummaries` reconciliation combined their stop-scoped rows into one Route 230 / Centrebus South / Caddington Woods summary with all 15 weekday and Saturday departures and the source's unresolved calendar-profile warning. The focused prepared-data adapter suite passes 17/17. This is a real-source, production-preparer and application-domain replay against retained Route 230 evidence, not the full national candidate or a substitute for hosted S15 qualification.

The corrected source extraction and current/demo date gates, independent Run #75 workflow lane, and connected child-workflow preflight remain part of Sprint 15. Current national candidate runtime, Browser/Word/map/A3 gates, Route 657 current-source reconciliation, full Run #75 replay, and read-only publication infrastructure are still outstanding. At this checkpoint, no hosted attempt had yet been dispatched.

### Sprint 15 hosted dispatch outcome — 11 December 2026

The corrected candidate was committed and pushed as `7b0ac58e46f9c975cb505761713f3cf2b31fe8fd`, parent `7ec70f1b532a2c6d1d00be61d4c41bde8062b574`, with the established qualification-only marker. The push-triggered AU-3-C3 workflow was skipped as intended. A mistaken first dispatch to the unrelated S2E-1 workflow ID `392897964` was rejected with HTTP 422 before creating a run. The one actual Sprint 15 dispatch used the registered Sprint 13 dispatcher ID `448228278`; GitHub created run `48757587481`, attempt 1, against exact SHA `7b0ac58e46f9c975cb505761713f3cf2b31fe8fd`, but it ended `startup_failure` with zero jobs and no logs. No Sprint 15 reservation artifact was created. No source, candidate, Run #75, browser, export, capacity or infrastructure gate ran.

The dispatched workflow file `.github/workflows/atlas-sprint13-release-qualification.yml` is not present on frozen `main` (the GitHub Contents API returned 404 for that path at `main`), although it is present on the engineering branch. GitHub's [manual workflow documentation](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) requires a `workflow_dispatch` workflow file on the default branch. This is consistent with the zero-job startup failure; GitHub exposed no runner diagnostics to identify a more specific cause. Correct registration would require a default-branch workflow change or an already-registered, default-branch wrapper that safely forwards the exact Sprint 15 authorization. Both require separate Product Owner authority because this assignment protects `main`. The one-attempt Sprint 15 authorization is consumed; no second dispatch or workaround is permitted under this assignment.

After the hosted outcome, local work remained at the tested and pushed `7b0ac58` candidate. Any subsequent local-only continuation must be a separately identifiable commit and cannot inherit a qualification result from run `48757587481`.

Before the single S15 run, verify the exact final local SHA and clean code worktree, frozen `main`, PR #56 identity/state, registered manual workflow, existing source artifact identities/expiry, zero-spend protections and absence of a Sprint 15 reservation. Then push only the engineering branch and dispatch the registered workflow once with explicit Sprint 15 authorization. The corrected child preflight now handles that actual reusable-workflow event. No main, PR #56, live data, production route, deployment, or release state has been changed.

## Engineering learning record

The over-capacity result was traced to the allocation unit: the South West was treated as indivisible even though the prepared dataset and client routing contract use smaller service shards. Balancing exact shards is proportionate because it reuses the existing path map and publication roots while preserving every source file and its hash. Its trade-off is that a root can contain several regions or only part of one region; the publication manifest and shard map must therefore remain authoritative.

The prior A2 HTTP 503 was a transient availability outcome. Bounded retries improve resilience to temporary Pages propagation while preserving a hard failure on persistent outages and identity/authentication problems. This work does not change production state or show that a weekly production update has run.

Potential UK-SPEC evidence themes are: investigation and diagnosis of a cross-layer storage limit; selection and validation of a deterministic partitioning design; risk control through preserved ceilings, exact source lineage and isolated rollback; and communication through machine-readable gates and reproducible evidence. Any competence claim requires Joe's own review, decisions and demonstration of understanding; AI-assisted changes alone are not personal evidence.

## Sprint 15 local continuation — 11 December 2026

The single Sprint 15 hosted attempt is run `48757587481`, attempt 1, against
`7b0ac58e46f9c975cb505761713f3cf2b31fe8fd`. GitHub returned
`startup_failure` with zero jobs and no logs because the registered dispatcher
is absent from frozen `main`; the authority is consumed and no retry is made.
The failure did not run or qualify any downstream gate.

The retained S14 review candidate (artifact `16429774913`, digest
`sha256:3191923f33fc15edae79314dbc7833eb9103016b2d7e9ff05fe65a060d1b17fe`)
was used locally without regenerating or replacing national data. A headless
runtime audit on 11 December passed **37/37 controls**, including all eight
TNDS regions, Pipers, Waltham, Chingford, Route 657's current GTFS calendar,
Word route parity, and browser request/error controls. It read 464 prepared
candidate files; acquisition, publication and deployment were all false. The
detailed report is retained at
`.s15-evidence-48523279592/review-candidate-48584500054/runtime-audit-2026-12-11-final.json`.

The Route 230 loss was in runtime shard selection: TNDS uses a five-character
StopPoint prefix while BODS uses three characters. Selection now compares each
TNDS prefix directly with selected physical StopPoint IDs. Both authentic
Route 230 stop-prefix shards are loaded, their TNDS record is attached once to
the BODS-primary service, and BODS departures remain unchanged. An assertion
that had demanded a separate TNDS Route 230 planner row was corrected to
require retained TNDS provenance on the merged service. A regression confirms
that two copies returned by separate stop-prefix shards create one supplementary
source record and no duplicate departures.

The candidate Bus snapshot is dated 10 December and its configured freshness
window runs through 18 December. The 11 December Pipers and Chingford UI replays
and 14 December Pipers, Waltham and Chingford demo-date replays completed actual
site selection, confirmation, assessment, Sources & Checks, acknowledgement,
Word export and standalone A3 map export. Chingford's 11 December replay received
current TfL timetable responses for Route 657. The candidate TNDS manifest has
no dataset-wide timetable validity interval; this is recorded as **not
declared**, not represented as verified. Individual timetable calendars remain
the relevant date evidence. Route 657's retained GTFS calendar is valid from
10 December 2026 to 10 September 2027, runs on weekdays, and carries its
date-specific exceptions. 30 November is outside that current calendar's
validity, so the historic no-service expectation remains a historical control
rather than a requirement imposed on the newer source snapshot.

The focused prepared-data and date-qualification checks pass. The full local
`bus-timetable-merge.test.mjs` replay could not complete because its immutable
Run #75 input is not mounted in this worktree; using the newer S14 candidate
correctly fails the test's historical source-date assertion and is not a
substitute. The complete Run #75 suite passed in the S14 hosted run before this
local-only continuation; it has not been rerun on this continuation SHA. The
retained S14 candidate and historic Run #75 remain separate.

The exact-once five-root capacity allocation remains measured below the
900,000,000-byte ceiling, with minimum measured headroom of 76,192,831 bytes.
Local contract and lifecycle checks cover isolated publication and independent
rollback, but Sprint 15's zero-job hosted attempt did not exercise operational
publication, authenticated infrastructure, or a weekly production update. The
Sprint 14 job log identifies the empty preflight output's cause: the repository
secret exists, but the historical Sprint 13 caller did not forward it to the
Sprint 14 reusable workflow and that callee did not declare it. The child thus
received no `ATLAS_REFERENCE_DATA_TOKEN`; the old probe threw before writing
JSON. The current caller explicitly forwards the optional secret, the reusable
workflow declares it, and the probe converts an absent credential into a
structured `MISSING_PUBLICATION_CREDENTIAL` result. That negative case was
verified locally without a credential or network access. Actual Pages/repository
write access remains unverified until the corrected hosted gate runs.
No production publication, activation, deployment, refresh, or routing change
occurred.

The loopback-only optional-iBus preview is available at
`http://127.0.0.1:8769/atlas/?review=v2&ibus-preview=optional#modules`. It uses
the retained candidate and intentionally omits iBus operator enrichment.
Exact report files remain in `.s15-evidence-48523279592`. Candidate review does
not imply Product Owner acceptance or release readiness.

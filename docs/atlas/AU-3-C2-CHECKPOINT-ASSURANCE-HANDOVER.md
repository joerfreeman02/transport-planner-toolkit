# ATLAS AU-3-C2 — Checkpoint Assurance and Source Reconciliation

**Status:** engineering implementation in progress; hosted gates and the single replay have not yet run.

## Scope and safety

This work continues AU-3-C2 on `codex/atlas-auto-updater-au3-c2-20261130`, based on `10498397f30977c8f8423940ed979589268dc160`. It does not alter frozen `main` (`8f1d8ae50405ec4acf38dd66d6c8f60896a5649e`), PR #56, production data routing, active Bank B, rollback data, publication repositories, credentials, release metadata, or the national source artifacts.

The only national replay is behind a separate commit-message gate, after exact-SHA offline verification, a hosted upload/download rehearsal, source reconciliation against the retained C artifact, and the existing Bank B/Bank A preflight pass. A durable GitHub Actions artifact reservation blocks a second replay attempt. The replay inputs remain primary artifact `15189771956` and TNDS artifact `15191935225` from run `45980750752`, with their recorded SHA-256 digests. No source reacquisition is planned.

## Checkpoint workflow correction

`validate_candidate.py` previously emitted its structural report only to stdout. The national workflow later copied `$RUNNER_TEMP/candidate-validation.json`, which did not exist. The validator now accepts `--report PATH`, writes the same JSON bytes it prints, and the national candidate workflow supplies that path. A regression test compares the persisted report with stdout.

The C2 hosted small rehearsal builds a small synthetic prepared V2 candidate using the existing candidate-preparation test helpers. It then runs the real validator, NPTG review materializer, B checkpoint creation and verification commands. The checkpoint artifact is uploaded, restored in a separate job, and verified again against the exact producer run and commit. A tampered copy must fail verification; the pristine restored artifact is checked again afterward. Synthetic fixture lineage is explicitly labelled and is not national-source evidence.

The national candidate workflow now saves a partial Bus/TNDS/NPTG capacity measurement and runner-space record immediately after B and before iBus construction. It is explicitly marked `PARTIAL_BEFORE_IBUS`; it cannot satisfy full publication capacity or eligibility gates. Full five-root capacity remains measured only if the complete iBus index is built.

## Retained iBus source reconciliation

The comparison job downloads and verifies the retained C artifact from run `46403098542` (artifact `15371592120`, archive SHA-256 `b7a8c31edf90733c26f77913b65423faf23dfa7e55ba84df652bb45f9f85c8c7`, producer commit `af56aa4d88e14b6c284197d1946e0bcd38b1980b`). It reruns the legacy productive-only classification and current all-pattern classification using only the raw ZIPs in that artifact, verifies each ZIP against the retained report hashes, and emits the exact source rows and source fields for both:

- Friday: contract/service line 166, pattern 5329, sequence 52, `Stop_Point_Idx=25963`.
- Monday: contract/service line 110, pattern 1056, sequence 1, `Stop_Point_Idx=20019`.

The Friday Pattern_data archive SHA-256 (`ec0c9536c2225dc179af1302bd5d5d3db46d4005dc2176c86fbc3fabb7e7c1e2`) and Stop_Point archive SHA-256 (`f548fc97783ef62878288d791c6960e80267ad1ea92c640b0920e50e1da4d82b`) are asserted by the reconciliation script. The hosted report must supply the actual recomputed population, classification, record fields and comparison with the retained Monday report before conclusions are recorded here. No identifier inference or production-index change is authorized by this diagnosis.

## Checkpoint and capacity results

| Gate | Result |
|---|---|
| Exact-SHA offline suite on final replay commit | Pending hosted run |
| Small prepared-candidate B creation and local verification | Pending hosted run |
| Hosted B artifact upload | Pending hosted run |
| Independent artifact download and byte verification | Pending hosted run |
| Corruption rejection and pristine recovery check | Pending hosted run |
| Retained C artifact hash and stage verification | Pending hosted run |
| Same-source old/current diagnostic comparison | Pending hosted run |
| Active Bank B / proposed inactive five-root A preflight | Pending hosted run |
| One national B checkpoint creation and restore | Pending replay; not yet authorized by the workflow gates |
| Partial Bus/TNDS/NPTG capacity and runner-space evidence | Pending replay |
| Full iBus / complete candidate / D state | Pending replay; must remain blocked if source contract is incomplete |

## V1 production path and eligibility finalizer

The production workflow `.github/workflows/atlas-bus-data-refresh.yml` defaults to `prepared_schema: v1`. Its V2 path is explicitly `--bus-only-diagnostic`; the finalizer, full capacity gates and verified publication checkpoint execute only on `main` for non-V2 preparation. `finalize_candidate_eligibility.py` refuses review-only or diagnostic candidates and requires exact candidate/run identity, mandatory source hashes and validity, complete valid iBus evidence, NPTG, deterministic GitHub run evidence, and full capacity measurements. AU-3-C2 does not enable or route V2 data to production.

## GitHub tooling adoption review

- **Dependabot:** retain the existing configuration.
- **Codecov:** defer pending a separate coverage and repository policy decision.
- **OpenSSF Scorecard:** defer to separate security governance review.
- **Sentry:** defer pending telemetry, privacy and retention approval.
- **Renovate:** defer while Dependabot is the selected dependency updater.

No tooling was installed or configured.

## IET handover

The checkpoint rehearsal demonstrates exact producer identity, report persistence, content inventory hashing, artifact recovery and fail-closed corruption handling. The iBus reconciliation documents how official data population and mapping rules affect unresolved pattern counts without changing passenger-facing semantics. The national replay, if it passes its prerequisites, remains review-only and keeps planner, publication and production eligibility false. This evidence is an engineering learning record, not a claim about the Product Owner’s personal competence.

## Closeout record

This section will be completed from the hosted run and GitHub artifact metadata after the single gated replay. Record the final branch SHA, check run and job IDs, exact test totals, both diagnostic populations and row-level source fields, artifact IDs/digests/sizes, restore result, capacity output, B/C/D state, worktree status and push confirmation. If any pre-replay gate fails, the national replay must remain unexecuted and this handover must state that exact blocker.

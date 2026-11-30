# ATLAS AU-3-C2 — Checkpoint Assurance and Source Reconciliation

**Status:** pre-replay engineering gates passed on `fe6266cf2f49bb9d4d543fae00ae672f714d1b07` (GitHub Actions run `46420963835`). The first replay-marker commit changed only this handover file and did not dispatch Actions because the workflow path filter omitted it. No replay or reservation was created. The workflow trigger now includes this handover; the single authorized replay remains unstarted.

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

The Friday Pattern_data archive SHA-256 (`ec0c9536c2225dc179af1302bd5d5d3db46d4005dc2176c86fbc3fabb7e7c1e2`) and Stop_Point archive SHA-256 (`f548fc97783ef62878288d791c6960e80267ad1ea92c640b0920e50e1da4d82b`) are asserted by the reconciliation script. The hosted same-source recalculation passed against 769 retained, hash-verified source objects (base version `20261127`): 693 service lines, 767 contract lines, 2,729 productive patterns, 8,191 patterns overall, 110,754 productive stop references and 123,349 references across all patterns. The legacy productive-only and current productive-only rules each found one unresolved productive reference. The expanded all-pattern review found 5,349 unresolved references and one incomplete productive pattern; that larger count includes nonproductive source patterns and is not a count of missing productive stops.

The retained report's `110/1056/1/20019` row is present in the same source as contract/service line 110, pattern 1056, sequence 1, stop point 20019, but its `Pattern.Type` is `2`. It is not a productive raw reference and does not contribute to either productive unresolved count. Its retained Stop_Point row is “Hounslow”, LBSL stop code `AV`, with no NaPTAN code. The retained report had recorded it as unresolved; the independent raw-source reconciliation separates it from productive service coverage. The Friday `166/5329/52/25963` target is a productive raw reference and remains unresolved under both the legacy and current productive-only rules. Its retained Stop_Point row is “Hail & Ride Rose Bushes”, LBSL stop code `HC880`, SMS code `48035`, with no NaPTAN code. These are review findings only; no identifier inference or production-index change is authorized.

## Checkpoint and capacity results

| Gate | Result |
|---|---|
| Exact-SHA offline suite on pre-replay SHA `fe6266c` (immutable Run #75 restore; deterministic Node suite; 15 Bus preparation/publication tests; 330 iBus review tests; 9 iBus acquisition/validity tests) | Passed in run `46420963835` |
| Small prepared-candidate B creation and local verification | Passed in run `46420963835`; synthetic fixture, review-only |
| Hosted B artifact upload | Passed; artifact `15379470659`, 10,109 bytes, digest `sha256:85bd6d292d29219b8d4cc60a5b0ab5f9d2fd15f4d4e8c2e101569d460b888aa0` |
| Independent artifact download and byte verification | Passed in separate restore job |
| Corruption rejection and pristine recovery check | Passed; injected byte change rejected, pristine checkpoint re-verified |
| Retained C artifact hash and stage verification | Passed; artifact `15371592120`, digest `sha256:b7a8c31edf90733c26f77913b65423faf23dfa7e55ba84df652bb45f9f85c8c7` |
| Same-source old/current diagnostic comparison | Passed; report artifact `15378691886`, 37,514 bytes, digest `sha256:cf3c16bbd342934dbdd1b3b35a0515b9570ea48e29a2bde76a3349d6a8e83ec4` |
| Active Bank B / proposed inactive five-root A preflight | Passed; artifact `15378482102`, 1,090 bytes, digest `sha256:27bbe1e0e376169134235960557aab0b4f5f58f3d7d25c65972d76e2b3e025e5` |
| One national B checkpoint creation and restore | Pending the single gated replay |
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

After the pre-replay gates passed on `fe6266c`, the controlled replay marker remains the only authorized way to start national candidate preparation. Record the replay SHA, check run and job IDs, exact test totals, source artifact IDs/digests/sizes, B/C/D state, capacity output, worktree status and push confirmation after that single run completes. If the replay or any downstream source/eligibility gate fails, report the resulting review-only or incomplete state; do not refresh sources or rerun national acquisition.

# ATLAS AU-3-C2 — Checkpoint Assurance and Source Reconciliation

**Status:** the one authorized national replay was attempted in GitHub Actions run `46422215883` on marker SHA `9fee766750fa913bf54a87b14ee658c75686012b`. It stopped before national B checkpoint creation because NPTG review materialization rejected the candidate. The replay reservation is consumed; no retry is authorized or scheduled.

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
| Exact-SHA offline suite on pre-replay SHA `fe6266c` | Passed in run `46420963835` |
| Exact-SHA offline suite on replay-marker SHA `9fee766` (Run #75 immutable restore; full deterministic ATLAS suite; 15 Bus preparation/publication tests; 330 iBus review tests; 9 iBus acquisition/validity tests) | Passed in run `46422215883` |
| Small prepared-candidate B creation and local verification | Passed on replay-marker SHA; synthetic fixture, review-only |
| Hosted synthetic B artifact / separate restore / corruption rejection | Passed; artifact `15379577197`, 10,106 bytes, digest `sha256:f35a95cff319b6f71e2f571be5c10b17ec0dceead5c5400a00e88eacd5db33aa`; separate restore re-verified pristine bytes after rejecting injected corruption |
| Retained C artifact hash and stage verification | Passed; artifact `15371592120`, digest `sha256:b7a8c31edf90733c26f77913b65423faf23dfa7e55ba84df652bb45f9f85c8c7` |
| Same-source old/current diagnostic comparison | Passed; artifact `15379737054`, 37,514 bytes, digest `sha256:50be815406386b37433d9f1ffaee7f71ddc67c45e5fa10ca39651b0d8b95d7cd` |
| Active Bank B / proposed inactive five-root A preflight | Passed; artifact `15378334338`, 1,090 bytes, digest `sha256:3ffab9fd86335aaa0981f20f6825615a907d879eb493ccdf4fbfd5b8afc0dfad` |
| Single replay reservation | Passed; artifact `15379572617`, 343 bytes, digest `sha256:fd5807fa694797deecad303ac0ca9443a706f7df723bf4472bad3e6d698b9838` |
| Fixed primary and TNDS snapshot restores from run `45980750752` | Passed; supplied artifact IDs and digests verified; refresh ran with `--acquisition-disabled` |
| National Bus/TNDS build and structural validation | Passed in candidate job `141862976139` |
| NPTG review materialization | Failed in candidate job `141862976139`: `NPTG publication requires a V2 candidate with an authoritative NPTG source hash and locality shards.` |
| National B checkpoint / partial-capacity artifact | Not produced; both workflow steps follow the failed NPTG materialization step |
| iBus construction and complete candidate | Not reached |
| C2 D-gate recovery | Failed in job `141905032281` before producing D evidence because `atlas-au3-c1-national-prepared-46422215883` did not exist (B checkpoint upload was not reached) |

The saved source-snapshot metadata records NaPTAN/NPTG HTTP HEAD probes as `PROBE_UNAVAILABLE` at `2026-11-27T10:19:16Z`. These are historical metadata in the restored snapshot, not new source acquisitions by the C2 replay. The candidate command used the exact primary and TNDS snapshots and `--acquisition-disabled`. No successful NPTG refresh or materialization occurred.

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

The checkpoint rehearsal demonstrates exact producer identity, report persistence, content inventory hashing, artifact recovery and fail-closed corruption handling. The iBus reconciliation documents how official data population and mapping rules affect unresolved pattern counts without changing passenger-facing semantics. The single national replay reached the Bus/TNDS build and validation, but NPTG materialization stopped the pipeline before an independently recoverable national B checkpoint. No complete candidate or D-state report exists. Planner, publication and production eligibility were never granted. The replay reservation is consumed and the candidate must not be rerun under this authorization. This evidence is an engineering learning record, not a claim about the Product Owner’s personal competence.

## Closeout record

The single controlled replay was dispatched from `9fee766750fa913bf54a87b14ee658c75686012b` in run `46422215883` and concluded `failure`. Its durable reservation is artifact `15379572617`. The candidate step restored the fixed primary artifact `15189771956` (`sha256:0ce5d2e363e1ac44786bc5f384a9f71f809940207bd7cb1e91dff8a9c5c1fe5c`) and TNDS artifact `15191935225` (`sha256:201c2b47e2ee8c817f48ddc21b843528e5d62f76c386659d2d0196b4c09e482d`) from run `45980750752`. Candidate preparation and structural validation passed; NPTG review materialization failed with the precondition above. No national B, partial-capacity, iBus, or D-gate artifact was produced. The D job failed trying to download the absent B artifact. The only remaining technical blocker is the missing authoritative NPTG source/shards required by the review materializer; resolving it needs a separately authorized source-evidence/recovery assignment. No second replay, source refresh, live-routing change, publication, or production change was made.

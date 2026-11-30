# AU-3-C1 Source Resilience and Candidate Recovery Handover

**Date:** 30 November 2026
**Branch:** `codex/atlas-auto-updater-au3-c1-20261130`
**Base:** `8254743f94be5b11a666edee51ad29991be8003e`
**Status:** Engineering evidence is being completed on the exact branch head. This is not a production release or a Beta.2 acceptance record.

## Executive summary

AU-3-C1 addresses two release-engineering weaknesses without changing the production iBus mapping rule or application assessment behaviour:

- The TfL review path now preserves all pattern stop references, including unresolved references, and classifies mapping gaps without fabricating identifiers or producing a serving index.
- Independent checkpoint tooling binds prepared data and raw iBus evidence to exact producer/run identities, source digests, structural validation and explicit ineligibility. Checkpoint restore verifies the complete file inventory and its SHA-256 hashes.
- Production planner eligibility now requires GitHub Actions evidence for the exact deterministic test step, complete source/region evidence, NPTG and date-valid complete iBus manifests, full capacity measurements, and exact structural-validation/candidate identity.

The production iBus builder remains fail-closed. Any future partial-pattern application semantics require approval of [ADR-018](../adr/ADR-018-tfl-ibus-partial-pattern-evidence-proposal.md).

## iBus source investigation

The AU-3 finding used TfL `Base_Version` 20261127: service line 166, pattern 5329, sequence 52, `Stop_Point_Idx=25963`. The prior diagnostic showed one matching `Stop_Point` record with a missing `NaPTAN_Code`. This is a source-data omission in an existing reference row, not a missing row. The official TfL schema describes `NaPTAN_Code` as optional and includes other fields such as `SMS_Code` and `Stop_Type`; those fields can help classify and audit a row, but none is silently substituted for a NaPTAN identifier.

The AU-3-C1 exact-head hosted source audit checks the current official `Base_Version.xml`, its validity window and all relevant source archives. It records passenger (`Type=1`) and out-of-service pattern types separately, every ordered stop reference, full source fields for the matching stop rows, exact identifier cross-references, affected/unaffected pattern counts and byte hashes. It can distinguish “no Stop_Point record,” “record has no NaPTAN,” ambiguous multiple IDs, and inconsistent duplicates. Its completeness result considers unresolved productive patterns, duplicate pattern identity and productive patterns with no stop references. Its output is review-only, carries no operator conclusion and cannot enter planner or publication flows.

The raw pair associated with the original AU-3 finding was:

- `Pattern_data_166_20261127.zip`: 3,734 bytes; SHA-256 `ec0c9536c2225dc179af1302bd5d5d3db46d4005dc2176c86fbc3fabb7e7c1e2`.
- `Stop_Point_20261127.zip`: 2,142,590 bytes; SHA-256 `f548fc97783ef62878288d791c6960e80267ad1ea92c640b0920e50e1da4d82b`.

These values identify the historical AU-3 source pair only. They are not represented as a fresh AU-3-C1 retrieval. The exact-head workflow records the newer official version and findings in its retained C checkpoint.

## Fault isolation and transport implications

`diagnose_tfl_ibus_stop_mappings.py` reads the same official archives as the production builder but has a separate review-only output contract. `unresolved_mapping_records` classifies unresolved identifiers. `classify_patterns` groups references by pattern, orders by source sequence, retains each reference and matched `Stop_Point` rows, and marks only fully mapped patterns as `safeForOperatorIndex`. The diagnostic writes no index, and its top-level runtime and eligibility fields are explicitly false.

The failure modes have different evidence and consequences. A missing row may indicate a referential-integrity gap; a present row without an identifier may be a source-record omission or an operational record; conflicting duplicate IDs are ambiguous. These must not collapse into one fabricated mapping. A productive pattern with a gap is materially incomplete for downstream-location claims. A separate complete pattern may remain useful as separate evidence, but must not be used to infer the missing pattern’s direction or journey. Current product behaviour remains fail-closed pending ADR-018.

## Checkpoint and recovery architecture

The checkpoint utility `tools/atlas-bus-data/au3_c1_checkpoints.py` supports:

- **B — `B_NATIONAL_PREPARED`:** exact application release identity, validated review-only Bus/TNDS/NPTG content, complete nine-region BODS and eight-region TNDS sets, exact raw primary/TNDS artifact IDs and digests, structural validation report hash, producer workflow/run/attempt/commit/ref/event and content inventory.
- **C — `C_IBUS_SOURCE_REVIEW`:** official version and validity, raw source-object identities, preserved review report and every inspected archive. It verifies the bytes and sizes against the source-object hashes, then fingerprints the full evidence tree.
- **D — combined full review candidate:** existing review-candidate composition and measurement path. It is allowed only when source and compatibility gates permit it. If the production iBus builder rejects the current source, D remains blocked and B/C remain independently recoverable.

Every checkpoint sets planner, publication and production eligibility to false. A restored checkpoint must match the expected stage, producer run and commit and must have the same file list, file sizes, file hashes and manifest fingerprint. The current hosted AU-3-C1 run is configured to execute offline gates first, preserve C, then perform at most one national replay using the retained AU-3 raw artifacts (primary `15189771956`, TNDS `15191935225`) and preserve B before the iBus index step. Historical source artifacts are reused, not described as fresh acquisition. The hosted run’s exact inputs, digests, timings, artifact sizes, restore verification and outcome must be recorded below after completion.

This ordering prevents an iBus mapping failure from discarding a completed 73-minute national preparation. The stored B checkpoint contains the prepared candidate and validation evidence; C contains raw iBus evidence and the diagnostic. No national-data repository writes or bank activation are performed.

## Eligibility safeguards and release identity

`verify_github_candidate_evidence.py` calls the GitHub Actions API and verifies the exact workflow run ID/attempt, commit, main ref, allowed trigger, candidate job, and successful “Run deterministic ATLAS checks” step. It also hashes the retained test log; a non-empty log by itself is not accepted. `finalize_candidate_eligibility.py` requires this evidence and binds its output to the exact candidate status, Bus/TNDS manifests, release metadata, source coverage, NPTG, full date-valid iBus index, complete deterministic tests and measured capacity. Missing iBus/NPTG data or capacity fields fail closed. Review-only and diagnostic candidates cannot be promoted.

The original Beta.2 application checkpoint is `12b2c1425cdf61ba997e9206ce6ffb078f3859a9`. AU-2/AU-3 integrated runtime changes and current application metadata are separate identities. The prepared V2 source branch preserves `2.0.0-beta.1` / `ATLAS-2.0.0-beta.1-20261025`; that metadata must not be renamed to Beta.2 by this engineering task. Recommended future identity: an explicitly approved integration commit descended from the original Beta.2 checkpoint with each AU-2/AU-3 runtime change traceable and its Beta.2 acceptance evidence rerun. Product Owner and Technical Director approval are required for that release identity.

## Verification record

This section must be completed from the exact-head GitHub Actions results before the checkpoint is considered complete:

- Full deterministic Node suite against immutable Run #75: **pending hosted exact-head run**.
- Full Bus preparation/publication Python suite: **pending hosted exact-head run**.
- Full iBus source and review-only fault-isolation suite: **pending hosted exact-head run**.
- NPTG runtime/publication, topology, capacity, rollback and candidate identity regressions: **included in the exact-head suites; results pending**.
- Checkpoint tests (complete B restore, corruption, missing files, stale validity, mismatched producer, C incomplete evidence and ineligible flags): **included; results pending**.
- Newer live iBus source result and C artifact restore: **pending hosted exact-head run**.
- National preparation B artifact and restore: **pending the one controlled hosted replay**.
- Combined D measurement: **not yet measured; it remains blocked if the iBus source contract is incomplete**.
- Local Python verification is unavailable in this Windows workspace (Python launcher resolves to an uninstalled Microsoft Store shim; no `py` launcher). Python test claims must therefore cite the hosted Python 3.11 results.

## Engineering trade-offs and limitations

The approach intentionally spends some additional artifact storage to retain B and C separately; this is cheaper and more recoverable than repeating national preparation after a source-specific failure. SHA-256 establishes byte identity, not that TfL, BODS or TNDS content is accurate. Source validity is independently recorded, and structural validation checks the prepared shape. Review-only isolation reduces diagnosis scope but does not make an incomplete source suitable for a passenger-facing conclusion.

The diagnostic preserves official source relationships, but a missing NaPTAN mapping cannot itself establish whether a stop is passenger-serving. `Stop_Type`, SMS relationships and official pattern type are evidence to assess; they are not authority to infer a replacement identifier. An independent authoritative source may supplement/fallback only where the existing exact stop/route contract permits it and the output keeps that authority visible.

## IET Engineering Understanding and Professional Competence

This section records engineering work and learning opportunities. It does not claim that Codex’s work demonstrates the Product Owner’s personal competence. Any personal competence statement or UK-SPEC submission remains the individual engineer’s decision and must be supported by their own experience and reflection.

| UK-SPEC area | Evidence and learning opportunity |
|---|---|
| **A — Knowledge and understanding** | Apply referential integrity to stop/pattern relationships; distinguish optional source fields from mandatory internal identifiers; understand TfL pattern type, version validity and sequence semantics. Review ADR-018 alternatives and explain why no inferred join is safe. |
| **B — Design, development and solving engineering problems** | Generic mapping classification, pattern-level fault isolation, exact-candidate finalization and staged B/C checkpoints; compare fail-whole-candidate with review-only isolation while preserving the production fail-closed contract. |
| **C — Responsibility, management and leadership** | Bind raw source artifacts and outputs to producer identities; separate review evidence from publication; keep national replay bounded and preserve rollback and Bank B unchanged. |
| **D — Communication and interpersonal skills** | Explain unresolved transport evidence, source authority, freshness, exact workflow outcomes and remaining approvals in a handover; identify what is established versus uncertain. |
| **E — Professional commitment** | Avoid unsupported passenger-service conclusions, preserve provenance, respect authorization boundaries, disclose verification limits and leave production and immutable regression data unchanged. |

### Knowledge-check questions

1. Why does a present `Stop_Point` row without `NaPTAN_Code` differ from a missing `Stop_Point` row, and why are neither safely repaired by matching a name or coordinate?
2. How do B and C checkpoints reduce recovery cost while keeping data integrity and source correctness as separate claims?
3. What exact GitHub evidence turns a test log from an untrusted text file into evidence for one candidate run, and what identities must still match?
4. Why can a complete pattern elsewhere on the same service line not establish the direction or downstream locations of an affected pattern?
5. Which evidence and approvals are needed before any proposed partial iBus pattern can influence planner output?

## GitHub tooling adoption review

- **Dependabot:** retain the existing configuration; no changes made.
- **Codecov:** defer adoption; a coverage pilot requires a separate decision and configuration review.
- **OpenSSF Scorecard:** defer; no workflow or permissions added.
- **Sentry:** defer pending privacy, data-minimisation, retention and consent decisions for precise location data.
- **Renovate:** defer in favour of the existing Dependabot configuration.

## Status and closeout

Complete this record after exact-head hosted evidence is available. Main, the original Beta.2 checkpoint, PR #56, Bank B, production and rollback data must remain unchanged. No production publication or automatic updater activation is part of AU-3-C1.

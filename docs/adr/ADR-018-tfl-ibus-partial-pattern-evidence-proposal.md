# ADR-018: TfL iBus Partial Pattern Evidence

**Status:** Implemented for isolated review candidates — production acceptance pending
**Date:** 30 November 2026; implementation evidence appended 4 December 2026
**Scope:** ATLAS bus assessment review-candidate behaviour when an official TfL iBus pattern contains one or more stop references without a unique NaPTAN mapping. Production serving remains fail-closed pending Product Owner acceptance.

## Context

The existing iBus operator-index builder treats a productive pattern with an unresolved stop reference as a source-contract failure. AU-3 observed one `Stop_Point` record for service line 166, pattern 5329, sequence 52, stop index 25963, with no `NaPTAN_Code`. The mapping is a referential-integrity condition: the source relationship is present, but the identifier required by the current serving index is absent. A name, coordinate, SMS code, or nearby stop is not sufficient authority to manufacture a NaPTAN join.

AU-3-C1 adds a review-only diagnostic that preserves every source pattern and ordered stop reference. It does not change application behaviour, create an operator index, remove the affected pattern, or mark a route complete. The diagnostic can isolate complete patterns from affected patterns for investigation, but it is not production evidence and cannot make a candidate eligible.

## Proposed decision

The Technical Director has authorized an isolated review-candidate implementation. The Product Owner has authorized this bounded continuation from the verified B checkpoint. The implementation must satisfy all of these constraints; production acceptance remains a separate decision:

1. Preserve the full official pattern and sequence, including unresolved entries. Never fabricate a stop ID, silently shorten a pattern, or state that an affected route or direction is absent.
2. Scope any qualification to the exact source, service line, pattern, direction and affected stop reference. Preserve unaffected complete patterns separately and do not extrapolate them to an affected pattern.
3. Permit a separately authoritative, exact-stop-and-route BODS/TNDS fallback only through the existing fallback contract. Mark its authority truthfully and expose the fallback and unresolved iBus source in Sources & Checks.
4. Do not infer principal locations or an operator conclusion from a pattern whose ordered passenger-serving stops are incomplete. Other independently complete patterns may support a distinct, clearly scoped conclusion only where the product contract explains that distinction.
5. If no exact authoritative fallback exists, keep the affected evidence qualified and actionable for review. Do not convert uncertainty into a negative service finding.
6. Preserve current source authority, effective dates, raw object hashes, mapping classification, completeness counts, and warning provenance in the candidate.
7. Keep planner, publication and production eligibility false whenever the product contract requires an unresolved source gate.

## Alternatives considered

- **Infer an ID from SMS code, location or name:** rejected because these fields are not a demonstrated unique NaPTAN relationship and could attach a journey to the wrong physical stop.
- **Drop the unresolved reference and retain the remainder:** rejected because it changes the ordered journey pattern and can reverse or distort downstream principal locations.
- **Reject the entire national candidate:** safe but operationally expensive; this remains the current production behaviour until a reviewed generic contract exists.
- **Isolate affected patterns for review while retaining complete ones:** recommended for investigation only. It preserves source evidence and enables impact analysis without asserting a production result.

## Consequences and approval

The implementation changes review-candidate index and assessment behaviour only. It does not change production data routing, bank activation, publication, planner eligibility, application version/build, or the source authority hierarchy. The candidate remains non-production until the Product Owner accepts its presentation and the Technical Director accepts the production implementation gate.

## Isolated review implementation — 4 December 2026

The generic builder now retains every ordered `Stop_In_Pattern` reference with its sequence number, `Stop_Point_Idx`, optional `NaPTAN_Code`, and an explicit mapping status. A productive pattern with one or more source-present records whose optional `NaPTAN_Code` is absent is marked `incomplete`; its legacy complete-only `orderedStopPointIds` list is empty, so consumers cannot mistake a shortened sequence for a complete pattern. The index and source provenance record total, complete and incomplete pattern counts and unresolved-reference counts, alongside the official version, validity, retrieval outcome, object URLs, sizes and SHA-256 values.

The builder still fails on missing `Stop_Point` records, missing pattern references, malformed/duplicate sequence numbers, conflicting mappings, invalid archives, mixed versions and other structural defects. The assessment adapter accepts an incomplete pattern only when its exact route-line/contract, known ordered stop references, endpoints, assessed stop and active dated journey evidence form a bounded partial match. It retains unresolved reference identity and returns `incomplete-pattern-evidence` without deriving an operator or complete route identity from that pattern. The affected source, service line, pattern, direction code, source stop index and sequence are included in an actionable service warning. Existing exact BODS/TNDS fallback logic and authority hierarchy are unchanged.

An isolated continuation workflow restores B artifact `15839250365` from producer run `47318198836`, verifies the GitHub artifact identity and full `B_NATIONAL_PREPARED` checkpoint inventory, then derives the candidate without changing the historical checkpoint or its source manifests. Only the official TfL iBus source is newly retrieved. The derived candidate records separate checkpoint producer and application commit/run identities, measures full five-root candidate capacity, and remains `plannerEligible=false`, `publicationEligible=false`, and `productionEligible=false`.

The unresolved Service 166 / pattern 5329 / sequence 52 / `Stop_Point_Idx=25963` “Hail & Ride Rose Bushes” remains a source-contract limitation. No NaPTAN is inferred from its name, LBSL code or SMS code. User-facing Sources & Checks and Word qualification remain required for the affected assessment. The reported 4 December failure was confirmed by the Technical Director’s job-log inspection as this missing optional mapping; it is not treated as a missing source row or fabricated code defect.

This implementation evidence does not authorize production activation. Final acceptance requires the exact candidate audit results, full capacity and source-eligibility review, plus separate Product Owner acceptance and Technical Director approval of production use.

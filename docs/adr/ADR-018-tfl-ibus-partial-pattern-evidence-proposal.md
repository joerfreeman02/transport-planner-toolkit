# ADR-018: TfL iBus Partial Pattern Evidence

**Status:** Proposed — Technical Director approval required
**Date:** 30 November 2026
**Scope:** Future ATLAS bus assessment runtime behaviour when an official TfL iBus pattern contains one or more stop references without a unique NaPTAN mapping.

## Context

The existing iBus operator-index builder treats a productive pattern with an unresolved stop reference as a source-contract failure. AU-3 observed one `Stop_Point` record for service line 166, pattern 5329, sequence 52, stop index 25963, with no `NaPTAN_Code`. The mapping is a referential-integrity condition: the source relationship is present, but the identifier required by the current serving index is absent. A name, coordinate, SMS code, or nearby stop is not sufficient authority to manufacture a NaPTAN join.

AU-3-C1 adds a review-only diagnostic that preserves every source pattern and ordered stop reference. It does not change application behaviour, create an operator index, remove the affected pattern, or mark a route complete. The diagnostic can isolate complete patterns from affected patterns for investigation, but it is not production evidence and cannot make a candidate eligible.

## Proposed decision

Keep the existing production index builder fail-closed until the Technical Director approves a separate implementation and the Product Owner accepts its assessment presentation. A future partial-evidence implementation should satisfy all of these constraints:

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

This proposal deliberately changes no serving semantics. It requires Technical Director approval before a production implementation, plus exact-head regression and Product Owner acceptance of the user-facing warnings and fallback authority. Until that approval, the existing fail-closed builder and source hierarchy remain authoritative.

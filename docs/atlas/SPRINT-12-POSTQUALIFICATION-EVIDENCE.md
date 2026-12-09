# Sprint 12 post-qualification evidence

Date: 9 December 2026  
Qualification candidate: `79f99616668c253b5f9a5afacf99063609d32d80`  
Hosted run: `48358825230`, attempt 1; result: **failed**. No second attempt is authorised or made.

## Immutable source evidence

The qualification used review-only checkpoint B artifact `15839250365`, producer run `47318198836`, commit `03ed509328466c222c9b48330ad5fe948b45ac32`, digest `sha256:d0af8dd6169c559c09ebe27b36f153fe33b40aff15748c53ba6e22470bfbdf25`; the hosted identity reports `productionEligible=false`. Its embedded prepared-source profile refers to Bus snapshot `b49e5c6a3ac71e9df5f48a10a0e05b8d09525472d820311942a658bf46301433` and TNDS snapshot `a90d80abc0f0cd66a3e917fdafa3564fd03e4f8e6e01a81e57fec78284ec7f61`, matching the two original source artifacts below.

The original primary snapshot is artifact `15189771956`, produced by run `45980750752` at `a88a56443e86c4e3ad35fef6d306c7a442181d71`; its artifact digest is `sha256:0ce5d2e363e1ac44786bc5f384a9f71f809940207bd7cb1e91dff8a9c5c1fe5c`. Its manifest snapshot ID is `b49e5c6a3ac71e9df5f48a10a0e05b8d09525472d820311942a658bf46301433`.

The original TNDS snapshot is artifact `15191935225`, from the same producer run, branch and commit; its artifact digest is `sha256:201c2b47e2ee8c817f48ddc21b843528e5d62f76c386659d2d0196b4c09e482d`. The producer run concluded failure, so this is source-level evidence only, not evidence that the source-preparation workflow passed. The independently identified TNDS snapshot ID is `a90d80abc0f0cd66a3e917fdafa3564fd03e4f8e6e01a81e57fec78284ec7f61`. The exact South East archive `sources/SE.zip` is 212,100,279 bytes and hashes to `cc0458bda6a2169fd334b43b2bef5331a043b391faea3870e3d7e9ad96281910`, matching its verified manifest entry. Both manifests mark their artifacts diagnostic/preparation evidence rather than production-eligible datasets; TNDS is also explicitly quarantined.

## Route 230 — Pipers Lane

The original TNDS source **does contain** Route 230 at both public Pipers control stops. The authenticated archive scan inspected 3,041 XML members with no oversized members. Two files matched the bounded stop/route text filter; parsing confirmed `bed_51-231-_-y08-1.xml` contains no Route 230 pattern and `bed_52-230-_-y08-1.xml` contains the relevant one. That member is 320,103 bytes and hashes to `0e64f1b5c6d13a96350592e4939b60fd1a74a7e6775bb46b954a633bb074f12c`. The corrected repository parser returns service `52-230-_-y08-1`, Centrebus South (`CBBH`), outbound Lyons Community Centre to Caddington Woods, validity 16 November 2026 to 31 July 2027.

Its ordered pattern includes Hillcrest Park (`021028151`) followed by Manor Road (`021013517`) in Woodside. The source has 15 distinct departures per weekday and Saturday at Hillcrest Park from 06:10 to 20:10 at hourly intervals; Manor Road departures are 06:12 to 20:12, also hourly. There is no Sunday schedule at those stops. TNDS calendar records retain weekday and Saturday profiles, but each is **partial** because `SpecialDaysOperation` is present and is not resolved by the current adapter. Do not treat these as fully adjudicated special-day rules.

The hosted candidate runtime report found BODS 230 but no prepared TNDS 230, while TNDS 231 was present. Therefore the previous test expectation that TNDS 230 should reach the planner is supported by the authenticated original source. The first transformation that omitted it has not been established; the corrected parser enables source-level evidence collection, but no national rebuild or second hosted run was allowed.

## Route 657 — Chingford

The original primary snapshot’s `sources/bods/london.zip` (329,261,532 bytes; SHA-256 `348f2be3bd55ffbfbef491b6d72848ce9c30ae4fb4ee9d9d834ec1b37738cb69`) identifies Stagecoach London (`OP53`), two directions, and a Monday-Friday calendar from 27 November 2026 to 27 August 2027. Both trip headsigns name “Woodford Wells, Bancroft's School”; that is not evidence of school-only operation. The service has 60 explicit `calendar_dates` entries, all exception type 2 (no service), including 30 November 2026. The source did not justify setting `schoolDayOnly=true`.

The previous runtime gate asserted “school-day-only” and was invalid. The replacement gate checks retained weekday flags, validity, the dated no-service exception and absence of an unsupported school-only claim. The actual candidate still had empty `calendarEvidence`, so the evidence-loss defect remains until the corrected builder is run through data preparation.

## Hosted result and local corrections

The hosted run authenticated/restored B and Run #75 and completed structural, capacity, immutable regression, Bus Python and checkpoint recovery steps. The fail-closed aggregate recorded: candidate Browser **failure**; Run #75 product audit **failure**; candidate runtime **failure**; review Python tests **failure**; source evidence **failure**. Individual Browser outcomes were Waltham failure, Pipers pass, Chingford pass. The immutable Run #75 regression gate passed; the separate product audit did not.

Post-run local-only corrections:

- Fix primary snapshot restore-root and TNDS parser export-name mistakes; create the source-evidence output directory and limit agency records to the agencies used by selected GTFS routes.
- Align Browser checks with the application’s actual Transport for London wording and route-specific unavailable-evidence warnings.
- Keep raw source-review diagnostic strings out of planner-facing Word rows; service-level qualifications remain available to Word.
- Preserve GTFS weekday calendars, validity bounds and typed date exceptions in prepared service records, with regression expectations that do not infer school-only service from a school-named headsign.

## Remaining qualification and release blockers

- The single hosted attempt remains failed. No later local correction inherits hosted qualification.
- The prior Run #75 audit also had 14 failures: twelve Word outputs exposed internal review text; one historical freshness assertion needs reconciliation with the Run #75 source date; and the Tufton control had no assessed stops. The Run #75 regression suite passing does not clear these product-audit failures.
- Candidate runtime still needs a rebuilt prepared dataset carrying Route 657 calendar evidence and an adjudicated TNDS Route 230 preparation path.
- Review Python tests could not be rerun locally because this Windows environment has no Python interpreter. Their two hosted failures have targeted corrections but remain unverified.
- Seven latest scheduled refresh runs (26 October–7 December) failed on protected `main`. The 7 December log confirms both exact blockers: production preflight requires three B roots despite the five-root bank, and Playwright is unavailable because locked JS dependencies were not installed.
- The verified AU-1 corrections exist on the engineering branch and their local tests pass, but they are not on `main`. The last-known-good source snapshot is from 27 November and is not current-data release evidence.
- The hosted candidate identified application version `2.0.0-beta.1`, build `ATLAS-2.0.0-beta.1-20261025`. Its review-only source profile reported Bus data age 5 days within the declared 8-day window, but TNDS age 12 days and `historical-checkpoint-source`; the candidate is explicitly not publication eligible.

No production data, routing, `main`, PR #56, publication, deployment or release was changed.

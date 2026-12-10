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

## Engineering learning record

The over-capacity result was traced to the allocation unit: the South West was treated as indivisible even though the prepared dataset and client routing contract use smaller service shards. Balancing exact shards is proportionate because it reuses the existing path map and publication roots while preserving every source file and its hash. Its trade-off is that a root can contain several regions or only part of one region; the publication manifest and shard map must therefore remain authoritative.

The prior A2 HTTP 503 was a transient availability outcome. Bounded retries improve resilience to temporary Pages propagation while preserving a hard failure on persistent outages and identity/authentication problems. This work does not change production state or show that a weekly production update has run.

Potential UK-SPEC evidence themes are: investigation and diagnosis of a cross-layer storage limit; selection and validation of a deterministic partitioning design; risk control through preserved ceilings, exact source lineage and isolated rollback; and communication through machine-readable gates and reproducible evidence. Any competence claim requires Joe's own review, decisions and demonstration of understanding; AI-assisted changes alone are not personal evidence.

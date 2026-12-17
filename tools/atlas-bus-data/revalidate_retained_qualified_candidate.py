#!/usr/bin/env python3
"""Recheck the original production gates without changing the retained publication."""
import argparse
import datetime as dt
import hashlib
import json
from pathlib import Path

from assemble_retained_qualified_candidate import RUN, SHA, ORIGINAL_STATUS, FINAL_STATUS, ELIGIBILITY, VALIDATION
from finalize_candidate_eligibility import finalize

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def revalidate(site, evidence):
    status = site / 'atlas/data/status/manifest.json'
    original_status = evidence / 'producer-original-status.json'
    original_evidence = evidence / 'eligibility-evidence.json'
    validation = evidence / 'candidate-validation.json'
    if (digest(status) != FINAL_STATUS or digest(original_status) != ORIGINAL_STATUS
            or digest(original_evidence) != ELIGIBILITY or digest(validation) != VALIDATION):
        raise ValueError('Retained producer identity differs from the reviewed candidate.')
    previous = json.loads(original_evidence.read_text(encoding='utf-8'))
    checked = finalize(site, validation, evidence / 'github-run-evidence.json', evidence / 'capacity-primary-bank.json',
                       alternate_measurement=evidence / 'capacity-alternate-bank.json', mode='production',
                       require_fresh_sources=True, verify_only=True, status_snapshot=original_status)
    # Composition time records this verification invocation. Source timestamps remain unchanged.
    previous['sourceGeneration'].pop('publicationCompositionAt')
    checked['sourceGeneration'].pop('publicationCompositionAt')
    if checked != previous or digest(status) != FINAL_STATUS:
        raise ValueError('Current substantive eligibility differs from the original evidence.')
    return {'schema': 'atlas-retained-eligibility-revalidation-v1', 'state': 'passed',
            'producerRunId': RUN, 'producerCommitSha': SHA,
            'verifiedAt': dt.datetime.now(dt.timezone.utc).isoformat().replace('+00:00', 'Z'),
            'originalEvidenceSha256': ELIGIBILITY, 'originalStatusSha256': ORIGINAL_STATUS,
            'finalStatusSha256': FINAL_STATUS, 'productionPublicationAttempted': False}

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--site', type=Path, required=True)
    parser.add_argument('--evidence', type=Path, required=True)
    args = parser.parse_args()
    result = revalidate(args.site, args.evidence)
    with (args.evidence / 'current-eligibility-revalidation.json').open('x', encoding='utf-8') as output:
        json.dump(result, output, indent=2, sort_keys=True)
        output.write('\n')
    print(json.dumps(result, indent=2))

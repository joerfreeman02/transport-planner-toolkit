#!/usr/bin/env python3
"""Compose only the authenticated, reviewed producer's original status overlay."""
import argparse
import hashlib
import json
import shutil
from pathlib import Path

RUN = '49819470700'
SHA = 'e0f193f39b9877a6f087ee09cfda121fff804afc'
ORIGINAL_STATUS = '77da70c4e0366b307d232e0edb7ffcc40f90480c424344e12919b38d10faa649'
FINAL_STATUS = '9c394e9956092a5d34abb080213923fe82488162eadca3e35fda8a19d46cca6a'
ELIGIBILITY = 'f6624ab7be585fad546fc4efbc3e15a0bd9c76f8b8fb20457315548e675d4e2a'
VALIDATION = '0addbb1cfdbf6cabf574cc7d3f5ac6bcc5f2ded262c9b4a86ef7932a98643339'
MANIFESTS = {'bus': 'b79e9a3b0607103001ccbf31a380bdd66ba596fbd0b959029c45952a526670d7',
             'bus-tnds': '789b93961b4bc7b5dc174eff191b98856ca704e94c11ead93060ed7acce82caa',
             'nptg': '18097f513db79285d2480a563c6b9e8c0e50afd03fea67a633dfce89854fb14b'}
EVIDENCE = ('candidate-validation.json', 'capacity-alternate-bank.json', 'capacity-primary-bank.json',
            'deterministic-atlas-suite.log', 'eligibility-evidence.json', 'github-run-evidence.json',
            'primary-source-checkpoint.json', 'root-health.json')

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def read(path):
    return json.loads(path.read_text(encoding='utf-8'))

def require(condition, message):
    if not condition:
        raise ValueError(message)

def assemble(prepared, inputs, site, evidence):
    # Both archives must first pass the GitHub identity and ZIP digest checks.
    require(not site.exists(), 'Destination site already exists.')
    original = prepared / 'atlas/data/status/manifest.json'
    final = inputs / 'pages-site/atlas/data/status/manifest.json'
    retained = inputs / 'qualification-evidence'
    require(digest(original) == ORIGINAL_STATUS and digest(final) == FINAL_STATUS, 'Status identity differs.')
    require(digest(retained / 'eligibility-evidence.json') == ELIGIBILITY, 'Eligibility identity differs.')
    require(digest(retained / 'candidate-validation.json') == VALIDATION, 'Validation identity differs.')
    status, eligible, validation = read(final), read(retained / 'eligibility-evidence.json'), read(retained / 'candidate-validation.json')
    require(status.get('repositoryCommit') == SHA and str(status.get('workflowRun')) == RUN
            and status.get('status') == 'validated' and status.get('productionEligible') is True
            and status.get('publicationEligible') is True and status.get('reviewOnly') is False
            and status.get('diagnosticOnly') is False, 'Final producer status is not eligible.')
    require(status.get('eligibilityEvidence') == eligible and eligible.get('state') == 'passed'
            and eligible.get('mode') == 'production' and eligible['producer']['commitSha'] == SHA
            and str(eligible['producer']['runId']) == RUN, 'Eligibility producer differs.')
    identity = validation['candidateIdentity']
    require(identity['repositoryCommit'] == SHA and str(identity['workflowRun']) == RUN
            and identity['statusManifestSha256'] == ORIGINAL_STATUS, 'Original validation identity differs.')
    require(eligible['checks']['sourceAndStructuralValidation']['reportSha256'] == VALIDATION,
            'Eligibility does not bind the original validation report.')
    for dataset, expected in MANIFESTS.items():
        require(digest(prepared / 'atlas/data' / dataset / 'manifest.json') == expected, f'{dataset} manifest differs.')
    require(not any((evidence / name).exists() for name in EVIDENCE if name != 'root-health.json'), 'Evidence destination would be overwritten.')
    evidence.mkdir(parents=True, exist_ok=True)
    current_health = evidence / 'root-health.json'
    if current_health.exists():
        require(not (evidence / 'current-root-health.json').exists(), 'Current health evidence already exists.')
        current_health.rename(evidence / 'current-root-health.json')
    require(not (evidence / 'producer-original-status.json').exists(), 'Original status evidence already exists.')
    shutil.copyfile(original, evidence / 'producer-original-status.json')
    for name in EVIDENCE:
        shutil.copyfile(retained / name, evidence / name)
    prepared.rename(site)
    shutil.copyfile(final, site / 'atlas/data/status/manifest.json')
    print(f'Restored original qualified producer {RUN}@{SHA} with its authenticated final status.')

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--prepared', type=Path, required=True)
    parser.add_argument('--inputs', type=Path, required=True)
    parser.add_argument('--site', type=Path, required=True)
    parser.add_argument('--evidence', type=Path, required=True)
    args = parser.parse_args()
    assemble(args.prepared, args.inputs, args.site, args.evidence)

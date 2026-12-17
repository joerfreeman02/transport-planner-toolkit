import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import assemble_retained_qualified_candidate as candidate
from finalize_candidate_eligibility import finalize

def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, sort_keys=True), encoding='utf-8')
    return hashlib.sha256(path.read_bytes()).hexdigest()

class RetainedCandidateTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.prepared = self.root / 'prepared'
        self.inputs = self.root / 'inputs'
        self.site = self.root / 'site'
        self.evidence = self.root / 'evidence'
        retained = self.inputs / 'qualification-evidence'
        original = write(self.prepared / 'atlas/data/status/manifest.json', {'status': 'validated'})
        validation = write(retained / 'candidate-validation.json', {'candidateIdentity': {
            'repositoryCommit': candidate.SHA, 'workflowRun': candidate.RUN, 'statusManifestSha256': original}})
        eligible = {'state': 'passed', 'mode': 'production', 'producer': {'commitSha': candidate.SHA, 'runId': candidate.RUN},
                    'checks': {'sourceAndStructuralValidation': {'reportSha256': validation}}}
        eligibility = write(retained / 'eligibility-evidence.json', eligible)
        final = write(self.inputs / 'pages-site/atlas/data/status/manifest.json', {
            'repositoryCommit': candidate.SHA, 'workflowRun': candidate.RUN, 'status': 'validated',
            'productionEligible': True, 'publicationEligible': True, 'reviewOnly': False, 'diagnosticOnly': False,
            'eligibilityEvidence': eligible})
        manifests = {name: write(self.prepared / f'atlas/data/{name}/manifest.json', {'dataset': name})
                     for name in ('bus', 'bus-tnds', 'nptg')}
        for name in candidate.EVIDENCE:
            path = retained / name
            if not path.exists(): path.write_text('retained evidence', encoding='utf-8')
        self.patches = patch.multiple(candidate, ORIGINAL_STATUS=original, FINAL_STATUS=final,
                                      ELIGIBILITY=eligibility, VALIDATION=validation, MANIFESTS=manifests)
        self.patches.start(); self.addCleanup(self.patches.stop)

    def test_restores_original_identity_and_keeps_current_health_separate(self):
        self.evidence.mkdir()
        (self.evidence / 'root-health.json').write_text('current health', encoding='utf-8')
        candidate.assemble(self.prepared, self.inputs, self.site, self.evidence)
        self.assertEqual((self.evidence / 'current-root-health.json').read_text(), 'current health')
        self.assertTrue((self.evidence / 'producer-original-status.json').is_file())
        self.assertTrue(json.loads((self.site / 'atlas/data/status/manifest.json').read_text())['productionEligible'])

    def test_changed_manifest_fails_before_any_output(self):
        (self.prepared / 'atlas/data/bus/manifest.json').write_text('{}', encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'bus manifest differs'):
            candidate.assemble(self.prepared, self.inputs, self.site, self.evidence)
        self.assertFalse(self.site.exists())
        self.assertFalse(self.evidence.exists())

    def test_changed_eligibility_and_existing_destination_fail_closed(self):
        (self.inputs / 'qualification-evidence/eligibility-evidence.json').write_text('{}', encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'Eligibility identity differs'):
            candidate.assemble(self.prepared, self.inputs, self.site, self.evidence)
        self.site.mkdir()
        with self.assertRaisesRegex(ValueError, 'Destination site already exists'):
            candidate.assemble(self.prepared, self.inputs, self.site, self.evidence)

    def test_snapshot_cannot_write_production_status(self):
        with self.assertRaisesRegex(ValueError, 'read-only verification'):
            finalize(self.site, Path('unused'), Path('unused'), Path('unused'), status_snapshot=Path('unused'))

if __name__ == '__main__':
    unittest.main()

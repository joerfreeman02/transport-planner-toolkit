import unittest

from diagnose_tfl_ibus_stop_mappings import classify_patterns, unresolved_mapping_records


class TfLStopMappingDiagnosticTests(unittest.TestCase):
    def test_classifies_absent_stop_record_and_record_without_naptan(self):
        references = [
            {"patternIdx": "P-1", "stopPointIdx": "missing"},
            {"patternIdx": "P-2", "stopPointIdx": "no-code"},
            {"patternIdx": "P-3", "stopPointIdx": "mapped"},
        ]
        stop_records = {
            "no-code": [{"naptanCode": None}],
            "mapped": [{"naptanCode": "490000001A"}],
        }

        gaps = unresolved_mapping_records(references, stop_records)

        self.assertEqual([item["mappingStatus"] for item in gaps], [
            "no-Stop_Point-record",
            "Stop_Point-record-has-no-NaPTAN_Code",
        ])
        self.assertEqual([item["stopPointIdx"] for item in gaps], ["missing", "no-code"])

    def test_duplicate_naptan_records_are_a_mapping(self):
        gaps = unresolved_mapping_records(
            [{"patternIdx": "P", "stopPointIdx": "x"}],
            {"x": [{"naptanCode": "490000001A"}, {"naptanCode": "490000001A"}]},
        )
        self.assertEqual(gaps, [])

    def test_conflicting_or_mixed_duplicate_stop_records_are_not_mapped(self):
        gaps = unresolved_mapping_records(
            [
                {"patternIdx": "P1", "stopPointIdx": "conflict"},
                {"patternIdx": "P2", "stopPointIdx": "mixed"},
            ],
            {
                "conflict": [{"naptanCode": "490000001A"}, {"naptanCode": "490000002B"}],
                "mixed": [{"naptanCode": "490000003C"}, {"naptanCode": None}],
            },
        )
        self.assertEqual([item["mappingStatus"] for item in gaps], [
            "ambiguous-multiple-NaPTAN-codes",
            "duplicate-Stop_Point-records-inconsistent",
        ])

    def test_pattern_classification_preserves_all_references_and_marks_only_complete_pattern_safe(self):
        patterns = [
            {"patternIdx": "passenger-complete", "inService": True, "patternType": "1"},
            {"patternIdx": "passenger-affected", "inService": True, "patternType": "1"},
            {"patternIdx": "non-passenger", "inService": False, "patternType": "2"},
        ]
        references = [
            {"patternIdx": "passenger-complete", "sequenceNo": "10", "stopPointIdx": "mapped"},
            {"patternIdx": "passenger-complete", "sequenceNo": "20", "stopPointIdx": "mapped"},
            {"patternIdx": "passenger-affected", "sequenceNo": "10", "stopPointIdx": "mapped"},
            {"patternIdx": "passenger-affected", "sequenceNo": "20", "stopPointIdx": "no-code"},
            {"patternIdx": "non-passenger", "sequenceNo": "10", "stopPointIdx": "missing"},
        ]
        result = classify_patterns(patterns, references, {
            "mapped": [{"naptanCode": "490000001A"}],
            "no-code": [{"naptanCode": None, "smsCode": "12345"}],
        })
        self.assertEqual([item["patternIdx"] for item in result[1]["orderedStopReferences"]], ["passenger-affected", "passenger-affected"])
        affected = result[1]
        self.assertEqual(affected["mappingState"], "INCOMPLETE")
        self.assertFalse(affected["safeForOperatorIndex"])
        self.assertFalse(affected["plannerEligible"])
        self.assertEqual(affected["orderedReferenceCount"], 2, "the unresolved sequence entry must not be removed or shorten the pattern")
        self.assertEqual(affected["orderedStopReferences"][1]["sequenceNo"], "20")
        self.assertEqual(affected["orderedStopReferences"][1]["mappedNaPTANCodes"], [])
        self.assertTrue(result[0]["safeForOperatorIndex"])
        self.assertEqual(result[2]["orderedStopReferences"][0]["mappingStatus"], "no-Stop_Point-record")

    def test_pattern_identity_includes_contract_line_and_duplicate_identity_is_ambiguous(self):
        patterns = [
            {"patternIdx": "P", "contractLineNo": "A", "inService": True},
            {"patternIdx": "P", "contractLineNo": "B", "inService": True},
            {"patternIdx": "D", "contractLineNo": "C", "inService": True},
            {"patternIdx": "D", "contractLineNo": "C", "inService": True},
        ]
        references = [
            {"patternIdx": "P", "contractLineNo": "A", "sequenceNo": "1", "stopPointIdx": "a"},
            {"patternIdx": "P", "contractLineNo": "B", "sequenceNo": "1", "stopPointIdx": "b"},
            {"patternIdx": "D", "contractLineNo": "C", "sequenceNo": "1", "stopPointIdx": "a"},
        ]
        classified = classify_patterns(patterns, references, {"a": [{"naptanCode": "490000001A"}], "b": [{"naptanCode": "490000002B"}]})
        self.assertEqual(classified[0]["orderedStopReferences"][0]["stopPointIdx"], "a")
        self.assertEqual(classified[1]["orderedStopReferences"][0]["stopPointIdx"], "b")
        self.assertTrue(classified[2]["duplicatePatternIdentity"])
        self.assertFalse(classified[2]["safeForOperatorIndex"])


if __name__ == "__main__":
    unittest.main()

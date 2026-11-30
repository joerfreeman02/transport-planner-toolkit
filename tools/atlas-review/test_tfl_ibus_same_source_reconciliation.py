import unittest

from diagnose_tfl_ibus_stop_mappings import unresolved_mapping_records as revised_unresolved
from reconcile_tfl_ibus_diagnostic_runs import legacy_gaps


class TfLSameSourceReconciliationTests(unittest.TestCase):
    def test_legacy_productive_only_rule_and_revised_duplicate_row_rule_are_distinct(self):
        productive = {"patternIdx": "5329", "contractLineNo": "166", "sequenceNo": "52", "stopPointIdx": "25963", "patternType": "1"}
        nonproductive = {"patternIdx": "N-1", "contractLineNo": "166", "sequenceNo": "1", "stopPointIdx": "20019", "patternType": "3"}
        stop_rows = {"25963": [{"naptanCode": "490000001A"}, {"naptanCode": None}],
                     "20019": [{"naptanCode": None}]}

        # The pre-C1 rule considered a stop mapped if any duplicate source row had a NaPTAN.
        self.assertEqual(legacy_gaps([productive], stop_rows), [])
        # The current rule preserves the incomplete duplicate row and classifies every pattern type.
        self.assertEqual(revised_unresolved([productive, nonproductive], stop_rows)[0]["mappingStatus"],
                         "duplicate-Stop_Point-records-inconsistent")
        self.assertEqual(len(revised_unresolved([productive, nonproductive], stop_rows)), 2)


if __name__ == "__main__":
    unittest.main()

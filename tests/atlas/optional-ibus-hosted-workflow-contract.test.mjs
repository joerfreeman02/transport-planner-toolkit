import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const workflow = await readFile(new URL('../../.github/workflows/atlas-au3-optional-ibus-qualification.yml', import.meta.url), 'utf8');
assert.match(workflow, /authorize_optional_ibus_qualification:[\s\S]*?default:\s*false/);
assert.match(workflow, /refs\/heads\/codex\/atlas-auto-updater-au3-c3-20261130/);
assert.match(workflow, /EXPECTED_B_RUN:\s*'47318198836'/);
assert.match(workflow, /EXPECTED_B_ARTIFACT_ID:\s*'15839250365'/);
assert.match(workflow, /d0af8dd6169c559c09ebe27b36f153fe33b40aff15748c53ba6e22470bfbdf25/);
assert.match(workflow, /EXPECTED_B_COMMIT:\s*'03ed509328466c222c9b48330ad5fe948b45ac32'/);
assert.match(workflow, /au3_c1_checkpoints\.py verify/);
assert.match(workflow, /Confirm disk headroom for isolated candidate and immutable Run 75 restore/);
assert.match(workflow, /optional-ibus-candidate\.mjs prepare/);
assert.match(workflow, /optional-ibus-candidate\.mjs verify/);
assert.match(workflow, /atlas-au3-optional-ibus-diagnostics/);
assert.match(workflow, /if:\s*always\(\)[\s\S]*?upload-artifact@v4/);
assert.match(workflow, /s2c3-real-candidate-runtime-audit\.mjs/);
assert.match(workflow, /optional-ibus-review-candidate-browser\.mjs/);
assert.match(workflow, /review-candidate-checkpoint\.mjs create/);
assert.match(workflow, /review-candidate-checkpoint\.mjs verify/);
assert.doesNotMatch(workflow, /build-tfl-ibus-operator-index|authorize_bounded_ibus_acquisition|refresh_bus_data\.py|update-atlas-bus-data\.mjs/);
assert.match(workflow, /rm -rf candidate-site\/atlas\/data\/tfl-ibus/);
assert.match(workflow, /ATLAS_TEST_BUS_DATA_ROOT:.*candidate-site\/atlas\/data\/bus/);
assert.match(workflow, /tfl-ibus-partial-pattern-candidate\.test\.mjs/);
assert.match(workflow, /ATLAS_TEST_TFL_IBUS_ROOT:.*restored-national-b\/content\/atlas\/data\/tfl-ibus/);
assert.match(workflow, /Run 75 suite and candidate Browser Word map A3 controls/);

console.log('PASS optional-iBus hosted qualification contract: exact retained B identity, manual non-production guard, no iBus/national acquisition, candidate admission/recovery and failure-safe evidence retention.');

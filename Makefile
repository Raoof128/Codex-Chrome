PYTHON ?= .venv/bin/python
PACK = codex-chrome-agent-pack-v3

.PHONY: check e2e ui-audit smoke fixture-probes mcp-smoke host-smoke browser-smoke browser-model-smoke main-chrome-smoke shared-tab-smoke automatic-tab-smoke options-smoke control-latency settings-latency shared-tab-model-smoke extractor-model-smoke workflow-model-smoke package skill-zip panel

check:
	$(PYTHON) -B $(PACK)/validate_pack.py --check-integrity
	$(PYTHON) -B $(PACK)/validate_contracts.py
	$(PYTHON) -B packages/protocol/generate_types.py --check
	$(PYTHON) -B -m unittest discover -s tests/contracts
	$(PYTHON) -B -Werror -m unittest discover -s tests/fixtures
	$(PYTHON) -B -m packages.protocol capability evidence/compatibility/capabilities.json
	$(PYTHON) -B -m packages.protocol capability evidence/runtime/fixture-runtime-v1.json
	$(PYTHON) -B -Werror -m unittest discover -s tests/runtime
	# The headed suites share the macOS foreground application.
	node --test --test-concurrency=1 tests/connection/*.test.mjs tests/runtime/test_mcp_sdk.mjs
	node tests/chat_reader_audit.mjs --strict
	for script in extension/shared-tab/*.mjs extension/shared-tab/*.js; do node --check "$$script" || exit 1; done
	node --check spikes/connection/selected_tab.mjs
	node --check spikes/connection/index_reuse.mjs
	node --check spikes/connection/smoke.mjs
	node --check spikes/connection/document_identity.mjs
	node --check spikes/connection/host_fixture_handshake.mjs
	node --check spikes/connection/model_trial_gateway.mjs
	node --check spikes/connection/main_chrome_focus.js
	node --check spikes/connection/main_chrome_decision.js

e2e:
	$(PYTHON) -B -m tests.e2e

ui-audit:
	node tests/companion_ui_audit.mjs

smoke:
	node spikes/connection/smoke.mjs

fixture-probes:
	node spikes/connection/document_identity.mjs
	node spikes/connection/retirement.mjs
	$(PYTHON) -B spikes/connection/host_fixture.py
	$(PYTHON) -B spikes/connection/host_fixture.py --measure-handshake

mcp-smoke:
	node tests/runtime_smoke.mjs
	node tests/runtime_smoke.mjs --family dashboard_lookup
	node tests/runtime_smoke.mjs --family semantic_ui_regression

host-smoke:
	$(PYTHON) -B tests/hosts_smoke.py

browser-smoke:
	node tests/automatic_browser_public.mjs

browser-model-smoke:
	$(PYTHON) -B tests/automatic_browser_codex.py

main-chrome-smoke:
	$(PYTHON) -B tests/automatic_browser_codex.py --main

shared-tab-smoke:
	node tests/shared_tab_smoke.mjs

automatic-tab-smoke:
	node tests/shared_tab_smoke.mjs --automatic

options-smoke:
	node tests/shared_tab_smoke.mjs --options

control-latency:
	node tests/shared_tab_smoke.mjs --options --latency

settings-latency:
	node tests/shared_tab_smoke.mjs --options --settings-latency

shared-tab-model-smoke:
	$(PYTHON) -B tests/automatic_browser_codex.py --share

extractor-model-smoke:
	node tests/shared_tab_smoke.mjs --automatic --extractor-model

workflow-model-smoke:
	node tests/shared_tab_smoke.mjs --automatic --workflow-model

skill-zip:
	$(PYTHON) -B scripts/package_skill.py

package:
	$(PYTHON) -B scripts/package.py

panel:
	./script/build_and_run.sh --build-only

# Test selection

Run from `code/` with Node >=24 and Python 3. `npm test` is the **quick subset**, not full acceptance. The Python voice unit suite additionally requires NumPy in the selected interpreter; use an isolated virtual environment rather than a global install. Those tests do not require a microphone, provider credentials or model inference.

| Command | Scope |
| --- | --- |
| `npm run test:list` | Every TS/Python suite and final-package exercise, with its group; no execution |
| `npm run test:quick` | Small configuration/identity/menu/guide subset plus runner safety contracts; no clock CLI or web-boundary campaign |
| `npm run test:integration` | Runtime/store/client integration suites (default for newly discovered suites) |
| `npm run test:slow` | Selected real scheduler/process/service/terminal boundaries |
| `npm run test:package` | Source packaging/installer/identity checks, including Python |
| `npm run test:full` | All ordinary suites, once; quick + integration + slow + package |
| `npm run test:selected -- --select core-web --select tool-usage-guides` | Exact suite names or code-relative paths; repeat `--select` as needed |

`npm run test:list` uses `--inventory` for the separate all-entry view. `npm run test:selected -- --list --group full` lists exactly the ordinary suites that full executes; `--list` without a group lists the default quick membership. `--list --group tools` lists final-package exercises. They require explicit package/fixture inputs, so full ordinary-suite execution does not invent those inputs or run historical remote acceptance. Invoke a maintained exercise separately, for example:

```sh
npm run test:selected -- --select exercise_config -- --product /path/to/extracted/augment --node /path/to/node --work /path/to/new-fixture
```

Package exercises remain selectable tools, not mandatory copies of the source suites. `test-probes.json` explicitly accounts for standalone probes and owned helper/library files outside naming conventions. `--inventory` includes their kind and owner links; `--group helpers --list` shows non-runnable dependencies. Full includes every `kind=suite` entry, including the portable private-form and reset CLI Python suites; tools require explicit inputs, and helpers cannot be run again through the selector. This is a maintained inventory, not a dependency-analysis framework.

Package exercises remain selectable tools, not mandatory copies of the source suites. `AUGMENT_TEST_RELEASE=/absolute/path/to/accepted/release.tar.gz` enables real-archive extraction acceptance in `test_distribution.py`; absent input is an explicit skip, never an old archive fallback. A supplied missing/invalid archive fails.

The selector runs entries **serially**, including fixed CLI-WebUI port cases. Do not run a second fixed-port service campaign concurrently. Fixtures using supported direct server APIs should bind loopback port zero. Inventory rows show the per-entry outer bound: quick 60s, integration 180s, slow/package 600s, explicit package tools 1800s. The latter bounds accommodate multiple inner 60-second subprocess cases and package-download/PTY stages; they are safety limits, not expected run times. `--timeout SECONDS` supplies a deliberate bounded override.

The runner propagates failure and interrupt status, and cleans only its owned process group, including descendants surviving the group leader. Summary counts are **suite entrypoints**, not summed TS/Python case counts. Missing Node >=24 is a capability skip; a wholly unexecuted selection reports NOT VERIFIED and exits 3. A mixed selection can finish successfully with an explicit PARTIAL notice; skipped boundaries are not verified. Suite-specific capability skips remain visible in suite output (for example an absent real archive). Real distro sandbox execution is separately capability checked; isolated provisioning seams do not pretend to test the host sandbox.

Core's 83 original cases now live in `core-{provider,web,patch,identity,tools,terminal,config,context,agent,process,session}.test.ts`. Shared fixture setup is not a test entry point. Suites never import another test suite. The old `build-2-installed.test.ts` aggregate is replaced by selecting `version` and `build-2` with the same `AUGMENT_TEST_PRODUCT`; the Python backup engine runs directly in slow, not again through the TS recovery wrapper.

Choose affected boundaries, not names from the last delivery. Examples: web tool changes select `core-web` plus relevant `tool-usage-*`; scheduler changes select `skill-review-continuity` and the slow `skill-review-scheduler-smoke`; packaging changes select the applicable TS and Python package entries. Unknown/cross-cutting changes can broaden to full.

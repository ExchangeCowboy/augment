# Test selection

Run from `code/` with Node >=24 and Python 3. `npm test` is the **quick subset**, not full acceptance.

| Command | Scope |
| --- | --- |
| `npm run test:list` | Every TS/Python suite and final-package exercise, with its group; no execution |
| `npm run test:quick` | Core domain contracts and lightweight configuration/guide checks |
| `npm run test:integration` | Runtime/store/client integration suites (default for newly discovered suites) |
| `npm run test:slow` | Selected real scheduler/process/service/terminal boundaries |
| `npm run test:package` | Source packaging/installer/identity checks, including Python |
| `npm run test:full` | All ordinary suites, once; quick + integration + slow + package |
| `npm run test:selected -- --select core-web --select tool-usage-guides` | Exact suite names or code-relative paths; repeat `--select` as needed |

`npm run test:selected -- --list --group tools` lists final-package exercises. They require explicit package/fixture inputs, so full ordinary-suite execution does not invent those inputs or run historical remote acceptance. Invoke a maintained exercise separately, for example:

```sh
npm run test:selected -- --select exercise_config -- --product /path/to/extracted/augment --node /path/to/node --work /path/to/new-fixture
```

Package exercises remain selectable tools, not mandatory copies of the source suites. `AUGMENT_TEST_RELEASE=/absolute/path/to/accepted/release.tar.gz` enables real-archive extraction acceptance in `test_distribution.py`; absent input is an explicit skip, never an old archive fallback. A supplied missing/invalid archive fails.

The selector runs entries **serially**, including fixed CLI-WebUI port cases. Do not run a second fixed-port service campaign concurrently. Fixtures using supported direct server APIs should bind loopback port zero. Each entry has an outer 120-second bound (`--timeout` changes it), with nonzero propagation and owned-process-group cleanup on timeout. Missing Node >=24 is reported as a capability skip; suite-specific capability skips remain visible in suite output. A capability skip is not a pass of that boundary.

Core's 83 original cases now live in `core-{provider,web,patch,identity,tools,terminal,config,context,agent,process,session}.test.ts`. Shared fixture setup is not a test entry point. Suites never import another test suite. The old `build-2-installed.test.ts` aggregate is replaced by selecting `version` and `build-2` with the same `AUGMENT_TEST_PRODUCT`; the Python backup engine runs directly in slow, not again through the TS recovery wrapper.

Choose affected boundaries, not names from the last delivery. Examples: web tool changes select `core-web` plus relevant `tool-usage-*`; scheduler changes select `skill-review-continuity` and the slow `skill-review-scheduler-smoke`; packaging changes select the applicable TS and Python package entries. Unknown/cross-cutting changes can broaden to full. Final acceptance of this cleanup still requires one complete ordinary-suite run after the remaining audited fixture/exercise work is complete.

# Tool usage skills

Usage skills are optional, discoverable procedure references. `load-skill` explicitly delivers their current content; dispatch does not require prior guide reading. Reading a guide grants no authority. Enabled-capability, argument, access, private-entry, exact-reference/revision and owner-confirmation checks remain independent.

Tool manifests may declare `usageSkill` for discovery. The explicit reader tracks delivered names/hashes for context and procedural learning; catalog scans do not pretend a guide was read. Disabled readers/writers remain disabled, and ordinary conversation does not require enabling a mod. Restricted A2A task readers remain task-only, never owner-library readers.

## Current stock discovery mapping

| Tool | Optional usage skill |
|---|---|
| load-skill | Bootstrap description |
| a2a | a2a-use |
| task_read, task_write (restricted A2A) | a2a-task-use |
| clock | clock-use |
| cortex | cortex-use |
| dream | dream-use |
| edit-file | apply-patch-use |
| vault | vault-use |
| remember | remember-use |
| run-command | command-runner-use; supplemental backup-use and reading-output |
| teach-agent | augment-teach |
| update-soul | augment-core-profiler |
| update-user | update-user-use |
| web_read, web_search | web-research |

There is no dedicated backup tool. On an owner backup request, Run Command starts the native `augment backup` CLI as a tracked process after the turn's safe boundary; `backup-use` documents receipt IDs, progress/status/cancel, scope and uncertainty. It is not a procedural gate. The former regular/full password-vault and split vault-* interfaces are retired; the canonical Vault API has five actions.

## Custom author guidance

A tool may link `"usageSkill":"hello-guide"` and ship a valid matching skill package. For mod-local guides set `Skills = true` and supply `skills/hello-guide/SKILL.md`; do not copy package guides into the owner library or shadow bundled names. Explain purpose, arguments, results, recovery, authority and limits. Keep explicit skill reading and learning available without fabricating load records or prerequisite cycles. Synthetic offline adapter tests establish plumbing, not live-model judgment.

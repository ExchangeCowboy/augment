# Tool usage skills

Every model-facing tool requires its associated usage skill to be delivered by `load-skill` in the current owner turn. Only `load-skill` itself is exempt; its tool description explains bootstrap arguments. No global load-all step is required. Related tools can share one guide.

Tool manifests declare `"usageSkill":"exact-guide-name"`. The registry reads this inert metadata, and dispatch gates before importing executable tool code. Tool descriptions derive exact `load-skill({"name":"exact-guide-name"})` instructions from that same mapping. Missing/invalid mapping, missing/broken/disabled guide, disabled reader or stale/unloaded guide blocks the affected call with an actionable error. Chat remains available. Never auto-enable capabilities.

`Tools.loaded` records name/current hash only when the explicit reader delivers full content. Catalog scans and prerequisite freshness reads do not unlock anything. `beginTurn` clears it; new/restored Tools instances start empty, and edited guides require a reload. Delivery is not proof of comprehension. Existing access, permission, owner-intent, revision/reference, secret containment and storage checks remain independent prerequisites. A configured extra command skill remains required for run-command and its existing SSH consumers. Tool metadata declares `commandSkill: true` for an always-command consumer or `commandSkill: ["ssh-exec", "ssh-trust", "ssh-reset"]` for command actions; dispatch checks the configured additional guide before entry imports/stores and descriptions advertise that same rule. Direct internal SSH consumers retain their shared freshness guard; reading-output is supplemental guidance, not the command runner's prerequisite replacement.

TUI and WebUI ordinary agent execution both reach `Tools.execute` → `ToolRegistry.execute` → the shared usage checker. The restricted A2A runner does not construct ordinary Tools, owner identity or memory. Its task_read/task_write metadata requires a2a-task-use through the same checker; its restricted load-skill reads only that bundled guide, never the owner's skill library. Reader configuration still applies. Each task invocation/continuation starts with empty load state even when history is restored. Internal capture/hooks and Dream processing outside an explicit model tool dispatch are not usage-gated. Clock launch/new-session sampling invokes its internal implementation under the existing access lock without pretending to load a guide; explicit model clock calls remain gated.

## Stock mapping

| Tool | Usage skill |
|---|---|
| load-skill | Bootstrap exemption |
| backup | backup-use |
| a2a | a2a-use |
| task_read, task_write (restricted A2A) | a2a-task-use |
| clock | clock-use |
| cortex-create | cortex-create-use |
| cortex-search | cortex-search-use |
| cortex-read | cortex-read-use |
| cortex-update | cortex-update-use |
| dream | dream-use |
| edit-file | apply-patch-use |
| password-vault | password-vault-use |
| vault-add, vault-delete, vault-find, vault-ssh-exec, vault-ssh-reset | vault-lite-use |
| remember | remember-use |
| run-command | command-runner-use |
| teach-agent | augment-teach |
| update-soul | augment-core-profiler |
| update-user | update-user-use |
| web_read, web_search | web-research |

## Custom author migration

Add usageSkill to every enabled custom tool.json, for example `"usageSkill":"hello-guide"`. Supply a directly loadable skill with matching folder/frontmatter name, nonempty description/body and valid skill length limits. For package-local guides set `Skills = true` in mod.toml and ship `skills/hello-guide/SKILL.md`. The owner can instead provide a uniquely named owner guide; do not shadow a bundled name. Several tools may share a guide.

Explain purpose, concrete argument examples, results, error recovery, authority and limits. Do not require the tool itself to read its own guide or create prerequisite cycles. Keep load-skill independent. Restart normally after metadata/mod enablement changes. A missing guide or mapping blocks execution, not ordinary conversation. Disabled load-skill needs an explicit owner configuration decision; reading a file via another tool cannot satisfy the prerequisite.

Do not mark a guide as loaded merely because a catalog/freshness read encountered it. Synthetic offline adapter tests exercise delivery/dispatch plumbing, not live-model competence or production acceptance.

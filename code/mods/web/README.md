# Web

Web packages the existing `web_search`, `web_read` and optional `web-research` usage guide. New installations default enabled. Use `augment mods` or Admin → Mods → Web; a saved change takes effect after restarting Augment. Disabling Web removes both tools and its guide from the running registry after restart.

Existing `config/web_search.toml`, `config/web_read.toml`, main `[tools]` switches and `[search]` / `[web_read]` settings retain their meanings. Explicit tool or mod disables are never overridden. Transport, parsing, timeouts, byte/text/link limits and URL validation are unchanged. Dependencies use the engine's existing locked npm installation under `app/`; no separate dependency install is required.

Upgrades remove only the retired shipped Web tool files and the old stock `skills/web-research/SKILL.md`. An edited legacy guide is retained byte-for-byte as adjacent `SKILL.pre-web-mod.md`, not advertised as a second skill. Other owner files stay in place. Conflicting preserved guide contents stop the staged upgrade rather than overwriting either version. Without the replacement package the legacy layout remains intact.

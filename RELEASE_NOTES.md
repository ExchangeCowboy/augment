# Augment v1 — direct tools and combined Cortex

Linux preview promoting the owner-accepted tool-usability experiment into the normal installation.

- Tools no longer require reading or reloading a usage guide before each turn. Explicit skill reading, optional guidance and reusable skill learning remain available.
- Cortex uses one tool with search, read, create, update and delete actions. Declared fields irrelevant to the selected action are ignored; unknown fields and unknown actions are rejected.
- Cortex delete requires the current document revision, retains the removed text in revision history and returns its previous path. Path, access, revision and disabled-action guards remain enforced.
- Existing permissions, private credential boundaries and owner settings remain in effect. Normal installation roots, launchers, identity and WebUI defaults are unchanged; experimental installations remain separate.

Tim accepted the demonstrated clock, Cortex, skill-reading, vault-find, remember and web-search/read workflows on the experimental build and reported that it felt faster. No controlled performance measurements or broader live-model acceptance are claimed. Backup and dream were not tested for this promotion.

Apache License 2.0; see NOTICE for attribution.

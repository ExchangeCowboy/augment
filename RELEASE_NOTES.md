# Augment v1 · Build 44 — tool usage skills

Linux preview.

- Requires each model-facing tool's mapped usage guide to be loaded in the current owner turn. Tool descriptions provide the exact load-skill call; catalog discovery and historical receipts do not unlock tools. Guide edits require a reload. load-skill is the sole bootstrap exemption.
- Adds shared pre-dispatch enforcement and explicit tool metadata, including custom-tool authoring requirements. Related tools can share a guide. Missing mappings, unavailable guides and disabled readers block the affected operation without enabling capabilities or preventing ordinary chat.
- Bundles concise usage guides for backup, A2A, restricted peer task files, clock, Cortex, Dream and user-profile updates. Clarifies Remember's message/conversation references, provenance and current-owner correction/deletion requirements.
- Preserves additional configured command-skill requirements, permissions, owner authority, revision checks, private credential containment and storage boundaries. Restricted peer capability discovery is read-only and respects canonical/legacy reader choices; it never exposes the owner's skill library.
- Keeps internal clock lifecycle sampling and background processing separate from explicit model tool calls. Native WebUI and restored/compacted sessions use the same current-turn tool gate.

Verification scope: focused Linux offline/native Agent, WebUI, restricted A2A and synthetic SSH plumbing. Instruction delivery is not proof of live-model comprehension. Existing installer/release authenticity limitations and other-platform/service qualification boundaries are unchanged.

Apache License 2.0; see NOTICE for attribution.

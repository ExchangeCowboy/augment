# Mods

Mods are self-contained packages in `code/Mods/`, with their own manifest and declared tool, skill and optional widget folders. Do not copy mod skills into the global skills folder. The complete contract is [AUTHORING.md](../code/Mods/AUTHORING.md).

The clock is the first converted mod. Registry discovery and enable/disable changes apply on restart, not hot reload. Disabled mods must not run hooks or expose tools. Mods are trusted host-account code, not sandboxed extensions. Native widgets support bounded plain text.

Use focused local checks during development. The owner tests disposable installations; packaged lifecycle and preservation checks belong to the numbered release checklist. Existing mod-author documentation governs manifest details; old implementation/review journals are historical, not required steps.

# Mods

Mods are self-contained packages in `code/mods/`, with their own manifest and declared tool, skill and optional widget folders. Do not copy mod skills into the global skills folder. The complete contract is [AUTHORING.md](../code/mods/AUTHORING.md).

Shipped capabilities, including A2A, commands, patch editing, teaching, identity updates and onboarding, are self-contained mods. Newly discovered packages default off; explicit saved choices and exact legacy tool choices are preserved. `augment mods` provides the same restart-only owner choices as Admin → Mods, using an interactive Up/Down/Space checklist. Enter saves; Escape/Ctrl-C cancels without changing settings. Registry discovery and enable/disable changes apply on restart, not hot reload. Disabled mods must not run hooks or expose tools. Mods are trusted host-account code, not sandboxed extensions. Native widgets support bounded plain text.

Use focused local checks during development. The owner tests disposable installations; packaged lifecycle and preservation checks belong to the numbered release checklist. Existing mod-author documentation governs manifest details; old implementation/review journals are historical, not required steps.

Onboarding is one package: `onboarding-tool` completes setup; `onboarding-skill` guides it. Both are available only while durable setup is pending, even across already-open chats. Completing identity saves does not mark setup complete: call the completion tool, inspect success, then tell the owner. No new questionnaire is introduced. All mods can be off for plain chat. See the author contract for the exact migration mappings, availability condition and generic extension hooks.

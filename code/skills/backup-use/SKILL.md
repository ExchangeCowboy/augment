---
name: backup-use
description: Back up this Augment installation on explicit owner request without exposing its contents.
---
## Purpose and invocation
Only when the owner asks to back yourself up, call `backup({})`. Omitting location selects this installation's backup/ collection. Do not invent a workspace backup folder or final name. `{"location":"/owner-approved/parent"}` selects an explicitly authorized external parent; the exact absolute installation backup/ collection is also allowed.

## Results and boundaries
The tool returns only a verified backup path, never contents. The backup contains code, dependencies, mods, configuration, identity, memory, workspace, custom skills and encrypted vault/key; treat it as sensitive. Files outside Augment are not copied; external symlinks stay links. This is not OS/service/provider-login migration.

## Recovery and limits
Existing access grants apply: default works at Levels 2, 3, 5 and Level 4 with installation scope. If denied, ask the owner to run augment backup or adjust scope; never elevate yourself. Other terminal chats must close normally, never be suspended. Busy/recent requests must wait 60 seconds, not retry in a loop. Inspect exact errors/path before retrying uncertain writes. Restore requires the owner's interactive `augment restore <backup-folder>`, stops services and requires a fresh chat; reinstall first if the installation is lost.

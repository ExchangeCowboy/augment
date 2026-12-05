---
name: apply-patch-use
description: "Required usage guide for edit-file: exact patch syntax, examples and recovery for mismatch or write failures."
---

# Apply patch

Before edit-file, call load-skill({"name":"apply-patch-use"}) in the current owner turn; reload after guide edits. Discovery/catalog access is not a load.

Use edit-file for focused text changes. Paths are relative to the current working
directory; absolute paths are accepted where the selected access level permits. The patch is a string beginning
with "*** Begin Patch" and ending with "*** End Patch", each on its own line.
Add files with "*** Add File: path" and + prefixed content lines. Delete files with
"*** Delete File: path" and no body. Update files with "*** Update File: path",
a bare "@@" before each hunk, then space-prefixed unchanged lines, - removed
lines, and + added lines. Include enough exact original context for a unique match.
An optional "*** End of File" after a hunk anchors it at the file's end.

Example patch value:
```text
*** Begin Patch
*** Update File: app/example.ts
@@
-const count = 1;
+const count = 2;
*** End Patch
```

The tool validates all files before writing and returns only changed paths and
operations. For a mismatch, reread the affected section and correct the patch.
For a write failure, inspect data.files for any completed edits before retrying.
At levels 1–4 use the dedicated soul/user/memory tools for their targets. Level 5
has no filesystem target restriction, including identity and memory paths. Exact
patch syntax and context validation still apply. Custom skills are ordinary files
(consult skill-management when available).

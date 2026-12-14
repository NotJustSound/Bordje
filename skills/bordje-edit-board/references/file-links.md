# Requested file links

Add, replace or remove links only when the user requests file linking. Preserve
existing links in other edits. Use workspace-relative paths to existing files:

- New object: `addObject.file: "src/example.ts"`.
- Existing object: `updateObject.changes.file: "src/example.ts"`.
- Remove a link: `updateObject.changes.file: null`.

Use the same revision-checked batch as the related board changes. A link identifies
a file; it neither imports contents nor grants permission to read, generate or
modify source files. Do not scan the workspace to populate links automatically.
If the requested target is ambiguous, resolve it with the user rather than guessing.
The host validates containment and rejects escaping paths and symlinks that leave the workspace. Link edits
use native board Undo/Redo; they never create, modify or delete linked files.

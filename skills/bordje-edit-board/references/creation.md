# Create a requested board

Use `create_empty_board` only when the user requests a new board. Supply its
workspace-relative directory (`.` for root) and name. Missing directories are
created; existing files are never overwritten. When multiple windows share the
workspace, choose `windowId` from `list_boards`; do not retry creation in another
window after an error.

The result supplies a path, board handle and revisions. Read the new board before
editing. It starts with an empty Legend. If the request includes adding content,
continue with the normal board-editing guidance in the parent skill; use
bordje-create-types for requested catalog changes. Reread after catalog replacement,
since it is separate from content edits and changes the revisions.

Plan new compositions around object centres, using the final inherited or explicit
dimensions. Positions are top-left coordinates: for a desired centre `(cx, cy)`,
use `(cx - width / 2, cy - height / 2)`. Align a row on one centre Y and a column
on one centre X. Centre the middle child of a symmetric fan on its parent so that
connection can stay straight. Keep captions outside connector corridors, or include
them in their objects. Prefer relative placement for individual additions.

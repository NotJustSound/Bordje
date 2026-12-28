# Placement and recovery

For exact geometry, additions accept `position: {x,y}` and optional `width`/`height`.
For existing objects put these fields in `updateObject.changes`. Explicit dimensions
fix those axes. Coordinates are absolute canvas units, including within frames.

For relative geometry, additions and `updateObject` accept
`placement: {anchor,mode,side,gap}`; on updates this sits beside `changes`.
Do not combine position with placement. Modes are `spaced`, `hug`, `row`, `column`
and `inside`; sides are `auto`, `left`, `right`, `top`, `bottom`.

- Omit gap to match nearby spacing. Numeric gaps are in board units; hug requires
  zero gap. Rows/columns preserve alignment but may skip occupied slots.
- Hug inserts an ordinary object beside an ordinary anchor in a touching sequence,
  reflowing siblings and growing enclosing frames as needed. Preserve ownership;
  use `setMembership` explicitly when moving between frames.
- Inside targets a canvas Group (including typed groups). It appends to a coherent touching row
  or column of direct members; otherwise it finds space within the frame padding.
- Spaced placement centres objects across the flow direction. Rows and columns
  preserve a clear local edge/centre pattern; without one, they centre-align. Exact
  positions remain exact, and hugging retains its touching edge alignment.
- Omitted placement follows unambiguous nearby hugging, rows/columns and directed
  relationships. It does not infer a type or colour. For ambiguous patterns,
  specify the relevant anchor and mode rather than accepting arbitrary free space.

Use `addGroup.members` to establish a new frame's contents, or `setMembership` for
an existing frame. New frames fit members by default; anchor additions to members
rather than a new nonempty frame whose bounds are not yet fitted. Group moves carry
descendants; frame resizing leaves members unchanged. Group is the only supported
canvas frame; legacy containers and collapsed-frame data are rejected without conversion.

Existing bounds remain fixed except requested geometry edits, hugging reflow and
enclosing-frame growth. Usually omit `preserve` and `movable`. Use them only when
the request explicitly restricts movement: `preserve` locks listed bounds;
`movable` limits which existing bounds may change. Frames expand to descendants
in both lists, so restrictions can prevent necessary insertion or frame growth.

Use `inspect_placement` for uncertain clearance or placement errors, with both read
revisions and up to 20 anchors; include proposed width/height when known. Empty
gaps may contain connector corridors. Hints neither reserve space nor guarantee
a route. Do not inspect every object by default.

Omit `sourceSide`/`targetSide` for automatic routing. Explicit top/right/bottom/left
sides constrain attachments. Moved endpoints reroute incident connections;
unrelated manual routes remain intact. Automatic routing searches for obstacle-free
paths but does not optimize the entire diagram's crossings or composition.

Overlap, routing or movement conflicts reject the entire batch. Correct the
reported conflict; do not assume partial application. Reread on stale revisions.
Placement does not run global layout or rearrange unrelated content.

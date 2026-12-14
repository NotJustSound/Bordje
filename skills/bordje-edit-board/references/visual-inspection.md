# Optional visual inspection

Use `view_board` when tangled routes need visual judgment or the user's request
requires visual feedback that semantic context cannot provide. The tool returns a
bounded, revision-checked crop of the rendered board as an image. The canvas must
be visible; inspection does not change the viewport or board.

Read the board first and pass both current revisions with explicit board-space
bounds. Choose a focused region and do not tile the full board. Visual inspection
is optional and is never a default step after edits.

# User guide

This manual covers everyday drawing, editing and sharing in Bordje. To connect
an assistant, use the [AI setup guide](ai-setup.md).

[Installation](#installation) · [Create a board](#create-and-open-a-board) · [Hotkeys](#hotkeys) · [AI](#ai-board-edits) · [Shapes](#shapes-and-drawing) ·
[Types](#reusable-types-and-the-legend) · [Groups](#groups-and-templates) ·
[Connections](#relationships) · [Images](#images) · [Export](#share-a-board-image) · [File links](#file-links-and-smaller-boards) ·
[Comments](#comments) · [Layout](#layout-and-cleanup) · [Copy and paste](#copy-and-paste) · [Settings](#settings-and-saving)

## Installation

Use VS Code 1.82.0 or newer with a local desktop workspace. Search for **Bordje**
in the Extensions view and choose **Install**. For a local package, open the Command
Palette (**Ctrl/Cmd+Shift+P**), run **Extensions: Install from VSIX…**, and select
`bordje-<version>.vsix`. To build a package from the repository, follow the
[developer guide](development.md).

## Create and open a board

Open a local project folder in VS Code. Open the Command Palette
(**Ctrl/Cmd+Shift+P**), run **Bordje: New Board**, and choose where to save it.
To return to a saved board, open its `.bordje.json` file in the Explorer.

Double-click the board name at the top left to rename the board and its file.
Type the new name, then click outside the field or press **Enter**. Press
**Escape** to cancel. Bordje keeps the file in the same folder and adds
`.bordje.json` automatically. If the name is invalid or already taken, the
original name stays in place and the canvas shows an error.

![VS Code command palette with Bordje: New Board selected.](images/create-new-board.png)

## Hotkeys

| Action                                 | Default shortcut                                               |
| -------------------------------------- | -------------------------------------------------------------- |
| Edit object text / connection label    | **F2** to start and finish, or double-click                    |
| Copy context / selection only          | **Ctrl/Cmd+C** / **Ctrl/Cmd+Shift+C**                          |
| Paste objects                          | **Ctrl/Cmd+V**                                                 |
| Duplicate / select all                 | **Ctrl/Cmd+D** / **Ctrl/Cmd+A**                                |
| Undo / redo                            | **Ctrl/Cmd+Z** / **Ctrl/Cmd+Shift+Z** or **Ctrl/Cmd+Y**        |
| Toggle group                           | **G**                                                          |
| Move selection                         | **Arrow** (5 units) / **Shift+Arrow** (20 units)               |
| Add a touching object                  | **Alt+Shift+Arrow**, or **H** then an arrow / **J I K L**      |
| Add a connected object                 | **Ctrl/Cmd+Shift+Arrow**, or **C** then an arrow / **J I K L** |
| Navigate objects (connectors first)    | **Alt+Arrow**, or **N** then an arrow / **J I K L**            |
| Select / cycle connection in direction | **R**, then an arrow / **J I K L** (repeat to cycle bundle)    |
| Add toolbar shape (slots 1–10)         | **A**, then **1**–**9** or **0**                               |
| Delete selection                       | **Delete** / **Backspace**                                     |
| Cancel editing or close a popover      | **Escape**                                                     |

Directional sequences follow connectors first, then fall back to the nearest
object. Inside a Group, moving up from the top object selects the group itself,
and moving down from a group enters its top child. Pressing **F2** inside inline
text commits and returns focus to the canvas. Press a sequence's second key
within two seconds. Text fields keep their normal keyboard behaviour.
**Shift+Enter** places a focused toolbar/Legend item at the centre.

While an object is selected with canvas focus, toolbar controls also respond to
single-key shortcuts: **S** (shape / group outline style), **P** (colour / group
fill), **O** (group outline colour), **D** (show/hide type name), **T** (type
label), **Shift+T** (save type), **L** (text alignment), **Z** (text size),
**B**/**I**/**U** (bold/italic/underline), **W**/**V** (width/height), **F**
(file link), **E** (icon), and **M** (comment). Inside Width/Height popovers,
the numeric field is focused and selected immediately, **A** toggles Auto,
**Enter** applies the value, and **Escape** closes and returns focus to the
canvas.

While a relationship is selected, **S** (line start), **X** (swap ends), **E**
(line end), **P** (colour), **W** (thickness), **L** (line style), **Y**
(routing), and **O** (label orientation) open or trigger the matching control.
Arrow keys move across swatches, shapes, alignment and relationship options.

Open **Settings → Hotkeys** and find the action in its group. Choose **Listen**
and press a shortcut. Press a second combination within two seconds for a
sequence, or wait to keep the first one. Escape cancels recording.

You can also type a binding. Use `Mod` for Ctrl/Cmd, `+` for
modifiers, spaces for two-step sequences, and commas for alternatives. Clear a
field to disable its action, or choose **Reset hotkeys to defaults**.
Conflicts are rejected before saving. Bindings use VS Code user settings unless a
workspace override already exists. Pointer modifiers and focused-control shortcuts
such as Shift+Enter stay fixed.

## AI board edits

Ask your connected assistant to create an empty board, add or reorganise objects,
connect steps, or change the Legend. It reads the current board and applies a
revision-checked batch through MCP. Each batch is **one native Undo step** with
highlights. The canvas offers icon buttons to **undo AI changes** or **accept AI
changes**, which clears the highlights.

![AI edit summary with undo and accept icon controls.](images/ai-summary.png)

Try “Add a validation branch below this step,” “Group these objects by responsibility,”
or “Create reusable types for inputs, systems and data.” Existing visual patterns
and types help the assistant match your board. AI edits use the shared tools;
agents must never replace board JSON directly.

Use `$bordje-edit-board` / `$bordje-create-types` in Codex, or
`/bordje-edit-board` / `/bordje-create-types` in Copilot, Claude Code, Cursor
or Antigravity when you want to select a skill explicitly. Restart the AI session
if installed skills are missing. To reinstall or refresh them, run
**Bordje: Set Up AI Tools** and choose your client.

AI can attach an existing workspace file **when you request linking**. Board edits
do not read or change linked source contents. Optional focused visual inspection
is available when needed. See the [AI editing guide](ai-board-editing.md).

## Shapes and drawing

Use rectangles, rounded rectangles, ellipses, diamonds, cylinders, sticky notes,
text and Group frames. **Pen** adds freehand strokes with colour and line width;
completed strokes can be moved, resized, duplicated or deleted.

![Shape picker showing basic shapes, flowchart symbols and custom SVG import.](images/shape-selection.png)

Most new shapes start at 160 × 90 with a fixed width and **Auto** height.
They grow to fit the text and shrink back to a minimum height of 90.

Selecting an object opens its floating toolbar: shape, colour, type label, text
formatting, dimensions, comments, file links, and icons. Width and height can be fixed or
fit automatically to text where supported. Drag resize handles for manual sizing.
Multi-selection uses the same floating toolbar. A rainbow outline marks properties
with different values, and a rainbow swatch marks mixed colours. Changes apply
to the eligible items in one Undo step. Switch between **Objects** and
**Relationships** above the bar. Group controls appear on the Objects tab when
the selection includes a Group. **Edit properties** shows the regular toolbar.
Right-click a selected object to apply **Edit text** or **Attach / replace file**
to the whole object selection. Edit text opens one editor and applies its text
to every selected object; attaching chooses one workspace file for all of them.

![Selected object with its floating toolbar, resize handles and connection controls.](images/object-editor.png)

The alignment button shows the current alignment. Open it to align text left,
center, or right. Enter a positive whole number for text size in pixels, or
choose 10, 16, 26, or 42 from the dropdown.

The smiley opens the icon picker. Enter or paste an icon directly, choose a recent
icon, or search for a related concept such as `database` to find 🛢️ and 🗄️.
Search works offline. On typed items, **Clear icon** hides the icon and **Use type
icon** restores inheritance.

Use the colour picker to choose a swatch. The brightness track previews each shade.
Drag the handle, enter a percentage, or use the arrows to step by 1%.

![Colour picker with palette swatches and a brightness slider.](images/colour-selection.png)

In **Settings → UI**, drag a preview icon to the highlighted position or use
Left and Right to move it. Select a button to insert a divider after it or
remove the button. Settings always stays available. Use the checkboxes to
restore hidden controls or choose **Reset toolbar** to restore the default layout.
Basic and Flowchart presets
include the common tools and 23 flowchart symbols; all shapes remain available in
shape pickers. **Import SVG…** adds a custom shape. Project copies live in
`bordje.shapes.json`; keep it with your boards so teammates see the same shapes.
Imports accept static paths and primitives up to 256 KiB; export text as outlines.
Scripts, animation, external resources and embedded images are unsupported.

## Reusable types and the Legend

The floating **Legend** defines the board's reusable types. Click **+** to create
**New Type** using the last selected object's appearance and dimensions.
Double-click a type to edit its name, description, appearance, icon, text, and
default width and height in a floating editor. Click the canvas or press
**Escape** to dismiss the editor. A duplicate name is marked in red. Click a
type once, then click the canvas to place it. Dragging a type onto
the canvas and pressing **Shift+Enter** on a focused type also work.

Assign a type from an object's type dropdown. Local appearance edits override
the type. **Save type** promotes the object's effective appearance and sizing
to the shared defaults. Enter a new type label and save to create a separate
type. **Untyped** detaches the object and keeps its appearance. Renaming or
deleting a type updates its references and supports Undo.

Use Ctrl/Cmd-click to select individual Legend rows or Shift-click to select a
range. Drag the selection to the blue insertion bar. Drop into a section to join
it, or between top-level rows to ungroup. Drag a section by its heading to move it.

Right-click an ordinary type or a Group type to **Edit** it. For one or more
selected types, **Add to group** creates an unnamed section and **Remove**
deletes the definitions in one Undo step. Placed objects keep their appearance
and contents. The type editor also offers **Add to group** for a single type.

Right-click a section heading to **Edit** its name, **Add to group** to move
its entries into a new unnamed section, or **Remove** to return its types to
the top level. Double-clicking the heading also renames it.

The **⋯** menu contains the three Legend JSON actions, group fold controls,
and **Hide Legend**. The top toolbar's **⫶☰** button shows or hides the Legend.
Copy and Paste transfer ordinary type definitions. View opens the board JSON.

Group types use the same editor with Fill, Outline, and Outline Type controls.
Change an empty Group type to an ordinary shape, or make an ordinary type a
Group. Existing instances detach and keep their current appearance and contents.
A Group type with children keeps its Group shape.

## Groups and templates

Select objects and press **G** to wrap them in a Group frame. Press **G** on a
selected frame to ungroup it, or on one member to detach it.
Use the Group tool for an empty frame. Click a member to select it directly;
click a frame's empty interior or outline to select the group. Moving, duplicating
or deleting a group includes its contents. **Unlink group** keeps the children;
nested groups remain intact. Double-click the group name to edit it. The on-board
toolbar puts **Link group** and **Unlink group** on the left. Fill, outline and
line style sit directly beside the type-name visibility toggle.

Objects dragged into a frame join the smallest fully enclosing group; dragging
outside releases them. Frames grow to fit contents. Give a group a name, comment,
fill or outline; invisible frames reveal an outline on hover or selection.

New frames have no fill and a fully opaque outline in the selected colour. In
the group or group type editor, the filled circle opens the fill swatches and
the ring opens the outline swatches. Each picker has brightness and opacity
sliders. The opacity track previews the colour over a transparency checkerboard.
Choose the slashed circle for **No fill** or **No outline**. Choose
**Auto** to contrast with the other colour. Switching Auto to the other side
keeps the previous side’s visible colour. The line-style button previews the
current outline and offers solid, dashed and dotted lines.

Save a group as a type/template to reuse its composition from the Legend. Placements
have independent contents and fresh identities; file links are omitted.
**Overwrite template** updates the starting composition for future placements.
Existing instances keep their local contents. Changing shared appearance and
replacing the starting composition are separate actions.

For example, build a reusable UML class template:

1. Arrange a class name, attribute and operation as touching objects.

   ![Class name, attribute and operation objects arranged vertically beside their Legend types.](images/uml-typegroup-setup.png)

2. Select the objects and press **G**. Enter a template name such as **UML**
   in the group's type field.

   ![Selected Group frame around the UML composition, with UML entered as the type name.](images/uml-typegroup-create.png)

3. Click the save icon to create a type from the group.

   ![Group toolbar with the Create a type from this object control highlighted.](images/create-type-from-group.png)

4. Choose **UML** from the Legend and place another copy on the canvas.

   ![UML template selected in the Legend with a placement preview on the canvas.](images/uml-typegroup-add.png)

5. Edit the new instance's text and use the edge **+** controls to add attributes
   or operations.

   ![Player class instance with custom attributes and operations, showing a touching insertion preview.](images/uml-typegroup-editing.png)

Edge **+** controls add touching siblings. Outer circular handles add connected
objects when clicked, or create a relationship when dragged to another object.
Touching sequences reflow when members are inserted, resized or removed.

## Relationships

Double-click a connection to edit its label; drag the label to reposition it.
Its floating toolbar controls endpoint markers, direction, colour, thickness,
solid/dashed/dotted lines, straight/elbow routing and label orientation.
New connections follow the source object’s outline colour by default. You can
choose the target colour or a custom colour. **Swap line ends** reverses the
relationship.

![Connection toolbar with endpoint markers, direction, colour, thickness, line style, routing and label orientation controls.](images/connection-editor.png)

Drag an elbow segment to adjust its route, or drag an endpoint handle to reconnect
it. Double-click a segment handle or use **Reset Position** to restore automatic
routing. A label's own **Reset position** restores its midpoint. Box-selecting
connections lets aligned selected segments move together.

Overlapping connections can share colour bands. Disable **Bundle connections**
in **Settings → UI** to draw each independently.

## Images

Copy a screenshot, image file or web image, click the canvas and paste with
**Ctrl+V** (**Cmd+V** on macOS). If the clipboard has image data without an
HTTPS address, Bordje imports it just like **Import image**.

If you paste a web image with an HTTPS address or paste the address directly,
Bordje saves the URL in the board, including any query parameters. Anyone with the board can
read it. Web images load automatically when they enter the viewport or are
included in an image export. Hosts can block requests, change images or restrict
cross-origin pixel exports, which fall back to an unavailable-image placeholder.

Use **Import image** for a static local PNG, JPEG or WebP. In the browser,
Bordje stores a static PNG inside the board. The encoded image must fit in
1 MiB and cloud saves have the same limit for the entire board. Use a smaller
image if needed. Local downloads include embedded images.

In VS Code, Bordje creates a copy in `bordje.assets/images/`. Images support
captions, connections, grouping, resizing and native Undo/Redo. Move the assets
with your boards when relocating the workspace.

Local import limits are 8 MiB, 8192 pixels per side and 16 million pixels per image. Animated
images, GIF and SVG photos are unsupported; use custom SVG import for shapes.
Missing/corrupt assets show a recoverable placeholder. Large boards can reach the
preview budget (32 MiB reads / 64 million decoded pixels per update). Deletion and
Undo keep asset files.

## Share a board image

Select objects or relationships, then right-click **Copy as PNG** for a transparent
image ready to paste into a chat or document. Resolution follows the selection's
size at up to 2× board units, independently of zoom.

**Export selection…** opens the export dialog: choose PNG or JPG, transparent or
solid background (JPG requires solid), selection or entire board, and 1×/2×/3×
resolution. JPG also offers compression quality. Export opens the native Save
window. Group selections include their contents; internal relationships and their
labels are included. Unrelated objects and editing controls are omitted.

Images are limited to 8192 pixels per side, 16 megapixels and 8 MiB. Resolution is
reduced automatically to fit the pixel limits; reduce the area or JPG quality if
the encoded file exceeds the byte limit. If clipboard access is unavailable, use
Export selection to save a PNG. Sharing never edits the board or linked files.

## File links and smaller boards

Use the floating toolbar's **paperclip** to attach an existing workspace file.
**Ctrl/Cmd+click** or **Open file** opens it beside the canvas. Replace or remove
the link through its controls. Several objects can refer to the same file.
Right-click a multi-selection and choose **Attach / replace file** to link the
same existing workspace file to each selected object.
**Shift+drag** from Explorer creates linked objects; if the workbench opens a tab
instead, use the paperclip.

To point to a function, open the paperclip again, enter a **Line** (starting at 1),
**Find text** such as `function calculateTotal(`, or both, and click **Save location**.
Clear both fields and save to return to a whole-file link. Replacing the file
also clears the location.

When you open the link, VS Code searches just that file for the exact,
case-sensitive text. It selects the match nearest the saved line (earlier on a
tie), or the first match if you left the line blank. If the text disappears,
Bordje warns you and opens the saved line or line 1. Lines past the end open
at the last line. The search text is stored in the board. Renaming a function
or moving it to another file may require updating the link.

Right-click **Compact to new board** to move an object or selection into a new
board. A linked object replaces it, and outside relationships reconnect through
that object. Undo restores the original selection and keeps the new board file.
Existing destinations are never overwritten.

Canvas edits never create, modify or delete source files.

## Comments

Use an object's comment bubble to add detail without crowding its text. Group
comments work the same way. The toolbar's **Board comment** opens shared context
for the whole diagram; AI reads comments as planning context. Clicking outside
saves a comment, and Escape cancels its draft.

## Layout and cleanup

Drag empty space to box-select; Shift+click adds objects. The **magnet** snaps to
the dot grid, with alignment and equal-spacing guides. Configure grid width in
**Settings → UI**. Space+drag or middle/right drag pans; scroll zooms.

The toolbar's **Clean board** duster arranges the diagram left to right or top to
bottom. With a selection it becomes **Clean selection…**. Groups and touching
clusters move together; outside objects stay fixed. Cleanup preserves meaning and
ordinary object sizes, but can replace affected manual routes. It is one Undo step;
crossings and labels may still need adjustment. Right-click foreground/background
controls change object stacking order.

## Copy and paste

**Copy context / Ctrl/Cmd+C** copies the selection plus direct relationships, or
the whole board with nothing selected. **Ctrl/Cmd+Shift+C** keeps only the selection
and internal relationships. Paste this compact text into any AI chat; it includes
names, comments, type meaning, membership, file paths and compact geometry, without
reading source contents. See the [context notation](compact-context-language.md).

**Ctrl/Cmd+V** on the canvas duplicates the copied selection with fresh identities,
layout and internal connections in one Undo step. This also works across boards
in the same VS Code window until reload while the clipboard still matches. Types
stay linked only when the destination definition matches; otherwise appearance is
preserved. File links and images require the same workspace root. Text fields keep
normal copy/paste behaviour.

## Settings and saving

The gear opens **UI** and **Hotkeys**. Valid changes save automatically.
Typing saves after a short pause or when you leave the field. Use the Undo
arrow in Settings to reverse edits while the dialog is open. Ctrl/Cmd+Z works
outside text fields. Board Undo remains separate.

Completed canvas edits, Undo and Redo save immediately by default. Disable
`bordje.saveOnEdit` to use manual saving or VS Code auto-save. Avoid simultaneous
external edits to a dirty board; resolve VS Code save conflicts before continuing.
**Open as JSON** exposes the document; **Reopen Editor With… → Bordje** returns
to the canvas.

New boards use schema version 3. Version 2 boards upgrade on their first type use;
version 1 remains available as JSON. See the [document format](board-format.md).
Bordje supports local desktop workspaces.

See the [developer guide](development.md) to build or contribute to Bordje, and
the [board format reference](board-format.md) for the JSON document structure.

# Bordje document format

A board is a UTF-8 `.bordje.json` file. JSON is the source of truth; people can
inspect and edit it using **Open as JSON**. AI edits use the shared revision-checked
read/apply API described in [AI board editing](ai-board-editing.md). The bundled JSON
Schema validates structure; the extension also checks identity and relationship
integrity.

## Image objects

An ordinary untyped object may have an `image` field such as
`"bordje.assets/images/12345678-1234-1234-1234-123456789abc.png"`.
Alternatively, `image` may hold an absolute HTTPS image URL without credentials
(up to 8192 characters). Only the URL is stored.
Browser imports store a static PNG as a base64 `data:image/png;base64,`
URL in the same field (up to 1 MiB encoded, 8192 pixels per side and
16 million pixels). Each object owns its embedded data.
The managed path is relative to the workspace root, uses a UUID filename and one of
`.png`, `.jpg`, or `.webp`, and is separate from an optional code-link `file`.
`text` is the optional caption. Image objects cannot have `kind`, `typeId`,
`templateId`, drawing geometry or automatic dimension modes. Their numeric layout
frame contains the image without stretching it. Nested groups and captured group
templates preserve the reference. Import through the VS Code canvas validates and copies
local bytes; ordinary edits, duplication, deletion and Undo/Redo only change board
references. Keep `bordje.assets` with the board when moving the workspace.
Missing or corrupt references remain editable and display a placeholder.

## Version 3 and project types

New boards use `schemaVersion: 3`. Version 2 boards retain their version until a
project type is first assigned or added; that operation upgrades the document in
one undoable edit. Versions 2 and 3 share the structure described below. Version 3
adds optional node `typeId` references and permits geometry-only layouts for typed
objects. Older extensions cannot edit version 3 documents.

Each board stores its type catalog in the optional top-level `legend` field.
New boards start with an empty catalog. Legacy boards without this field read
`bordje.types.json` in the containing workspace root. Their first canvas edit
embeds a valid catalog without changing the legacy file. AI should read the
embedded catalog to understand type descriptions and appearance.

The `legend` field has this structure:

```json
{
  "schemaVersion": 1,
  "types": [
    {
      "id": "Function",
      "name": "Function",
      "description": "A callable unit of behavior.",
      "style": {
        "shape": "rounded",
        "fill": "#74b9ff",
        "border": "#4080b0",
        "color": "#102030",
        "width": 160,
        "height": 80
      }
    }
  ]
}
```

Type names are single lines of 1–80 characters, and the trimmed name is also
its `id`. Names are unique across ordinary and group types, ignoring case,
surrounding whitespace and Unicode composition. Renaming a definition updates
matching `typeId` references throughout the board and captured templates in one
native undoable edit. Existing independent keys remain readable and convert to
the name when the definition is edited. Descriptions are free text and may be empty. Styles
use the same built-in or custom shapes, six-digit hex colors or named palette entries, and dimensions of at least 40 as
objects. Unknown catalog, type, and style properties survive visual edits.

The optional board-local `legendOrder` array stores the visible order of ordinary
types, Group templates, and Legend sections. An entry references `type:<id>` or
`template:<UUID>`. A section has a stable `id`, a `name` (empty for an unnamed
section), and an ordered `entries` array of those references. Older boards derive
the display from the catalog order and optional `group` names. Legend sections
affect display only. Canvas frame membership is stored in each frame's `entries`.

A typed node contains `"typeId": "Function"`. Its `layout.objects[id]` needs only
`x`, `y`, `width`, and `height`; new typed objects omit per-object appearance.
Shared shape, fill, text formatting and dimension modes supply defaults; local
layout values override them. Outline and text colours are derived from the effective
fill. Assigning a type clears local appearance, formatting and dimension-mode
overrides to resume inheritance. Numeric dimensions are retained unless inherited
automatic sizing applies; dimensions matching the new defaults follow later type
changes, while differing dimensions remain overrides. New typed objects follow
type dimensions unless explicitly resized. Detachment removes `typeId` and saves
effective appearance.
A layout's optional `icon` is a single line of up to 32 UTF-16 code units.
Omitting it follows the linked type icon. Empty text hides the inherited icon.
The layout override also applies to untyped objects, drawings, images, and Group
frames. Type detachment saves the effective icon.

Legacy `objectType` labels are preserved but the registered type takes precedence.

Missing definitions remain referenced and visibly marked, using default appearance
(or any local appearance retained in hand-authored JSON). Deleting a definition
detaches its objects and preserves effective appearance. Native Undo restores the definition and its references. Invalid legends disable
legend mutations and type assignment, with JSON recovery available; ordinary board
edits remain usable. Referential type integrity is intentionally not a condition
for parsing a board. The host separately checks existence on assignment/creation.

Legend edits use the board’s native edit queue, revision checks, Undo/Redo, and
save-on-edit setting. External and unsaved board JSON edits refresh canvases.
Copy exports catalog JSON. Paste merges types by name (or a matching legacy key), replacing matching
entries and retaining unrelated types in one board edit. Custom shapes must be
available locally. Open legend JSON opens the board JSON.

## Group templates and flexible connectors

Optional board `templates` stores up to 200 board-local group types. Each entry
has a UUID `id`, a single-line `name` (1–80 characters), an optional
`key` (the trimmed name for new or edited group types), optional Legend section `group`, `icon`, `displayName` and text
`description`, a `root` group with nested `entries`, internal `edges`, and
`layout.objects`/`layout.connectors` maps. The snapshot defines starting contents
and size, with IDs local to the snapshot and root geometry at `(0, 0)`.
A group instance's optional `templateId` references this catalog; it cannot also
have an ordinary `typeId`. The type name comes from `name`, description
from `description` (empty when omitted), and base colour, `groupOutline` and
`groupFill` from the root layout. Root width and height are the placement defaults.
Legacy entries without a key use `group-<UUID>` until edited. Renaming a group type updates its key; linked instances retain their structural `templateId` and resolve the new shared name. Effective shared metadata is resolved when read
and retained in native edits. Instance names, size, position, comments, membership and
contents remain independent. Missing group types retain fallback appearance and
can be detached. Existing snapshots remain compatible; old unlinked placements
are not inferred or retroactively linked.

Capture resolves effective appearance as a fallback, retains constituent type
references, and omits all file links and crossing connections. Templates contain
at most 1000 objects. Creating or converting to a Group type creates an empty starting composition in
the regular Legend list. Saving a group as a grouped type creates a type and assigns it to the source group;
Overwrite template replaces the starting composition without replacing existing
instance names, contents or dimensions. Choosing Untyped detaches a group.
Assigning another group type retains its local name, comment, geometry and contents. Placement remaps object, connector
and legacy group identities and offsets objects and bends in one native undoable
edit. A fully enclosing existing frame may own the new root without changing its
internal membership or capturing overlapping objects. Deleting a group type
detaches linked groups while preserving their effective metadata and appearance.
Type-catalog clipboard actions do not transfer group types.

Object layout supports optional `groupOutline` (default true) and `groupFill`
(default false). These affect only group frames; an invisible frame retains its
membership and shows an outline on hover/selection. Optional `groupFillColour`
and `groupOutlineColour` independently specify the fill and outline using the
same colour syntax as `fill`. Without them, filled frames use the legacy lighter,
fully opaque base-colour tint and outlines use the base colour. Optional
`groupOutlineStyle` is `solid`, `striped` (dashed), or `dotted` (default). These
fields, optional `groupFillOpacity` and `groupOutlineOpacity` (0–1, default 1),
and `groupAutoColour` (`fill`, `outline` or `none`) participate in group type
defaults and `groupOverrides`. Auto derives one colour from the visible opposite
colour with the ordinary object outline contrast rule. These settings survive
capture, placement, saving and detachment. Group shape conversion is rejected;
ungrouping retains the member objects.

Connector layout supports optional `startMarker` and `endMarker`: `none`, `arrow`,
`triangle` (hollow), `diamond-open`, or `diamond-filled`. Omitted markers derive
from the legacy `direction` field. Editing either marker materializes both;
editing `direction` restores legacy defaults. `strokeWidth` is a finite number
from 1 to 12, default 2. `colourMode` is `custom` (default), `source`, or `target`.
Dynamic modes resolve the endpoint object's outline colour without writing a
derived colour into the document. Invert swaps endpoints/sides, reverses saved
bends and label position, retains marker settings, and re-resolves colour rules.
Non-default stroke widths render independently of standard-width colour bands.
Explicit marker settings and their line style accompany semantic context exports;
fan compression requires identical notation as well as labels and directions.

## Shape registry and custom assets

The eight original shape IDs remain unchanged. Flowchart IDs are `start-end`,
`process`, `document`, `multiple-documents`, `decision`, `input-output`,
`manual-input`, `preparation`, `connector`, `or`, `summing-junction`, `merge`,
`collate`, `sort`, `subroutine`, `manual-loop`, `loop-limit`, `delay`, `stored-data`,
`database`, `internal-storage`, `display`, and `off-page`. These are visual symbols;
they do not add automatic branching, looping, or code behavior.

Custom shape references use `custom:<64 lowercase hexadecimal characters>`.
The suffix is the SHA-256 hash of the normalized SVG string. The project root's
`bordje.shapes.json` contains `{ "schemaVersion": 1, "shapes": [...] }`; each
definition has `id`, `name`, `svg`, `colorMode` (`original` or `single`),
`preserveAspectRatio` (boolean), and `textInset` (0–45 percent on every side).
SVG strings are validated static primitives with a `viewBox`. Catalogs are limited
to 4 MiB; each SVG to 256 KiB, 2,000 elements, and 32 nesting levels.

Project definitions take precedence over personal imports. Share this file with
boards and legends. Missing assets retain references and use a visible fallback;
asset existence is not required to parse a board. Shape-library edits use native
text edits and save immediately; dirty or stale JSON rejects writes. Appearance
changes preserve object geometry. A personal toolbar preference stores only an
ordered list of shape IDs and never changes existing objects.

## Shared board structure

- `nodes`: objects with stable UUID `id`, multiline `text`, optional free-form
  `objectType`, optional project `typeId` (version 3), and optional workspace-relative
  `file` reference. A linked object may include `fileTarget` with a positive
  one-based safe integer `line`, a single nonblank literal `text` of up to 512
  characters, or both. The path stays separate from the location.
  Optional `groupId` is a UUID shared by linked group members,
  independent of type-catalog groups and canvas Group membership. Legacy linking merges
  selected groups; unlinking clears membership from every member. Selecting one
  member selects its group; context copying includes their complete semantics and
  lists membership using local aliases. Copied context gives groups local `g1`,
  `g2`, ... IDs. Identical connections from an outside object to all actual members
  may use the group as their target, applying separately to each member while
  preserving labels, directions and duplicate counts. This never changes saved
  connectors. Duplicates use a fresh group identity.
  This optional field works in both board versions 2 and 3.
- `edges`: connectors with UUID `id`, object IDs `source` and `target`, `label`,
  and `direction` (`none`, `forward`, or `both`). Forward means source → target.
  The canvas exposes a bidirectional toggle (`forward`/`both`) and Invert, which
  swaps `source`/`target` and their attachment sides in one undoable edit. Legacy
  `none` relationships remain readable. Endpoint IDs and sides are not inspector
  settings.
- `layout.objects`: geometry and styling keyed by object ID. Positions are canvas
  coordinates; width and height are at least 40. Shapes are `rectangle`, `rounded`,
  `group`, `ellipse`, `diamond`, `cylinder`, `sticky`, `text`, or a flowchart/custom
  ID from the registry above. Fill, border, and text
  `color` use six-digit hexadecimal colors or syntax palette keys `function`, `type`,
  `string`, `keyword`, `variable`, `constant`, `comment`, and `number`.
  A key may have an integer suffix from 0 to 100, such as `function35` or
  `type60`, for a theme-relative shade. 50 (or no suffix) is the theme colour;
  0 is black and 100 is white. The brightness slider adjusts these references;
  for custom hex colours it saves the resulting hex instead. The host resolves
  representative, language-independent syntax roles from the active theme and editor
  token colour overrides, including inherited themes and legacy `.tmTheme` files.
  Existing `enum`, `chart1`, `chart2`, and `chart3` references remain readable but are
  no longer offered in the picker. Palette keys follow the active VS Code
  theme everywhere, including Legend fills, text objects, drawings and connector
  colours. Existing exact palette hex matches follow the same entry and convert
  to named references on a theme change in one native undoable board edit, or
  within the next ordinary canvas edit. Boards already using references need no
  document edits when the theme changes. Other custom hex colours remain fixed.
  The canvas configures only `fill`;
  readable black/white text and a related outline are derived at render time,
  including for older saved styles. Text objects have no visible background.
  Optional `textSize` is a positive integer in pixels (16 by default).
  Existing values `small`, `medium`, `large`, and `extra-large` still render at
  10, 16, 26, and 42 pixels respectively. Optional `textAlign` is `left`,
  `center`, or `right`; objects default to center and group frames to left.
  Optional `bold`, `italic`, and `underline` booleans default to false.
  Formatting applies to the whole object's text, including
  inline editing. Typed objects inherit formatting from their type unless local
  layout fields override it; assigning a type clears those local overrides.
- Optional `layout.objects[id].widthMode` and `heightMode` are `fixed` or `auto`.
  New ordinary objects and new Legend types write `heightMode: "auto"` by default,
  with the configured height as the minimum. Omitted modes in stored layouts
  inherit from the type, falling back to fixed sizing. Automatic
  axes fit the object's text and visible labels above configured `minWidth` and
  `minHeight`, while retaining actual numeric `width` and `height` in the document.
  The minimum is initialized from the configured dimension when Auto is enabled;
  type-following axes use the type dimension as their minimum. Numeric fields edit
  the minimum while Auto is enabled; dragging resize handles fixes each changed
  axis. Group frames, images and drawings retain their own geometry instead of
  fitting text.
- Optional `layout.objects[id].widthOverride` and `heightOverride` control whether
  typed objects follow type dimensions. `false` follows the corresponding type
  default (as a minimum for Auto); `true` retains the instance dimension/minimum.
  Omitted flags preserve existing instance dimensions. New typed objects set both
  flags to false, and manual resizing marks changed axes as overrides.
- Optional `layout.objects[id].zIndex` is a safe integer rendering rank (default
  zero). Larger ranks render in front; equal ranks follow flattened document
  order. Group frames form a separate layer behind ordinary objects. Right-click
  Move to foreground/background updates ranks within that layer in one undoable
  edit. Once an explicit rank exists, selection does not change stacking. Boards
  without explicit ranks retain temporary selection elevation.
- Optional `layout.objects[id].drawing` contains 2–10,000 `points` with finite
  `x` and `y` values between 0 and 1, normalized to the object bounds, and
  `strokeWidth` from 1 to 20 canvas units. It renders an open freehand polyline
  using `fill` as the stroke colour, in place of the ordinary shape artwork.
  New pen strokes use the `text` shape and empty object text. Geometry edits
  scale the points with the object; stroke width stays constant in canvas units.
- `layout.connectors`: `routing` (`straight` or `elbow`), `sourceSide`,
  `targetSide` (`top`, `right`, `bottom`, or `left`), and optional `color`,
  keyed by connector ID. New connectors copy the source object's outline colour;
  the relationship inspector can change it independently. Optional `lineStyle`
  is `solid`, `striped` (dashes), or `dotted`; omitted styles render as solid.
  Line styles apply independently of routing and arrow direction. Optional
  `bendPoints` stores up to 256 finite `{ "x": number, "y": number }` canvas
  coordinates for custom elbow bends; consecutive points share an x or y
  coordinate. Selected elbow segments can be dragged perpendicular to their line.
  The renderer preserves a 30-unit straight section at each endpoint; one
  completed drag is one undoable edit. Segments snap to neighbouring lanes within
  six screen pixels and remove collapsed corners. Straight routing ignores saved bends.
  Optional `labelPosition` is a finite number from 0 to 1 specifying the name’s
  distance along the rendered route from source to target. Dragging a name saves
  this fraction; omitted values retain automatic label placement. Inverting a
  connection complements the fraction to preserve its position on the line.
  Optional `labelOffset` stores finite `{ "x": number, "y": number }` displacement
  from that anchor in canvas coordinates. Detached labels show a dot on their
  connector; dragging back within eight canvas units snaps onto the route.
  Optional `labelOrientation` is `horizontal` (the default) or `vertical`
  (bottom-to-top text). Inversion preserves the offset and orientation.

For AI feedback, inspect object text and types and follow connector IDs and labels.
Geometry need not be interpreted to know that a system updates data. Type labels
and registry definitions are user vocabulary, not built-in object classes or a
fixed ontology. Proximity and colors alone do not define semantic relationships.

```json
{
  "schemaVersion": 2,
  "id": "10000000-0000-4000-8000-000000000001",
  "name": "Movement system",
  "nodes": [
    {
      "id": "20000000-0000-4000-8000-000000000001",
      "text": "Player data",
      "objectType": "Data",
      "file": "src/player.ts"
    },
    {
      "id": "20000000-0000-4000-8000-000000000002",
      "text": "Movement system",
      "objectType": "System"
    }
  ],
  "edges": [
    {
      "id": "30000000-0000-4000-8000-000000000001",
      "source": "20000000-0000-4000-8000-000000000002",
      "target": "20000000-0000-4000-8000-000000000001",
      "label": "updates",
      "direction": "forward"
    }
  ],
  "layout": {
    "objects": {
      "20000000-0000-4000-8000-000000000001": {
        "x": 80,
        "y": 100,
        "width": 200,
        "height": 120,
        "shape": "cylinder",
        "fill": "#283749",
        "border": "#889bb0",
        "color": "#ffffff"
      },
      "20000000-0000-4000-8000-000000000002": {
        "x": 500,
        "y": 100,
        "width": 200,
        "height": 120,
        "shape": "rectangle",
        "fill": "#283749",
        "border": "#889bb0",
        "color": "#ffffff"
      }
    },
    "connectors": {
      "30000000-0000-4000-8000-000000000001": {
        "routing": "elbow",
        "sourceSide": "left",
        "targetSide": "right"
      }
    }
  }
}
```

## Groups

Group is the only supported canvas frame. Legacy container kinds/shapes and
collapsed-frame data are rejected without conversion.

A group is an object with `kind: "group"`, `text` (an optional display name), an
optional `comment`, and an `entries` array containing full member objects. Entries
may include other groups. Geometry remains absolute in `layout.objects`; the
frame uses shape `group`. By default, its base colour supplies a semi-transparent
dotted outline and the interior is transparent. The group appearance fields above
control outline visibility, style and colour, and optional interior fill. Groups
cannot collapse.

Grouping selections creates a new frame around selected objects and preserves
selected groups as nested entries. Empty frames can be placed with the Group tool.
New or moved unowned objects fully enclosed by a frame join the smallest group.
Existing membership stays explicit through individual edits, and frames expand
when needed to fit their contents. Selecting a group includes descendants for
movement, duplication, deletion and context copying. Resizing a selected frame
changes its bounds while leaving member positions and sizes unchanged. A second
click on any member enters individual selection mode; subsequent member clicks remain
individual until clicking outside the group on the canvas, its frame, or pressing
Escape. Names remain outside the frame, and grouping adds equal padding on every
side. Ungrouping removes only the selected frame and its incident connectors, retaining its children.

The legacy `groupId` format remains supported. New canvas grouping uses nested
entries instead. Type-catalog groups remain unrelated to canvas membership.

## Invariants and edits

IDs are unique across the board, objects, and connectors. Keep them stable when
renaming, moving, or styling entities. Connectors reference existing objects;
layout maps contain exactly the corresponding IDs. Cycles, self-connections,
and multiple relationships between the same objects are valid. Self-connections
use a visible loop; parallel routes are offset so each can be selected.

Deleting an object removes its incident connectors. Duplication assigns new IDs,
offsets objects by 32 units, and copies only connectors with both endpoints in
the selection. It preserves text, types, styling, and file references.

File paths use forward slashes relative to the workspace folder containing the
board, not the board's directory. Absolute paths, traversal, and symlink escapes
are rejected by the host. File links are optional and can repeat. JSON changes
never create or modify source files; missing targets remain visible.

Unknown properties survive edits. Serialization uses two-space indentation, a
trailing newline, and stable array order within each membership list. Hand-written whitespace is not retained.
Invalid JSON, unsupported versions, invalid geometry/colors, duplicate identities,
and dangling relationships block visual editing without silently repairing data.

Version 1 file/function boards can be opened as JSON but have no visual conversion
path. New canvases start at version 3. Viewport and selection are editor-local;
the document contains no React Flow types or state.

## Board goal comment

Boards in schema versions 2 and 3 may contain a top-level `comment` string. It
records the board goal and is editable in Board Properties with no selection.
Semantic context exports include it. Missing comments behave as empty text;
adding a comment does not migrate the board version.

## Object web links

Objects may also store an optional `url` HTTP(S) web link (up to 8192 characters),
independent of their workspace-relative `file` link. An empty string clears the web
link. Web links open explicitly through VS Code and never act as file paths.

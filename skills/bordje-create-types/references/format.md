# Type catalog format

A board's catalog contains `schemaVersion: 1` and `types`. Each type requires `id`,
`name`, `description` and `style`. Preserve unknown fields when editing.

## Identity and catalog edits

New IDs equal the trimmed name, including capitalization and spaces. Names and IDs
are non-empty single lines of at most 80 characters. Names are unique ignoring
case, surrounding whitespace and Unicode composition, including reserved
Group-template names. Existing legacy IDs may differ from names; preserve them
unless renaming or intentionally normalizing them.

When changing an existing ID and name, include
`renames: [{"from":"Old","to":"New"}]` alongside the replacement catalog.
Both the new ID and name belong in that catalog. Each source/destination is unique;
Bordje updates nested objects and captured-template references atomically.

`replace_legend` replaces the complete catalog: omitted entries are removed and
instances detach while keeping their effective appearance and geometry. Include
unused entries too. Native Paste merges definitions instead; omission there does
not remove unrelated types. The schema describes fields; the tool additionally
checks normalized uniqueness, identity mappings and available custom shapes.

## Appearance

`style.shape` uses a supported built-in ID or an existing `custom:<sha256>` shape;
consult the schema for supported IDs. Resizing does not rotate a shape. Toolbar
visibility does not restrict available shapes.

`style.fill` accepts six-digit hex colours or current theme keys: `function`, `type`,
`string`, `keyword`, `variable`, `constant`, `comment`, `number`. Keys may have a
brightness suffix from 0 to 100: 50 is the base colour, lower is darker, higher is
lighter, for example `type40`. Avoid extreme shades when preserving distinctions.
Legacy `enum` and `chart1`–`chart3` remain readable; preserve existing uses rather
than choosing them for new palettes. Theme keys adapt to the active VS Code theme.
Legacy `border` and `color` fields are optional and ignored; preserve existing
values, but omit them for new definitions. Text contrast and outline derive from fill.
Changing a type default affects assigned instances without a local override.
`style.textSize` is a positive integer in pixels and defaults to 16. Existing
`small`, `medium`, `large`, and `extra-large` values use 10, 16, 26, and 42 pixels
respectively. `style.textAlign` accepts `left`, `center`, or `right` and defaults to
`center`. `bold`, `italic`, and `underline` are optional booleans and default to
false.

`displayName` defaults to true and shows the type label on canvas objects; false
hides that label while retaining the Legend name. Optional `icon` is one line of
up to 32 characters, shown independently of the label. Omit it or use an empty string
for no icon.

## Dimensions and sizing modes

`style.width` and `height` remain required finite numbers of at least 40, even with
automatic sizing. `widthMode` and `heightMode` are `fixed` or `auto`; omission means
fixed. Automatic width fits explicit text lines horizontally; automatic height fits
text wrapped to the current width. Both modes account for labels, icons, file links
and shape insets. Explicit newlines remain line breaks.

Fixed width with automatic height supports aligned lists with varying text lengths;
automatic width with fixed height suits short single-line entries. Both automatic
axes fit content; fixed axes retain uniform geometry. Frames do not auto-fit their
labels. New placements inherit dimensions and modes. Existing explicit dimension
and mode overrides survive definition changes; inherited settings follow the
updated defaults. Omitted dimension-override markers on older boards preserve
their existing geometry.

## Legend sections and Group frames

Optional `group` is a non-empty single-line section name of at most 80 characters.
Sections follow first appearance; types retain catalog order. Omit it for ungrouped
types. It does not create frames or change canvas membership.

A catalog definition with shape `group` styles a canvas Group; it does not define
reusable nested contents. Group-template definitions are separate and preserved
by `replace_legend`; `read_legend` reports each group type's metadata, styling,
default size and starting `composition` in `groupTypes`. Authoring or replacing
their compositions is outside this API. Use `addGroup` (with optional `typeId`)
or `setType` through the board editing skill for actual Group frames. Legacy
containers are unsupported.

## Example

```json
{
  "schemaVersion": 1,
  "types": [
    {
      "id": "Step",
      "name": "Step",
      "description": "One action in a workflow; use a decision type for branching conditions.",
      "style": {
        "shape": "process",
        "fill": "function",
        "width": 200,
        "height": 80,
        "widthMode": "fixed",
        "heightMode": "auto"
      }
    }
  ]
}
```

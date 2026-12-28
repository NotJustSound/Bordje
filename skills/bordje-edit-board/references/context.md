# Interpret board context

`context 1` is a Mermaid-inspired export, not Mermaid or an edit language.

```text
context 1
board "Workflow"
scope selection n4 + direct
type Task "Task" {description: "A step", size: [160,80]}
Group n4["Steps"] {pos: [-20,-20], w: 240, h: 200}:
  n1["Read"] @"Task" {pos: [0,0]}
  n2["Validate"] @"Task" {pos: [0,80], w: 200}
e1: n2 --> n3["Result"] {pos: [400,80], w: 180, h: 100, outside: true}
VerticalHugging:
  n1
  n2
```

- `pos` is the absolute top-left, including inside frames: x increases right,
  y down. Dimensions inherit the emitted type's `size` unless `w` or `h` overrides
  that axis. Untyped and missing-type objects carry both dimensions. Bounds reflect
  current auto-sizing; omitted dimensions do not mean zero.
- `@"Task"` references a Legend type. Types supply names, descriptions and sizes,
  not colours. Group types include `kind: "group"` (and `hasTemplate: true` when
  they carry a starting composition in `read_legend`). Reusing a type preserves its
  appearance. `typeLabel` is a free-form label; `{missing:true}` indicates a
  missing definition.
- Group indentation records frame membership. LinkedGroup blocks record separate
  legacy associations. Legend
  sections do not record frame membership.
- Horizontal/VerticalHugging records observed touching order left-to-right or
  top-to-bottom; GridHugging lists rows top-to-bottom and members left-to-right.
  It can suggest a visual pattern but creates no membership, connections or table
  headers. Only objects in the export participate.
- `scope all` covers the board; `scope selection ... + direct` includes crossing
  relationships and outside endpoints. Outside endpoints omit comments, file links
  and expanded contents. Absence from a partial read is not absence from the board.
- `-->`, `<-->` and `---` mean forward, bidirectional and undirected relationships;
  `-->|"Label"|` adds text. Each chain segment is a relationship. Empty labels have
  no fixed predicate; parallel relationships remain distinct in actionable reads.
- Exceptional attachments use `ports:["S","N"]`, source then target, independent
  of arrow direction. N/E/S/W means top/right/bottom/left. Without port metadata,
  attachments follow the positional default. Markers and line styles describe
  existing visuals, not editing capabilities.
- Text/comments use JSON quoting. `file` is a workspace-relative reference, not file
  contents. Names can be empty or duplicated; identify objects by aliases.

Tool reads issue n/e aliases bound to their board and Legend revisions. Clipboard
aliases, including pasted context, are not actionable until a tool read identifies
the targets. For a focused read using previous aliases, pass that read's original
revisions; the response supplies fresh aliases and revisions.

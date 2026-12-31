# Changelog

## 1.0.44

### Features

- Bordje.dev reopens your last board, including cloud boards when you’re signed in with the same account. In **Boards**, use **×** to discard an unwanted recovery copy from this browser without deleting the cloud board.

## 1.0.43

### Improvements

- Manage access in the Share dialog with compact icon buttons and view or edit dropdowns. Newly created links now show the URL, copy and revoke controls in one row, and members appear by name without their sign-in provider.

## 1.0.42

### Features

- Expanded keyboard-only workflow with connector-first and group-aware navigation (`Alt+Arrows` or `n` + arrows/`JIKL`), connection cycling (`r` + arrows/`JIKL`), `F2` enter/exit text editing, toolbar item creation (`a 1`–`a 0`), modifier creation shortcuts, toolbar button hotkeys, and smart auto-focus across popovers (including `a` to toggle Auto in Width/Height).

## 1.0.41

### Features

- Pooled cloud storage into a shared 100 MiB allowance per account (separate from the 100-board limit) with a 10 MiB technical limit per board. Account usage now shows used and remaining storage alongside board count, updating on create, replace, duplicate and delete while preserving the previous saved version for recovery if a save exceeds quota.

## 1.0.40

### Bug fixes

- Fixed concurrent object dragging on shared boards so peer-leased objects lock during edits and simultaneous move conflicts rebase or revert cleanly without breaking live sync.
- Moved the live collaborators roster to the bottom-right corner above the attribution badge so it no longer overlaps the zoom controls.

## 1.0.39

### Features

- Newly added web image links now start sized to the image's natural aspect ratio (matching imported images), falling back to HTML dimensions or the default frame if unavailable, while keeping free resizing afterward.

## 1.0.38

### Performance

- Made dense boards with many bundled connections and labels much smoother to load, pan, hover, select, and drag. Transparent label gaps are now clipped directly out of connector paths instead of creating per-edge SVG masks, and route bundling, alignment, arrows, labels, updates, and pointer picking avoid unnecessary full-board work.

## 1.0.37

### Performance

- Board edits now cache validated document snapshots, stat- and version-verified image assets, shape libraries, and legacy Legends, and share in-flight state preparation across split views while omitting unchanged asset payloads and duplicate publications. Standalone editing now validates in memory without JSON round-trips, serializes lazily, skips redundant read-only publishes, and bounds undo history by both step count (50) and estimated memory (32 MiB).

## 1.0.36

### Performance

- Large boards now use lazy local ID, connection adjacency, spatial, and axis-aligned snap indexes derived from the live canvas state, speeding up drag snapping, resize snapping, box selection, hit-testing, and moving-route updates without changing board files or snapping behavior.

## 1.0.35

### Features

- Local boards in VS Code can now be converted into static `*.bordje.url` cloud link files with cloud-badged icons and Explorer decorations, keeping Bordje Cloud as the single source of truth without noisy Git diffs. Clicking a link file or using **Open in VS Code** (`vscode://NotJustSound.bordje/board/<boardId>`) opens the live cloud board directly in VS Code, and new commands let you link existing cloud boards into a workspace or convert a linked board back to local JSON.

## 1.0.34

### Features

- AI assistants can now inspect Legend group types together with their styling and starting template compositions, and create, assign, and populate typed groups (such as UML classes) while keeping them linked to shared Legend styling.
- Board owners can now create revocable share links with view or edit permission so signed-in visitors opening a link get immediate access without sending a request.

## 1.0.33

### Features

- Keep branded GitHub, Google, and Microsoft sign-in controls visible after signing in so you can see your active method, link or unlink other providers, merge verified accounts within the 100-board limit after explicit confirmation, and see a clear status message when linking is temporarily unavailable.
- Built-in shapes now stretch straight sections instead of distorting angles, curves, caps, and side bars when resized, so stacked trapezoids keep matching edge angles and resized flowchart symbols stay crisp.

### Bug fixes

- Save edits to the free-form Type label field on objects, groups, and multi-object selections as soon as you leave the input, including when clicking directly onto another object or the canvas.

## 1.0.32

### Features

- Work on a shared board together in the browser and VS Code. Owners can grant edit access, everyone can see who is present, and Undo preserves other people’s changes.

## 1.0.31

### Bug fixes

- If an access request fails to send, you can retry it from the permission screen. Owners see new requests in Share when they return to the tab and every 30 seconds while the dialog is visible.

## 1.0.30

### Performance

- Changing colours and other properties across large selections is faster in VS Code and the browser. You can still undo the entire edit in one step.

## 1.0.29

### Improvements

- Close the red warning bar with the × on its right without having to edit the board.

## 1.0.28

### Features

- Share private cloud boards with signed-in viewers. Review requests on bordje.dev, block new requests or revoke access. Approved viewers can open boards and their images in the browser or VS Code.
- Load web images automatically when they enter the viewport and include CORS-accessible web images in PNG and JPG exports.

## 1.0.27

### Bug fixes

- Paste screenshots and image files directly onto the canvas even when the clipboard has no web address.

## 1.0.26

### Features

- Link GitHub, Google and Microsoft in Account settings on bordje.dev to open the same cloud boards with any linked sign-in method. Unlinking a method ends its sessions and keeps your boards.

## 1.0.25

- Maintenance release.

## 1.0.24

- Maintenance release.

## 1.0.23

### Features

- Open and edit cloud boards in VS Code without a workspace JSON file. Sign in from the Bordje Cloud view to sync with the browser, recover offline edits and save independent copies.

## 1.0.22

### Features

- Import images in the browser and keep them with private cloud boards and downloaded copies. Pasted HTTPS images save only their address.

## 1.0.21

### Performance

- Large boards refresh faster after renames and edits by reusing unchanged objects and connections.

## 1.0.20

### Performance

- Large boards skip offscreen artwork while you pan and zoom. Connections crossing the view and labels moved away from their lines stay visible.

## 1.0.19

### Improvements

- Bordje opens sign-in in a compact window and closes it automatically after success when the browser allows it.

## 1.0.18

### Features

- Paste a copied web image or its HTTPS address onto the canvas. Bordje saves the link and displays the image without creating a local asset.

## 1.0.17

### Features

- Check your cloud board count and upload limit in Account settings.
- Delete your hosted Bordje account and all its cloud boards from Account settings after confirming your identity.
- Open Boards in the hosted editor to work with local files and browse private board previews. Use Account in Settings to sign in with GitHub or sign out.
- The hosted editor supports optional GitHub sign-in when the account service is available. Signing in keeps your draft in this browser.
- Read the hosted privacy policy from Account before signing in or while signed in.
- See your signed-in name and available profile photo in the hosted Account button.
- Sign in to the hosted editor with Google or Microsoft, including Outlook.com, alongside GitHub. Each provider keeps its own private boards.
- On supported hosted editors, use My boards to save private boards, resume on another device and recover conflicting edits as a separate copy.

### Bug fixes

- Cloud boards now wait five seconds before showing pending autosave controls. Save failures and conflicts still appear immediately.

### Improvements

- New board and edits to browser drafts save online automatically when signed in. At the cloud board limit, you can start a local board instead.

## 1.0.16

### Improvements

- The extension icon now uses the rainbow Bordje logo on a transparent background.

## 1.0.15

### Bug fixes

- Fix the Legend ordering reference so JSON Schema validators can resolve the board schema.

## 1.0.14

### Features

- Link a board object to a line or a snippet of text in a workspace file. When code moves, Bordje selects the matching text closest to the saved line.
- Right-click a Legend type to edit it, or select several types to group or remove them together. Removing a section keeps its types in the Legend.

## 1.0.13

### Improvements

- New objects and Legend types now default to 160 × 90 with Auto height enabled. Existing objects keep their sizes.

## 1.0.12

### Improvements

- The full changelog is now available in the repository root, with changes grouped by type for each release.

## 1.0.11

### Performance

- Reduced rendering work when panning and zooming large boards in VS Code and the standalone browser app.

## 1.0.10

- Maintenance release.

## 1.0.9

### Performance

- Start panning large boards more quickly and keep the current selection when dragging with Space or the middle or right mouse button over objects, groups and connections.

## 1.0.8

### Features

- bordje.dev now saves your current board in this browser and restores it when you return. Use **Save board** to download a copy before clearing site data.

## 1.0.7

### Performance

- Improved pan and zoom performance on large boards by drawing connection controls only when needed.

## 1.0.6

### Improvements

- In the standalone browser version, Save board, Open board and New board now appear before the board name. Help sits beside Board comment.

## 1.0.5

### Bug fixes

- Fixed a bug where switching between width and height could append the new digits to the previous value.

## 1.0.4

### Features

- Open, edit and download Bordje boards offline in a desktop Chromium browser with the standalone `bordje.html` build.

### Improvements

- The packaged changelog now groups changes by the version that shipped them.
- Move standalone file actions into the drawing toolbar and remove its separate title and status bar.

## 1.0.3

- Maintenance release.

## 1.0.2

### Features

- Settings now follow the VS Code theme, save valid edits automatically and
  include Undo. Find grid width and compact display toggles under UI.
- Preview and rearrange the full drawing toolbar, hide controls and add dividers.
- Find hotkeys by group and record shortcuts or two-step sequences with Listen.
- Double-click the board name in the toolbar to rename the board and its file.

## 1.0.1

### Bug fixes

- Fixed connectors doubling back between closely spaced objects when AI creates or
  reroutes them. For existing tangled connectors, use **Reset Position**.

## 1.0.0

Initial public release, licensed under Apache License, Version 2.0.

### Features

- Brainstorming canvas with shapes, text, sticky notes, images and nested Group frames.
- Reusable Legend types, labelled connectors, file links and explicit layout commands.
- Local JSON documents with native Undo/Redo and support for board schemas 2 and 3.
- Context copying and external AI assistance through revision-checked MCP tools.
- **Bordje: Set Up AI Tools** installs skills and configures supported AI clients.
- Support for VS Code 1.82.0 and newer.

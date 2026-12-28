import {
  configuredToolbar,
  defaultToolbar,
  validToolbar,
} from '../board/rendering/toolbar';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import {
  applyOperation,
  createBoard,
  defaultVisual,
  parseBoard,
  serializeBoard,
} from '../board/model';
import {
  cylinderGeometry,
  flowchartPaths,
  flowchartShapePaths,
  flowchartShapes,
  isShape,
} from '../board/rendering/shapes';
import { sanitizeSvg } from '../board/rendering/svg';
import { parseClientMessage } from '../board/protocol/messages';
import {
  importedShape,
  parseShapeCatalog,
  ShapeLibraries,
  shapesFilename,
} from '../host/shapes';
import { WorkspaceFiles } from '../host/files';

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60"><path d="M0 0H100V60H0Z" fill="#ff0000"/></svg>';
suite('Shape library', () => {
  test('toolbar layouts keep Settings accessible and preserve shape-only configurations', () => {
    assert.deepEqual(
      configuredToolbar(['ellipse']),
      defaultToolbar(['ellipse']),
    );
    assert.deepEqual(configuredToolbar(['heart']), defaultToolbar());
    assert.ok(validToolbar(['settings', 'divider:abc', 'heart']));
    for (const invalid of [
      ['heart'],
      ['settings', 'divider:'],
      ['settings', '__proto__'],
      ['settings', 'settings'],
    ])
      assert.equal(validToolbar(invalid), false);
  });
  test('flowchart defaults distinguish junctions, equal-sided symbols and process boxes', () => {
    const visual = (shape: Parameters<typeof defaultVisual>[1]) =>
      defaultVisual({ x: 0, y: 0 }, shape);
    const process = visual('process');
    for (const shape of [
      'connector',
      'or',
      'summing-junction',
      'decision',
      'sort',
      'internal-storage',
    ] as const) {
      const size = visual(shape);
      assert.equal(size.width, size.height, shape);
    }
    for (const shape of [
      'connector',
      'or',
      'summing-junction',
      'merge',
      'collate',
      'off-page',
    ] as const) {
      const size = visual(shape);
      assert.ok(
        size.width * size.height < process.width * process.height,
        shape,
      );
    }
    for (const shape of flowchartShapes) {
      const size = visual(shape);
      assert.ok(size.width >= 40 && size.height >= 40, shape);
    }
  });
  test('all 23 flowchart shapes and custom IDs survive board serialization', () => {
    assert.equal(flowchartShapes.length, 23);
    let board = createBoard(randomUUID(), 'Shapes');
    for (const shape of [...flowchartShapes, importedShape(svg, 'Custom').id])
      board = applyOperation(board, {
        type: 'addObject',
        node: { id: randomUUID(), text: shape },
        visual: defaultVisual({ x: 0, y: 0 }, shape),
      });
    assert.deepEqual(parseBoard(serializeBoard(board)), board);
    assert.equal(isShape('custom:../../file'), false);
  });
  test('SVG normalization is idempotent and rejects active or external content', () => {
    assert.equal(sanitizeSvg(sanitizeSvg(svg)), sanitizeSvg(svg));
    assert.ok(
      sanitizeSvg(
        '<?xml version="1.0"?><!-- Export --><svg viewBox="0 0 20 20"><g transform="translate(1 1)"><rect width="10" height="10"/></g></svg>',
      ),
    );
    for (const bad of [
      '<svg viewBox="0 0 1 1"><script>alert(1)</script></svg>',
      '<svg viewBox="0 0 1 1" onload="alert(1)"/>',
      '<svg viewBox="0 0 1 1"><image href="file:///etc/passwd"/></svg>',
      '<svg viewBox="0 0 1 1"><path d="M0 0" fill="url(https://example.com)"/></svg>',
      '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg viewBox="0 0 1 1">&x;</svg>',
      '<svg viewBox="0 0 1 1"><foreignObject/></svg>',
      '<svg viewBox="0 0 1 1"><g></svg>',
      '<svg viewBox="0 0 1 1" viewBox="0 0 2 2"/>',
      '<svg/>',
      svg.repeat(3000),
    ])
      assert.throws(() => sanitizeSvg(bad));
  });
  test('rejects forged catalog hashes and invalid webview toolbar payloads', () => {
    const shape = importedShape(svg, 'Custom');
    assert.equal(
      parseShapeCatalog(
        JSON.stringify({ schemaVersion: 1, shapes: [shape] }),
      )[0].id,
      shape.id,
    );
    assert.throws(() =>
      parseShapeCatalog(
        JSON.stringify({
          schemaVersion: 1,
          shapes: [{ ...shape, id: `custom:${'a'.repeat(64)}` }],
        }),
      ),
    );
    const envelope = (intent: unknown) => ({
      type: 'intent',
      revision: 1,
      operationId: randomUUID(),
      intent,
    });
    assert.throws(() =>
      parseClientMessage(
        envelope({
          type: 'setToolbar',
          items: ['settings', 'rectangle', 'rectangle'],
        }),
      ),
    );
    assert.throws(() =>
      parseClientMessage(
        envelope({ type: 'setToolbar', items: ['settings', '../escape'] }),
      ),
    );
    assert.throws(() =>
      parseClientMessage(
        envelope({
          type: 'saveShape',
          expected: shape,
          definition: { ...shape, textInset: 100 },
        }),
      ),
    );
  });
  test('imports reusable assets, copies them to a second project, and detects stale native edits', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bordje-shapes-'));
    try {
      const first = path.join(root, 'first'),
        second = path.join(root, 'second');
      await fs.mkdir(first);
      await fs.mkdir(second);
      const library = new ShapeLibraries(
        vscode.Uri.file(path.join(root, 'personal')),
      );
      const shape = importedShape(svg, 'Custom');
      const files = new WorkspaceFiles(first),
        other = new WorkspaceFiles(second);
      await library.add(files, shape);
      await library.add(files, shape);
      assert.equal((await library.state(files)).shapes.length, 1);
      await library.ensure(other, shape.id);
      assert.deepEqual(
        parseShapeCatalog(
          await fs.readFile(path.join(second, shapesFilename), 'utf8'),
        ),
        [shape],
      );
      const next = {
        ...shape,
        name: 'Renamed',
        colorMode: 'single' as const,
        textInset: 20,
      };
      await library.update(other, next, shape);
      assert.equal((await library.state(other)).shapes[0].name, 'Renamed');
      assert.equal((await library.state(files)).shapes[0].name, 'Custom');
      await assert.rejects(
        library.update(other, { ...next, textInset: 25 }, shape),
        /changed/,
      );
      const document = await vscode.workspace.openTextDocument(
        vscode.Uri.file(path.join(second, shapesFilename)),
      );
      const edit = new vscode.WorkspaceEdit();
      edit.insert(document.uri, new vscode.Position(0, 0), ' ');
      await vscode.workspace.applyEdit(edit);
      await assert.rejects(
        library.update(other, { ...next, textInset: 25 }, next),
        /Save or revert/,
      );
      await document.save();
      await assert.rejects(
        library.ensure(other, `custom:${'b'.repeat(64)}`),
        /missing/,
      );
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
  test('malformed project assets are reported without blocking built-in shapes', async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), 'bordje-shapes-invalid-'),
    );
    try {
      await fs.writeFile(path.join(root, shapesFilename), '{broken');
      const files = new WorkspaceFiles(root);
      const library = new ShapeLibraries(
        vscode.Uri.file(path.join(root, 'personal')),
      );
      const state = await library.state(files);
      assert.ok(state.error);
      assert.equal(state.shapes.length, 0);
      await library.ensure(files, 'document');
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
  test('smart shapes preserve angles, curves, and insets across dimensions and small sizes', () => {
    const trapezoidSlope = (w: number, h: number) => {
      const [d] = flowchartShapePaths('manual-loop', w, h);
      const m = /L([\d.]+) ([\d.]+)H([\d.]+)Z/.exec(d);
      assert.ok(m, d);
      const leftBottom = Number(m[3]);
      const yBottom = Number(m[2]);
      return (leftBottom - 1) / (yBottom - 1);
    };
    assert.ok(Math.abs(trapezoidSlope(300, 90) - 38 / 116) < 0.002);
    assert.ok(Math.abs(trapezoidSlope(240, 90) - 38 / 116) < 0.002);
    assert.ok(Math.abs(trapezoidSlope(180, 60) - 38 / 116) < 0.002);

    const [docTall] = flowchartShapePaths('document', 160, 300);
    assert.ok(docTall.includes('V288C'), docTall);
    const docsTall = flowchartShapePaths('multiple-documents', 160, 300);
    assert.equal(docsTall.length, 3);
    assert.ok(docsTall[0].startsWith('M21 1H159'), docsTall[0]);
    assert.ok(docsTall[2].startsWith('M1 21H139'), docsTall[2]);

    const [prepWide] = flowchartShapePaths('preparation', 400, 90);
    assert.ok(prepWide.startsWith('M22.24 1H377.76'), prepWide);

    const [, subBars] = flowchartShapePaths('subroutine', 400, 90);
    assert.equal(subBars, 'M21 1V89M379 1V89');

    const [startEndWide] = flowchartShapePaths('start-end', 400, 60);
    assert.ok(startEndWide.includes('A29 29'), startEndWide);

    const [delayWide] = flowchartShapePaths('delay', 400, 90);
    assert.ok(delayWide.includes('A44 44'), delayWide);

    const [storedWide] = flowchartShapePaths('stored-data', 400, 90);
    assert.ok(storedWide.startsWith('M23 1H399'), storedWide);

    const [displayWide] = flowchartShapePaths('display', 400, 90);
    assert.ok(displayWide.startsWith('M22.24 1H'), displayWide);

    const [ioWide] = flowchartShapePaths('input-output', 400, 90);
    assert.ok(ioWide.startsWith('M22.24 1H399'), ioWide);

    const [loopWide] = flowchartShapePaths('loop-limit', 400, 120);
    assert.ok(loopWide.startsWith('M25 1H375L399 25'), loopWide);

    const [, internalBars] = flowchartShapePaths('internal-storage', 300, 240);
    assert.equal(internalBars, 'M21 1V239M1 21H299');

    const [manualTall] = flowchartShapePaths('manual-input', 160, 300);
    assert.ok(manualTall.startsWith('M1 25L159 1V299H1Z'), manualTall);

    const [offPageTall] = flowchartShapePaths('off-page', 120, 300);
    assert.ok(offPageTall.includes('V263.6L60 299 1 263.6Z'), offPageTall);

    const tallCyl = cylinderGeometry(120, 300);
    const shortCyl = cylinderGeometry(120, 120);
    assert.equal(tallCyl.ry, shortCyl.ry);
    const [, dbCurve] = flowchartShapePaths('database', 120, 300);
    assert.ok(dbCurve.includes(`A59 ${tallCyl.ry}`), dbCurve);

    for (const shape of flowchartShapes) {
      assert.ok(flowchartPaths[shape].length >= 1, shape);
      for (const [w, h] of [
        [40, 40],
        [160, 90],
        [400, 80],
        [80, 300],
      ]) {
        const paths = flowchartShapePaths(shape, w, h);
        assert.ok(paths.length >= 1, `${shape} ${w}x${h}`);
        for (const d of paths) {
          assert.ok(!/NaN|Infinity/.test(d), `${shape} ${w}x${h}: ${d}`);
        }
      }
    }
    const tinyCyl = cylinderGeometry(40, 40);
    assert.ok(tinyCyl.ry > 0 && tinyCyl.ry <= 9.5);
  });
});

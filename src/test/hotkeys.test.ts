import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import {
  defaultHotkeys,
  parseHotkeys,
  compileHotkeys,
  matchHotkey,
  eventStroke,
} from '../board/protocol/hotkeys';
import {
  directionalConnections,
  navigateFromEdge,
  navigateObjects,
  sideFromVector,
  type NavEdge,
  type NavNode,
} from '../webview/canvas/keyboard-navigation';
import { parseClientMessage } from '../board/protocol/messages';
import { readHotkeys, saveHotkeys } from '../host/hotkeys';

suite('Editable canvas hotkeys', () => {
  test('consolidates grouping onto G and ignores retired saved bindings', () => {
    const keys = parseHotkeys({
      ...defaultHotkeys,
      linkGroup: 'Mod+l',
      unlinkGroup: 'Mod+Shift+l',
      duplicate: 'Mod+k',
    });
    assert.deepEqual(keys, { ...defaultHotkeys, duplicate: 'Mod+k' });
    const bindings = compileHotkeys(keys);
    assert.equal(matchHotkey(bindings, 'g').action, 'toggleGroup');
    assert.deepEqual(matchHotkey(bindings, 'Mod+l'), {});
    assert.deepEqual(matchHotkey(bindings, 'Mod+Shift+l'), {});
    assert.equal(matchHotkey(bindings, 'Mod+k').action, 'duplicate');
  });

  test('resolves defaults, alternatives, disabled bindings and normalized sequences', () => {
    assert.deepEqual(parseHotkeys({}), defaultHotkeys);
    const keys = parseHotkeys({ duplicate: 'shift+mod+K, q f3', delete: '' });
    assert.equal(keys.duplicate, 'Mod+Shift+k, q F3');
    const bindings = compileHotkeys(keys);
    assert.equal(matchHotkey(bindings, 'Mod+Shift+k').action, 'duplicate');
    assert.equal(matchHotkey(bindings, 'q').prefix, 'q');
    assert.equal(matchHotkey(bindings, 'F3', 'q').action, 'duplicate');
    assert.equal(matchHotkey(bindings, 'Delete').action, undefined);
    assert.equal(matchHotkey(bindings, 'Mod+d').action, undefined);
    assert.equal(
      matchHotkey(bindings, 'ArrowRight', 'h').action,
      'sibling.right',
    );
    assert.equal(matchHotkey(bindings, 'ArrowRight').action, 'move.right');
    // A different key cancels the pending sequence and can run a normal action.
    assert.equal(matchHotkey(bindings, 'Mod+z', 'q').action, 'undo');
    const symbols = parseHotkeys({
      duplicate: 'Mod+Shift+1, Shift+Plus, Shift+Comma',
    });
    for (const key of ['!', '+', '<']) {
      const event = {
        key,
        ctrlKey: key === '!',
        metaKey: false,
        altKey: false,
        shiftKey: true,
      };
      assert.equal(
        matchHotkey(compileHotkeys(symbols), eventStroke(event)).action,
        'duplicate',
      );
    }
    for (const modifier of ['ctrlKey', 'metaKey'] as const)
      assert.equal(
        eventStroke({
          key: 'K',
          ctrlKey: false,
          metaKey: false,
          altKey: false,
          shiftKey: true,
          [modifier]: true,
        }),
        'Mod+Shift+k',
      );
  });

  test('rejects invalid and ambiguous bindings at the webview message boundary', () => {
    for (const hotkeys of [
      null,
      [],
      { surprise: 'x' },
      { toString: 'x' },
      { copy: null },
      { copy: 'Mod' },
      { copy: 'Ctrl+k' },
      { copy: 'Mod+Mod+k' },
      { copy: 'a b c' },
      { copy: 'Mod+c,' },
      { copy: 'x'.repeat(201) },
      { copy: ' '.repeat(201) },
      { duplicate: 'Mod+c' },
      { duplicate: 'h' },
      { duplicate: 'h ArrowRight' },
      { duplicate: 'Mod+c x' },
    ]) {
      assert.throws(() => parseHotkeys(hotkeys), JSON.stringify(hotkeys));
      assert.throws(() =>
        parseClientMessage({
          type: 'intent',
          revision: 1,
          operationId: randomUUID(),
          intent: { type: 'setHotkeys', hotkeys, expected: defaultHotkeys },
        }),
      );
    }
    assert.equal(
      parseClientMessage({
        type: 'intent',
        revision: 1,
        operationId: randomUUID(),
        intent: {
          type: 'setHotkeys',
          hotkeys: { duplicate: 'Mod+k' },
          expected: defaultHotkeys,
        },
      }).type,
      'intent',
    );
  });

  test('persists VS Code workspace overrides, rejects stale saves and resets defaults', async () => {
    const resource = vscode.Uri.joinPath(
      vscode.workspace.workspaceFolders![0].uri,
      'hotkeys.bordje.json',
    );
    const configuration = vscode.workspace.getConfiguration('bordje', resource);
    const original = configuration.inspect('hotkeys')?.workspaceValue;
    try {
      await configuration.update(
        'hotkeys',
        {
          duplicate: 'Mod+k',
          delete: '',
          linkGroup: 'Mod+l',
          unlinkGroup: 'Mod+Shift+l',
        },
        vscode.ConfigurationTarget.Workspace,
      );
      const expected = readHotkeys(resource);
      assert.equal(expected.duplicate, 'Mod+k');
      assert.equal(expected.delete, '');
      await saveHotkeys(resource, { ...expected, duplicate: 'F3' }, expected);
      assert.equal(readHotkeys(resource).duplicate, 'F3');
      await assert.rejects(
        saveHotkeys(resource, defaultHotkeys, expected),
        /changed in another editor/,
      );
      await saveHotkeys(resource, defaultHotkeys, readHotkeys(resource));
      assert.deepEqual(readHotkeys(resource), defaultHotkeys);
      await configuration.update(
        'hotkeys',
        { duplicate: 'Mod+c' },
        vscode.ConfigurationTarget.Workspace,
      );
      assert.deepEqual(readHotkeys(resource), defaultHotkeys);
    } finally {
      await configuration.update(
        'hotkeys',
        original,
        vscode.ConfigurationTarget.Workspace,
      );
    }
  });

  test('new navigation, connection cycling, JIKL and toolbar defaults have no conflicts', () => {
    const resolved = parseHotkeys(defaultHotkeys);
    assert.deepEqual(resolved, defaultHotkeys);
    const bindings = compileHotkeys(resolved);

    assert.equal(
      matchHotkey(bindings, 'Alt+ArrowRight').action,
      'navigate.right',
    );
    assert.equal(matchHotkey(bindings, 'l', 'n').action, 'navigate.right');
    assert.equal(matchHotkey(bindings, 'i', 'n').action, 'navigate.up');
    assert.equal(matchHotkey(bindings, 'k', 'n').action, 'navigate.down');
    assert.equal(matchHotkey(bindings, 'j', 'n').action, 'navigate.left');

    assert.equal(
      matchHotkey(bindings, 'Mod+Shift+ArrowRight').action,
      'connected.right',
    );
    assert.equal(matchHotkey(bindings, 'l', 'c').action, 'connected.right');
    assert.equal(
      matchHotkey(bindings, 'Alt+Shift+ArrowDown').action,
      'sibling.down',
    );
    assert.equal(matchHotkey(bindings, 'k', 'h').action, 'sibling.down');

    assert.equal(matchHotkey(bindings, 'r').prefix, 'r');
    assert.equal(
      matchHotkey(bindings, 'ArrowRight', 'r').action,
      'selectConnection.right',
    );
    assert.equal(
      matchHotkey(bindings, 'l', 'r').action,
      'selectConnection.right',
    );

    assert.equal(matchHotkey(bindings, 'a').prefix, 'a');
    assert.equal(matchHotkey(bindings, '1', 'a').action, 'addToolbar.1');
    assert.equal(matchHotkey(bindings, '9', 'a').action, 'addToolbar.9');
    assert.equal(matchHotkey(bindings, '0', 'a').action, 'addToolbar.10');
  });

  test('keyboard navigation prioritizes connectors, handles groups and cycles directional bundles', () => {
    const makeNode = (
      id: string,
      x: number,
      y: number,
      kind?: string,
    ): NavNode => ({
      id,
      position: { x, y },
      data: { object: { id, kind }, visual: { width: 100, height: 60 } },
    });
    const makeEdge = (
      id: string,
      source: string,
      target: string,
      sourceSide?: 'left' | 'right' | 'top' | 'bottom',
      targetSide?: 'left' | 'right' | 'top' | 'bottom',
    ): NavEdge => ({
      id,
      source,
      target,
      data: { visual: { sourceSide, targetSide } },
    });

    const a = makeNode('a', 0, 0);
    const closerUnconnected = makeNode('closer', 180, 0);
    const linkedFar = makeNode('linked', 400, 0);
    const group = makeNode('grp', 0, 200, 'group');
    const childTop = makeNode('c1', 20, 240);
    const childBottom = makeNode('c2', 20, 340);
    const nodes = [
      a,
      closerUnconnected,
      linkedFar,
      group,
      childTop,
      childBottom,
    ];
    const edges = [makeEdge('e-link', 'a', 'linked', 'right', 'left')];
    const parentById = new Map([
      ['c1', 'grp'],
      ['c2', 'grp'],
    ]);
    const childrenById = new Map([['grp', ['c1', 'c2']]]);

    assert.equal(sideFromVector(10, 2), 'right');
    assert.equal(sideFromVector(-10, 2), 'left');
    assert.equal(sideFromVector(2, -10), 'top');
    assert.equal(sideFromVector(2, 10), 'bottom');

    // Empty selection selects node closest to viewport center.
    assert.equal(
      navigateObjects(
        nodes,
        edges,
        parentById,
        childrenById,
        undefined,
        'right',
        {
          x: 50,
          y: 30,
        },
      ),
      'a',
    );
    // Connectors beat closer unconnected objects.
    assert.equal(
      navigateObjects(nodes, edges, parentById, childrenById, 'a', 'right', {
        x: 0,
        y: 0,
      }),
      'linked',
    );
    // No connector downward falls back to nearest object below.
    assert.equal(
      navigateObjects(nodes, edges, parentById, childrenById, 'a', 'bottom', {
        x: 0,
        y: 0,
      }),
      'grp',
    );
    // Moving down from a group enters its top child.
    assert.equal(
      navigateObjects(nodes, edges, parentById, childrenById, 'grp', 'bottom', {
        x: 0,
        y: 0,
      }),
      'c1',
    );
    // Moving down inside a group moves to the sibling below.
    assert.equal(
      navigateObjects(nodes, edges, parentById, childrenById, 'c1', 'bottom', {
        x: 0,
        y: 0,
      }),
      'c2',
    );
    // Moving up at the top of a group selects the group itself.
    assert.equal(
      navigateObjects(nodes, edges, parentById, childrenById, 'c1', 'top', {
        x: 0,
        y: 0,
      }),
      'grp',
    );
    // Navigating from an edge chooses the endpoint in the requested direction.
    assert.equal(navigateFromEdge(nodes, edges[0], 'right'), 'linked');
    assert.equal(navigateFromEdge(nodes, edges[0], 'left'), 'a');

    // Directional connection bundle sorts deterministically by perpendicular position.
    const tLow = makeNode('t-low', 300, 120);
    const tHigh = makeNode('t-high', 300, -100);
    const bundleNodes = [a, tLow, tHigh];
    const bundleEdges = [
      makeEdge('e-low', 'a', 't-low', 'right', 'left'),
      makeEdge('e-high', 'a', 't-high', 'right', 'left'),
    ];
    assert.deepEqual(
      directionalConnections(bundleNodes, bundleEdges, 'a', 'right'),
      ['e-high', 'e-low'],
    );
  });
});

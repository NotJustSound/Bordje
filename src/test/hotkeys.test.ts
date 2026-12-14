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
});

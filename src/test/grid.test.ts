import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { parseClientMessage } from '../board/protocol/messages';
import { readGridWidth, readUiPreferences } from '../host/editor';

suite('Canvas grid settings', () => {
  test('validates grid setting messages before updating configuration', () => {
    const message = (width: unknown) => ({
      type: 'intent',
      revision: 1,
      operationId: randomUUID(),
      intent: { type: 'setGridWidth', width },
    });
    for (const value of [0, -20, 201, 12.5, '25', null, Infinity, NaN])
      assert.throws(() => parseClientMessage(message(value)));
    for (const value of [1, 20, 25, 200])
      assert.equal(parseClientMessage(message(value)).type, 'intent');
  });

  test('validates display messages and reads persisted VS Code display preferences', async () => {
    const message = (showLegend: unknown, bundleConnections: unknown) => ({
      type: 'intent',
      revision: 1,
      operationId: randomUUID(),
      intent: { type: 'setUiPreferences', showLegend, bundleConnections },
    });
    for (const value of [undefined, null, 0, 'false', {}]) {
      assert.throws(() => parseClientMessage(message(value, true)));
      assert.throws(() => parseClientMessage(message(true, value)));
    }
    assert.equal(parseClientMessage(message(false, true)).type, 'intent');
    const resource = vscode.Uri.joinPath(
      vscode.workspace.workspaceFolders![0].uri,
      'display.bordje.json',
    );
    const config = vscode.workspace.getConfiguration('bordje', resource);
    const keys = ['showLegend', 'bundleConnections'] as const;
    const original = keys.map((key) => config.inspect(key)?.workspaceValue);
    try {
      for (const key of keys)
        await config.update(key, false, vscode.ConfigurationTarget.Workspace);
      assert.deepEqual(readUiPreferences(resource), {
        showLegend: false,
        bundleConnections: false,
      });
      for (const key of keys)
        await config.update(key, true, vscode.ConfigurationTarget.Workspace);
      assert.deepEqual(readUiPreferences(resource), {
        showLegend: true,
        bundleConnections: true,
      });
    } finally {
      for (let i = 0; i < keys.length; i++)
        await config.update(
          keys[i],
          original[i],
          vscode.ConfigurationTarget.Workspace,
        );
    }
  });

  test('reads persisted VS Code grid width and recovers invalid settings', async () => {
    const resource = vscode.Uri.joinPath(
      vscode.workspace.workspaceFolders![0].uri,
      'grid.bordje.json',
    );
    const config = vscode.workspace.getConfiguration('bordje', resource);
    const original = config.inspect('gridWidth')?.workspaceValue;
    try {
      await config.update(
        'gridWidth',
        25,
        vscode.ConfigurationTarget.Workspace,
      );
      assert.equal(readGridWidth(resource), 25);
      await config.update('gridWidth', 0, vscode.ConfigurationTarget.Workspace);
      assert.equal(readGridWidth(resource), 20);
    } finally {
      await config.update(
        'gridWidth',
        original,
        vscode.ConfigurationTarget.Workspace,
      );
    }
  });
});

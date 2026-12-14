import { extensionId } from './manifest';
import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';

suite('Bordje extension', () => {
  test('exposes its command and activates when it is executed', async () => {
    const extension = vscode.extensions.getExtension(extensionId);
    assert.ok(extension, 'VS Code should discover the extension manifest');

    await vscode.commands.executeCommand('bordje.showStatus');
    assert.equal(extension.isActive, true);

    const commands = await vscode.commands.getCommands(true);
    assert.ok(commands.includes('bordje.showStatus'));
  });
});

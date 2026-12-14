import { extensionId } from './manifest';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { defaultSyntaxColours } from '../board/rendering/colours';
import { createBoard, serializeBoard } from '../board/model';
import { BoardEditor } from '../host/editor';
import { loadSyntaxTheme, resolveSyntaxColours } from '../host/syntax-colours';
import type { HostMessage } from '../board/protocol/messages';

suite('Syntax colour palette', () => {
  let directory: string;
  const uri = (file: string) => vscode.Uri.file(path.join(directory, file));
  setup(async () => {
    const workspace = vscode.workspace.workspaceFolders?.[0];
    assert.ok(workspace);
    directory = await fs.mkdtemp(path.join(workspace.uri.fsPath, 'syntax-'));
  });
  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await fs.rm(directory, { recursive: true, force: true });
  });

  test('the eight roles resolve to actual Dark+ and Light+ token colours', async () => {
    const extension = vscode.extensions.getExtension('vscode.theme-defaults');
    assert.ok(extension);
    for (const [file, light] of [
      ['dark_plus.json', false],
      ['light_plus.json', true],
    ] as const) {
      const theme = await loadSyntaxTheme(
        vscode.Uri.joinPath(extension.extensionUri, 'themes', file),
      );
      assert.deepEqual(
        resolveSyntaxColours(theme, file, light, undefined, undefined),
        defaultSyntaxColours(light),
      );
    }
  });

  test('JSONC inheritance, scoped overrides, specificity and semantic rules preserve related shades', async () => {
    await fs.writeFile(
      uri('base.json').fsPath,
      `{
      // Theme files can contain comments and trailing commas.
      "semanticHighlighting": true,
      "tokenColors": [
        { "scope": "entity.name.function", "settings": { "foreground": "#112233" } },
        { "scope": ["variable", "entity.name.variable"], "settings": { "foreground": "#456" } },
        { "scope": "variable.other.constant", "settings": { "foreground": "#778899" } },
        { "scope": "keyword - keyword.operator", "settings": { "foreground": "#aabbcc" } },
        { "scope": "comment", "settings": { "foreground": "#123456" } },
      ],
      "semanticTokenColors": { "function": "#abcdef", "variable.readonly": "#fedcba" },
    }`,
    );
    await fs.writeFile(
      uri('theme.json').fsPath,
      JSON.stringify({
        include: './base.json',
        tokenColors: [
          {
            scope: 'entity.name.function',
            settings: { foreground: '#234567' },
          },
        ],
      }),
    );
    const theme = await loadSyntaxTheme(uri('theme.json'));
    const tokens = {
      comments: '#abc',
      textMateRules: [
        { scope: 'entity.name.function', settings: { foreground: '#345678' } },
      ],
      '[Other]': { comments: '#ff0000' },
      '[Sample*][Unused]': { comments: '#56789a', functions: '#456789' },
    };
    const semantic = {
      enabled: true,
      rules: {
        function: '#aabbcc',
        'variable.readonly': '#abc123',
        '*.readonly': '#fff000',
        'function:java': '#ff0000',
      },
      '[Sample]': { rules: { function: { foreground: '#defabc' } } },
    };
    const colours = resolveSyntaxColours(
      theme,
      'Sample',
      false,
      tokens,
      semantic,
    );
    assert.equal(colours.function, '#defabc');
    assert.equal(colours.variable, '#445566');
    assert.equal(colours.constant, '#abc123');
    assert.equal(colours.comment, '#56789a');
    assert.equal(colours.keyword, '#aabbcc');
    const disabled = resolveSyntaxColours(
      theme,
      'Sample',
      false,
      tokens,
      semantic,
      false,
    );
    assert.equal(disabled.function, '#456789');
    assert.equal(disabled.constant, '#778899');
    const styleOnly = resolveSyntaxColours(
      theme,
      'Other',
      false,
      {
        textMateRules: [
          { scope: 'entity.name.function', settings: { fontStyle: 'italic' } },
        ],
      },
      { enabled: false },
    );
    assert.equal(styleOnly.function, '#234567');
  });

  test('legacy tmTheme files work directly and through tokenColors paths', async () => {
    await fs.writeFile(
      uri('legacy.tmTheme').fsPath,
      `<?xml version="1.0"?>
      <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
      <plist version="1.0"><dict><key>settings</key><array>
        <dict><key>settings</key><dict><key>foreground</key><string>#333333</string></dict></dict>
        <dict><key>name</key><string>Functions &amp; methods</string><key>scope</key><string>entity.name.function</string>
          <key>settings</key><dict><key>foreground</key><string>#aabbcc</string></dict></dict>
        <dict><key>scope</key><string>string</string><key>settings</key><dict><key>foreground</key><string>#ddee00</string></dict></dict>
      </array></dict></plist>`,
    );
    await fs.writeFile(
      uri('linked.json').fsPath,
      JSON.stringify({ tokenColors: './legacy.tmTheme' }),
    );
    for (const file of ['legacy.tmTheme', 'linked.json']) {
      const colours = resolveSyntaxColours(
        await loadSyntaxTheme(uri(file)),
        'Legacy',
        false,
        undefined,
        undefined,
      );
      assert.equal(colours.function, '#aabbcc');
      assert.equal(colours.string, '#ddee00');
      assert.equal(colours.variable, '#333333');
    }
  });

  test('invalid themes and include cycles fail without hanging', async () => {
    for (const [file, text] of [
      ['invalid.json', '{oops'],
      ['invalid.tmTheme', '<plist><array>'],
    ] as const) {
      await fs.writeFile(uri(file).fsPath, text);
      await assert.rejects(loadSyntaxTheme(uri(file)));
    }
    await fs.writeFile(uri('a.json').fsPath, '{"include":"b.json"}');
    await fs.writeFile(uri('b.json').fsPath, '{"include":"a.json"}');
    await assert.rejects(
      loadSyntaxTheme(uri('a.json')),
      /Circular theme include/,
    );
    assert.deepEqual(
      resolveSyntaxColours(
        { rules: [], semantic: [], semanticHighlighting: false },
        'Missing',
        true,
        undefined,
        undefined,
      ),
      defaultSyntaxColours(true),
    );
  });

  test('the real webview host refreshes syntax colours when the theme and editor overrides change', async () => {
    const workbench = vscode.workspace.getConfiguration('workbench');
    const editorConfig = vscode.workspace.getConfiguration('editor');
    const originalTheme =
      workbench.inspect<string>('colorTheme')?.workspaceValue;
    const originalTokens = editorConfig.inspect(
      'tokenColorCustomizations',
    )?.workspaceValue;
    const originalSemantic = editorConfig.inspect(
      'semanticTokenColorCustomizations',
    )?.workspaceValue;
    const originalEnabled = editorConfig.inspect(
      'semanticHighlighting.enabled',
    )?.workspaceValue;
    const source = serializeBoard(
      createBoard(randomUUID(), 'Theme integration'),
    );
    await fs.writeFile(uri('Palette.bordje.json').fsPath, source);
    const document = await vscode.workspace.openTextDocument(
      uri('Palette.bordje.json'),
    );
    const editor = new BoardEditor(
      vscode.extensions.getExtension(extensionId)!.extensionUri,
      uri('storage'),
    );
    const panel = vscode.window.createWebviewPanel(
      'syntax-test',
      'Syntax palette',
      vscode.ViewColumn.One,
      { enableScripts: true },
    );
    const messages: HostMessage[] = [];
    const send = panel.webview.postMessage.bind(panel.webview);
    panel.webview.postMessage = (message: HostMessage) => {
      messages.push(message);
      return send(message);
    };
    const waitForFunction = async (colour: string) => {
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        const last = messages
          .filter((message) => message.type === 'syntaxColours')
          .at(-1);
        if (last?.type === 'syntaxColours' && last.colours.function === colour)
          return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.fail(
        `No syntax palette with Function ${colour}: ${JSON.stringify(messages)}`,
      );
    };
    try {
      await editorConfig.update(
        'tokenColorCustomizations',
        {},
        vscode.ConfigurationTarget.Workspace,
      );
      await editorConfig.update(
        'semanticTokenColorCustomizations',
        {},
        vscode.ConfigurationTarget.Workspace,
      );
      await editorConfig.update(
        'semanticHighlighting.enabled',
        'configuredByTheme',
        vscode.ConfigurationTarget.Workspace,
      );
      await workbench.update(
        'colorTheme',
        'Default Dark+',
        vscode.ConfigurationTarget.Workspace,
      );
      editor.resolveCustomTextEditor(document, panel);
      panel.webview.html =
        '<html><body><script>acquireVsCodeApi().postMessage({type:"ready"});</script></body></html>';
      await waitForFunction('#dcdcaa');
      await workbench.update(
        'colorTheme',
        'Monokai',
        vscode.ConfigurationTarget.Workspace,
      );
      await waitForFunction('#a6e22e');
      await workbench.update(
        'colorTheme',
        'Default Light+',
        vscode.ConfigurationTarget.Workspace,
      );
      await waitForFunction('#795e26');
      await editorConfig.update(
        'tokenColorCustomizations',
        { functions: '#123456' },
        vscode.ConfigurationTarget.Workspace,
      );
      await waitForFunction('#123456');
      await editorConfig.update(
        'semanticTokenColorCustomizations',
        { enabled: true, rules: { function: '#654321' } },
        vscode.ConfigurationTarget.Workspace,
      );
      await waitForFunction('#654321');
      assert.equal(document.getText(), source);
    } finally {
      panel.dispose();
      editor.dispose();
      await workbench.update(
        'colorTheme',
        originalTheme,
        vscode.ConfigurationTarget.Workspace,
      );
      await editorConfig.update(
        'tokenColorCustomizations',
        originalTokens,
        vscode.ConfigurationTarget.Workspace,
      );
      await editorConfig.update(
        'semanticTokenColorCustomizations',
        originalSemantic,
        vscode.ConfigurationTarget.Workspace,
      );
      await editorConfig.update(
        'semanticHighlighting.enabled',
        originalEnabled,
        vscode.ConfigurationTarget.Workspace,
      );
    }
  });
});

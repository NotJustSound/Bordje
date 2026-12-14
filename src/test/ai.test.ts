import { extensionId } from './manifest';
import { createBoard, serializeBoard } from '../board/model';
import { randomUUID } from 'node:crypto';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { parseCatalog } from '../board/legend/types';
import { shapes } from '../board/rendering/shapes';
import { catalogInputSchema, replaceLegend } from '../board/legend/edits';
import { buildAiEdit } from '../board/ai/ai-edits';
import {
  aiTargets,
  aiSkillNames,
  createTypesPrompt,
  installAiSkill,
  installAiSkills,
} from '../host/ai/ai';
import { WorkspaceFiles } from '../host/files';

suite('Bordje AI instructions', () => {
  let root: string;
  let files: WorkspaceFiles;
  let extensionUri: vscode.Uri;
  setup(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'bordje-ai-'));
    files = new WorkspaceFiles(root);
    extensionUri = vscode.extensions.getExtension(extensionId)!.extensionUri;
  });
  teardown(async () => {
    for (const document of vscode.workspace.textDocuments) {
      if (document.uri.fsPath.startsWith(root) && document.isDirty) {
        await vscode.window.showTextDocument(document);
        await vscode.commands.executeCommand(
          'workbench.action.revertAndCloseActiveEditor',
        );
      }
    }
    await fs.rm(root, { recursive: true, force: true });
  });
  test('installs a complete skill for each tool and replaces an existing installation', async () => {
    for (const target of aiTargets) {
      const entry = await installAiSkill(extensionUri, files, target);
      const skill = await fs.readFile(await files.requireFile(entry), 'utf8');
      assert.ok(skill.includes('name: bordje-create-types'));
      const base = path.dirname(path.join(root, entry));
      const schema = JSON.parse(
        await fs.readFile(
          path.join(base, 'references/bordje-types.schema.json'),
          'utf8',
        ),
      ) as unknown;
      const canonical = JSON.parse(
        Buffer.from(
          await vscode.workspace.fs.readFile(
            vscode.Uri.joinPath(
              extensionUri,
              'schemas/bordje-types.schema.json',
            ),
          ),
        ).toString('utf8'),
      ) as unknown;
      assert.deepEqual(schema, canonical);
      const format = await fs.readFile(
        path.join(base, 'references/format.md'),
        'utf8',
      );
      const example = /```json\n([\s\S]*?)\n```/.exec(format);
      assert.ok(example);
      const catalog = parseCatalog(example[1]);
      assert.deepEqual(catalogInputSchema.parse(catalog), catalog);
      const board = createBoard(randomUUID(), 'Example');
      const withLegend = replaceLegend(
        board,
        { schemaVersion: 1, types: [] },
        catalog,
      ).board;
      const added = buildAiEdit(
        withLegend,
        catalog,
        {
          boardHandle: 'example',
          revision: 1,
          legendRevision: 'example',
          explanation: 'Use the documented type',
          edits: [
            {
              type: 'addObject',
              id: 'step',
              typeId: catalog.types[0].id,
              text: 'An action with enough text to wrap across several lines in a compact workflow column.',
            },
          ],
        },
        randomUUID,
      );
      const visual = added.candidate.layout.objects[added.created.step];
      assert.equal(visual.width, catalog.types[0].style.width);
      assert.equal(visual.widthMode, undefined);
      assert.equal(visual.heightMode, undefined);
      assert.ok(visual.height > catalog.types[0].style.height);
      const restyled = structuredClone(catalog);
      restyled.types[0].style.fill = 'type40';
      restyled.types[0].style.width = 400;
      restyled.types[0].style.widthMode = 'auto';
      restyled.types[0].style.heightMode = 'fixed';
      const replaced = replaceLegend(added.candidate, catalog, restyled).board;
      assert.equal(
        replaced.layout.objects[added.created.step].height,
        restyled.types[0].style.height,
      );
      assert.equal(
        replaced.layout.objects[added.created.step].widthMode,
        undefined,
      );
      assert.ok(
        replaced.layout.objects[added.created.step].width > visual.width,
      );
      await fs.writeFile(path.join(root, entry), 'user instructions');
      await fs.writeFile(path.join(base, 'retired-resource.md'), 'obsolete');
      await installAiSkill(extensionUri, files, target);
      assert.equal(await fs.readFile(path.join(root, entry), 'utf8'), skill);
      await assert.rejects(fs.stat(path.join(base, 'retired-resource.md')), {
        code: 'ENOENT',
      });
    }
  });
  test('setup installs complete skills and conditional references for each tool and replaces customized folders', async () => {
    for (const target of aiTargets) {
      const result = await installAiSkills(extensionUri, files, target);
      assert.equal(result.installed.length, aiSkillNames.length);
      for (const name of aiSkillNames) {
        const base = `${target.directory}/${name}`;
        const skill = await fs.readFile(
          await files.requireFile(`${base}/SKILL.md`),
          'utf8',
        );
        for (const match of skill.matchAll(/\]\((references\/[^)]+)\)/g)) {
          const copied = await fs.readFile(
            await files.requireFile(`${base}/${match[1]}`),
          );
          const source = `skills/${name}/${match[1]}`;
          const canonical = await vscode.workspace.fs.readFile(
            vscode.Uri.joinPath(extensionUri, source),
          );
          assert.deepEqual(copied, Buffer.from(canonical));
        }
      }
      await assert.rejects(
        files.requireFile(
          `${target.directory}/bordje-edit-board/references/workflow.md`,
        ),
      );
      for (const installed of result.installed)
        await fs.writeFile(path.join(root, installed), 'custom instructions');
      const again = await installAiSkills(extensionUri, files, target);
      assert.deepEqual(again.installed, result.installed);
      for (const installed of again.installed)
        assert.notEqual(
          await fs.readFile(path.join(root, installed), 'utf8'),
          'custom instructions',
        );
    }
    assert.equal(
      (await fs.readdir(root)).some(
        (name) => name.endsWith('.bordje.json') || name === 'bordje.types.json',
      ),
      false,
    );
  });
  test('setup adds the board skill alongside an existing type skill', async () => {
    const target = aiTargets[0];
    const original = await installAiSkill(extensionUri, files, target);
    await fs.writeFile(path.join(root, original), 'existing type instructions');
    const result = await installAiSkills(extensionUri, files, target);
    assert.deepEqual(result.installed, [
      original,
      `${target.directory}/bordje-edit-board/SKILL.md`,
      `${target.directory}/bordje-connect/SKILL.md`,
    ]);
    assert.notEqual(
      await fs.readFile(path.join(root, original), 'utf8'),
      'existing type instructions',
    );
  });
  test('Continue setup installs a rule with working skill paths and refreshes its existing rule', async () => {
    const target = aiTargets.find((target) => target.label === 'Continue')!;
    const rulePath = '.continue/rules/bordje.md';
    const result = await installAiSkills(extensionUri, files, target);
    assert.deepEqual(result.installedRules, [rulePath]);
    const rule = await fs.readFile(await files.requireFile(rulePath), 'utf8');
    assert.ok(rule.startsWith('---\nname: Bordje skills\n'));
    assert.ok(rule.includes('alwaysApply: true'));
    for (const installed of result.installed) {
      assert.ok(rule.includes(installed));
      await files.requireFile(installed);
    }
    await fs.writeFile(path.join(root, rulePath), 'custom Continue rule');
    await fs.rm(path.join(root, target.directory, 'bordje-edit-board'), {
      recursive: true,
    });
    const again = await installAiSkills(extensionUri, files, target);
    assert.deepEqual(again.installedRules, [rulePath]);
    assert.equal(again.installed.length, aiSkillNames.length);
    assert.equal(await fs.readFile(path.join(root, rulePath), 'utf8'), rule);
  });
  test('Continue setup rejects escaping rule symlinks', async function () {
    if (process.platform === 'win32') this.skip();
    const outside = await fs.mkdtemp(
      path.join(os.tmpdir(), 'bordje-continue-outside-'),
    );
    try {
      await fs.mkdir(path.join(root, '.continue'));
      await fs.symlink(outside, path.join(root, '.continue/rules'));
      const target = aiTargets.find((target) => target.label === 'Continue')!;
      await assert.rejects(
        installAiSkills(extensionUri, files, target),
        /outside/,
      );
      assert.deepEqual(await fs.readdir(outside), []);
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });
  test('copied context contains the runtime shape enum and current unsaved catalog', async () => {
    await files.create('bordje.types.json', '{"schemaVersion":1,"types":[]}');
    const document = await vscode.workspace.openTextDocument(
      vscode.Uri.file(path.join(root, 'bordje.types.json')),
    );
    const catalog = {
      schemaVersion: 1,
      types: [
        {
          id: 'unsaved',
          name: 'Unsaved type',
          group: 'Operations',
          description: '',
          style: { shape: 'rounded', fill: '#283749', width: 220, height: 120 },
        },
      ],
    };
    const edit = new vscode.WorkspaceEdit();
    edit.replace(
      document.uri,
      new vscode.Range(
        document.positionAt(0),
        document.positionAt(document.getText().length),
      ),
      JSON.stringify(catalog),
    );
    assert.ok(await vscode.workspace.applyEdit(edit));
    assert.ok(document.isDirty);
    const prompt = await createTypesPrompt(extensionUri, files);
    assert.ok(prompt.includes(document.getText()));
    assert.ok(
      prompt.includes(
        'using Legend groups for related families where appropriate',
      ),
    );
    assert.ok(prompt.includes('"group"'));
    for (const shape of shapes) assert.ok(prompt.includes(`"${shape}"`));
    assert.equal(
      await fs.readFile(path.join(root, 'bordje.types.json'), 'utf8'),
      '{"schemaVersion":1,"types":[]}',
    );
  });
  test('works without a catalog and rejects malformed existing JSON', async () => {
    assert.ok(
      (await createTypesPrompt(extensionUri, files)).includes('"types":[]'),
    );
    assert.ok((await createTypesPrompt(extensionUri)).includes('Request:'));
    await files.create('bordje.types.json', 'malformed');
    await assert.rejects(createTypesPrompt(extensionUri, files));
    assert.equal(
      await fs.readFile(path.join(root, 'bordje.types.json'), 'utf8'),
      'malformed',
    );
  });
  test('rejects instruction installation and catalog reads through escaping symlinks', async function () {
    if (process.platform === 'win32') this.skip();
    const outside = await fs.mkdtemp(
      path.join(os.tmpdir(), 'bordje-ai-outside-'),
    );
    try {
      await fs.symlink(outside, path.join(root, '.agents'));
      await assert.rejects(
        installAiSkill(extensionUri, files, aiTargets[0]),
        /outside/,
      );
      await assert.rejects(
        installAiSkills(extensionUri, files, aiTargets[0]),
        /outside/,
      );
      await fs.writeFile(
        path.join(outside, 'catalog.json'),
        '{"schemaVersion":1,"types":[]}',
      );
      await fs.symlink(
        path.join(outside, 'catalog.json'),
        path.join(root, 'bordje.types.json'),
      );
      await assert.rejects(createTypesPrompt(extensionUri, files), /outside/);
      assert.deepEqual((await fs.readdir(outside)).sort(), ['catalog.json']);
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });
  test('registers the unified AI setup and prompt commands in the real extension host', async () => {
    await vscode.extensions.getExtension(extensionId)!.activate();
    const commands = await vscode.commands.getCommands(true);
    assert.ok(commands.includes('bordje.setupAiTools'));
    assert.ok(commands.includes('bordje.copyCreateTypesPrompt'));
    assert.deepEqual(
      commands.filter((command) => command.startsWith('bordje.setup')),
      ['bordje.setupAiTools'],
    );
    const boardUri = vscode.Uri.joinPath(
      vscode.workspace.workspaceFolders![0].uri,
      `command-${randomUUID()}.bordje.json`,
    );
    await fs.writeFile(
      boardUri.fsPath,
      serializeBoard(createBoard(randomUUID(), 'Command test')),
    );
    await vscode.window.showTextDocument(
      await vscode.workspace.openTextDocument(boardUri),
    );
    const previous = await vscode.env.clipboard.readText();
    try {
      await vscode.commands.executeCommand('bordje.copyCreateTypesPrompt');
      const prompt = await vscode.env.clipboard.readText();
      assert.ok(prompt.includes('Request:'));
      assert.ok(prompt.includes('JSON schema:'));
    } finally {
      await vscode.env.clipboard.writeText(previous);
      await vscode.commands.executeCommand(
        'workbench.action.closeActiveEditor',
      );
      await fs.rm(boardUri.fsPath, { force: true });
    }
  });
});

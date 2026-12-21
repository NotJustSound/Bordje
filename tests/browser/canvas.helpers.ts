import { defaultHotkeys, type Hotkeys } from '../../src/board/protocol/hotkeys';
import {
  copySelection,
  pasteSelection,
} from '../../src/board/editing/clipboard';
import { selectionOperations } from '../../src/board/editing/multi-edit';
import {
  assignGroupTypeSelection,
  editTemplate,
  placeTemplate,
} from '../../src/board/legend/templates';
import { buildAiEdit, type AiEdit } from '../../src/board/ai/ai-edits';
import {
  convertLegendType,
  createLegendType,
} from '../../src/board/legend/instances';
import { cleanLayout } from '../../src/board/layout/commands';
import {
  emptyCatalog,
  editTypes,
  refreshTypeLayouts,
  saveObjectType,
  createObjectType,
  setObjectTypeLabel,
  saveObjectLabel,
  resolveVisual,
  typedLayout,
  type LegendState,
} from '../../src/board/legend/types';
import { expect, type Page, type Locator } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  applyOperation,
  createBoard,
  defaultVisual,
  allObjects,
  type Operation,
  type Board,
} from '../../src/board/model';
import {
  parseClientMessage,
  type HostMessage,
} from '../../src/board/protocol/messages';

export function connectorControls(page: Page, id: string) {
  return page.locator(`[data-connection-controls="${id}"]`);
}

export async function commitField(field: Locator, value: string) {
  await field.fill(value);
  await field.press('Enter');
}

export async function newLegendType(page: Page, name: string) {
  await page.getByRole('button', { name: 'New type', exact: true }).click();
  await page
    .getByRole('button', { name: 'Add New Type', exact: true })
    .dblclick();
  await commitField(page.getByLabel('Type name', { exact: true }), name);
  await expect(
    page.getByRole('button', { name: 'Add ' + name, exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('Type name', { exact: true })).toBeEnabled();
}

export async function saveGroupType(page: Page, name?: string) {
  const toolbar = page.getByRole('toolbar', {
    name: 'Group toolbar',
    exact: true,
  });
  if (name) await toolbar.getByLabel('Type label', { exact: true }).fill(name);
  await toolbar.getByRole('button', { name: 'Save type', exact: true }).click();
}

export async function setCustomColour(page: Page, value: string) {
  if (!(await page.getByLabel('Custom colour picker').count())) {
    await page
      .getByRole('button', {
        name: /^(Type colour|Object colour|Colour)( \(Mixed\))?$/i,
      })
      .first()
      .click();
  }
  await page
    .locator('input[aria-label="Custom colour picker"]')
    .evaluate((element, next) => {
      const input = element as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      setter?.call(input, next);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
}

export async function fixture(
  page: Page,
  empty = false,
  initialBoard?: Board,
  viewport?: { x: number; y: number; zoom: number },
) {
  const data = randomUUID(),
    system = randomUUID();
  let board = initialBoard ?? createBoard(randomUUID(), 'Movement system');
  if (!empty) {
    // Saved routes and gesture coordinates assume these bounds.
    const size = { width: 200, height: 120 };
    board = applyOperation(board, {
      type: 'addObject',
      node: { id: data, text: 'Player data', objectType: 'Data' },
      visual: { ...defaultVisual({ x: 80, y: 150 }, 'cylinder'), ...size },
    });
    board = applyOperation(board, {
      type: 'addObject',
      node: { id: system, text: 'Movement system', objectType: 'System' },
      visual: { ...defaultVisual({ x: 500, y: 150 }), ...size },
    });
  }
  let clipboard: Board | undefined;
  let pasteCount = 0;
  let gridWidth = 20;
  let hotkeys: Hotkeys = { ...defaultHotkeys };
  let uiPreferences = { showLegend: true, bundleConnections: true };
  let proposal: AiEdit | undefined;
  let legend: LegendState = {
    catalog: board.legend ?? emptyCatalog(),
    revision: board.legend ? randomUUID() : 'missing',
  };
  let revision = 1,
    rejectNext = false;
  const undo: { board: Board; legend: LegendState }[] = [],
    redo: { board: Board; legend: LegendState }[] = [],
    messages: unknown[] = [];
  const post = (message: HostMessage) =>
    page.evaluate(
      (data) => window.dispatchEvent(new MessageEvent('message', { data })),
      message,
    );
  const state = async () => {
    refreshTypeLayouts(board, legend.catalog);
    await post({
      type: 'state',
      revision,
      board,
      missing: [],
      gridWidth,
      hotkeys,
      uiPreferences,
      legend,
    });
    await post({
      type: 'aiEdit',
      edit: proposal
        ? {
            id: proposal.id,
            status: 'applied',
            explanation: proposal.explanation,
            changes: proposal.changes,
            resultingRevision: proposal.resultingRevision!,
          }
        : undefined,
    });
  };
  await page.exposeFunction('hostMessage', async (value: unknown) => {
    messages.push(value);
    const m = parseClientMessage(value);
    if (m.type === 'ready') {
      await state();
      return;
    }
    if (m.type === 'dismissAiEdit') {
      if (proposal?.id === m.editId) proposal = undefined;
      await state();
      return;
    }
    if (
      m.type === 'undo' ||
      m.type === 'redo' ||
      (m.type === 'intent' && m.intent.type === 'undoAiEdit')
    ) {
      if (
        m.type === 'intent' &&
        (proposal?.resultingRevision !== revision || m.revision !== revision)
      ) {
        await post({
          type: 'result',
          operationId: m.operationId,
          error: 'AI edit is no longer latest',
        });
        return;
      }
      const from = m.type !== 'redo' ? undo : redo,
        to = m.type !== 'redo' ? redo : undo;
      const previous = from.pop();
      if (previous) {
        to.push({ board, legend });
        board = previous.board;
        legend = previous.legend;
        revision++;
        proposal = undefined;
        await state();
      }
      if (m.type === 'intent')
        await post({ type: 'result', operationId: m.operationId });
      return;
    }
    if (m.type !== 'intent') return;
    if (rejectNext || m.revision !== revision) {
      rejectNext = false;
      revision++;
      await state();
      await post({
        type: 'result',
        operationId: m.operationId,
        error: 'The board changed while you were editing. Please try again.',
      });
      return;
    }
    if (
      m.intent.type === 'createObjectType' ||
      m.intent.type === 'setObjectTypeLabel' ||
      m.intent.type === 'saveObjectLabel'
    ) {
      const intent = m.intent;
      try {
        if (intent.legendRevision !== legend.revision)
          throw new Error('The project legend changed.');
        const next =
          intent.type === 'setObjectTypeLabel'
            ? setObjectTypeLabel(board, legend.catalog, intent.id, intent.label)
            : intent.type === 'saveObjectLabel'
              ? saveObjectLabel(
                  board,
                  legend.catalog,
                  intent.id,
                  intent.label,
                  randomUUID,
                )
              : createObjectType(
                  board,
                  legend.catalog,
                  intent.id,
                  'name' in intent ? intent.name : intent.label,
                  randomUUID,
                );
        undo.push({ board, legend });
        redo.length = 0;
        const embedded = board.legend;
        board = next;
        legend = {
          catalog: board.legend ?? legend.catalog,
          revision: crypto.randomUUID(),
        };
        revision++;
        if (embedded === undefined) delete board.legend;
        else board.legend = embedded;
        await state();
        await post({ type: 'result', operationId: m.operationId });
      } catch (error) {
        await post({
          type: 'result',
          operationId: m.operationId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }
    if (
      m.intent.type === 'saveType' ||
      m.intent.type === 'saveObjectType' ||
      m.intent.type === 'removeLegendEntries'
    ) {
      if (m.intent.legendRevision !== legend.revision) {
        await post({
          type: 'result',
          operationId: m.operationId,
          error: 'The project legend changed.',
        });
        return;
      }
      const intent = m.intent;
      undo.push({ board, legend });
      redo.length = 0;
      const embedded = board.legend;
      board =
        intent.type === 'saveObjectType'
          ? saveObjectType(board, legend.catalog, intent.id)
          : editTypes(
              board,
              legend.catalog,
              intent.type === 'saveType'
                ? {
                    type: intent.definition,
                    previousTypeId: intent.previousTypeId,
                  }
                : { removeEntries: intent.entries },
            );
      legend = {
        catalog: board.legend ?? legend.catalog,
        revision: crypto.randomUUID(),
      };
      if (embedded === undefined) delete board.legend;
      revision++;
      await state();
      await post({ type: 'result', operationId: m.operationId });
      return;
    }
    if (
      m.intent.type === 'organizeLegend' ||
      m.intent.type === 'createLegendType' ||
      m.intent.type === 'convertLegendType'
    ) {
      const intent = m.intent;
      undo.push({ board, legend });
      redo.length = 0;
      board =
        intent.type === 'organizeLegend'
          ? { ...board, legendOrder: intent.rows }
          : intent.type === 'createLegendType'
            ? createLegendType(
                board,
                legend.catalog,
                intent.sourceId,
                randomUUID,
              )
            : convertLegendType(
                board,
                legend.catalog,
                intent.entry,
                intent.shape,
                randomUUID,
              );
      if (intent.type !== 'organizeLegend')
        legend = {
          catalog: board.legend ?? legend.catalog,
          revision: crypto.randomUUID(),
        };
      revision++;
      await state();
      await post({ type: 'result', operationId: m.operationId });
      return;
    }
    if (m.intent.type === 'setLegendVisibility') {
      uiPreferences = { ...uiPreferences, showLegend: m.intent.visible };
      await state();
      await post({ type: 'result', operationId: m.operationId });
      return;
    }
    if (m.intent.type === 'setUiPreferences') {
      uiPreferences = {
        showLegend: m.intent.showLegend,
        bundleConnections: m.intent.bundleConnections,
      };
      await state();
      await post({ type: 'result', operationId: m.operationId });
      return;
    }
    if (m.intent.type === 'setHotkeys') {
      hotkeys = m.intent.hotkeys;
      await state();
      await post({ type: 'result', operationId: m.operationId });
      return;
    }
    if (m.intent.type === 'setGridWidth') {
      gridWidth = m.intent.width;
      await state();
      await post({ type: 'result', operationId: m.operationId });
      return;
    }
    if (m.intent.type === 'copyContext') {
      clipboard = copySelection(board, legend.catalog, m.intent.ids);
      pasteCount = 0;
    }
    if (m.intent.type === 'pasteContext') {
      if (!clipboard) {
        await post({
          type: 'result',
          operationId: m.operationId,
          error: 'Copy a Bordje selection first.',
        });
        return;
      }
      undo.push({ board, legend });
      redo.length = 0;
      pasteCount++;
      const result = pasteSelection(
        board,
        legend.catalog,
        clipboard,
        { x: 32 * pasteCount, y: 32 * pasteCount },
        randomUUID,
      );
      board = result.board;
      revision++;
      await state();
      await post({
        type: 'result',
        operationId: m.operationId,
        selectionIds: result.ids,
      });
      return;
    }
    if (m.intent.type === 'copyContext') {
      await post({ type: 'result', operationId: m.operationId });
      return;
    }
    if (m.intent.type !== 'openFile') {
      undo.push({ board, legend });
      redo.length = 0;
    }
    let focusId: string | undefined;
    if (m.intent.type === 'placeTemplate') {
      const result = placeTemplate(
        board,
        m.intent.templateId,
        m.intent.position,
        randomUUID,
      );
      board = result.board;
      focusId = result.rootId;
    } else if (
      [
        'createTemplate',
        'assignTemplate',
        'saveTemplate',
        'renameTemplate',
        'updateTemplate',
        'deleteTemplate',
        'detachTemplate',
      ].includes(m.intent.type)
    ) {
      board = editTemplate(
        board,
        legend.catalog,
        m.intent as import('../../src/board/legend/templates').TemplateEdit,
        randomUUID,
      );
    } else if (m.intent.type === 'addTypedObject') {
      const intent = m.intent;
      const type = legend.catalog.types.find(
        (type) => type.id === intent.typeId,
      )!;
      focusId = randomUUID();
      board = applyOperation(board, {
        type: 'addObject',
        node: {
          id: focusId,
          text: '',
          typeId: type.id,
          ...(type.style.shape === 'group' ? { kind: 'group' as const } : {}),
        },
        visual: {
          ...intent.position,
          width: type.style.width,
          height: type.style.height,
          widthOverride: false,
          heightOverride: false,
        },
      });
    } else if (m.intent.type === 'editSelection') {
      board =
        m.intent.edit.type === 'assignGroupType'
          ? assignGroupTypeSelection(
              board,
              m.intent.ids,
              m.intent.edit.templateId,
            )
          : selectionOperations(
              board,
              legend.catalog,
              m.intent.ids,
              m.intent.edit,
            ).reduce(
              (current, operation) => applyOperation(current, operation),
              board,
            );
    } else if (m.intent.type === 'assignType') {
      const intent = m.intent;
      const node = allObjects(board).find((node) => node.id === intent.id)!;
      const layout = board.layout.objects[node.id];
      board = applyOperation(board, {
        type: 'setType',
        id: node.id,
        typeId: intent.typeId,
        ...(legend.catalog.types.find((type) => type.id === intent.typeId)
          ?.style.shape === 'group'
          ? { kind: 'group' as const }
          : {}),
        visual: intent.typeId
          ? typedLayout({
              ...layout,
              widthOverride:
                layout.width !==
                legend.catalog.types.find((type) => type.id === intent.typeId)!
                  .style.width,
              heightOverride:
                layout.height !==
                legend.catalog.types.find((type) => type.id === intent.typeId)!
                  .style.height,
            })
          : resolveVisual(node, layout, legend.catalog),
      });
    } else if (m.intent.type === 'renameBoard') {
      board = { ...board, name: m.intent.name };
    } else if (m.intent.type === 'cleanLayout') {
      board = await cleanLayout(board, m.intent);
    } else if (m.intent.type === 'operation') {
      board = applyOperation(board, m.intent.operation);
      if (m.intent.operation.type === 'createGroup')
        focusId = m.intent.operation.groupId;
    } else if (m.intent.type === 'linkFile')
      for (const id of m.intent.ids)
        board = applyOperation(board, {
          type: 'setFile',
          id,
          file: 'src/player.ts',
        });
    else if (m.intent.type === 'unlinkFile')
      board = applyOperation(board, { type: 'setFile', id: m.intent.id });
    else if (m.intent.type === 'dropFiles')
      for (const [i, uri] of [...new Set(m.intent.uris)].entries()) {
        const file = decodeURIComponent(new URL(uri).pathname).replace(
          '/workspace/',
          '',
        );
        board = applyOperation(board, {
          type: 'addObject',
          node: { id: randomUUID(), text: file.split('/').at(-1)!, file },
          visual: defaultVisual({
            x: m.intent.position.x + i * 240,
            y: m.intent.position.y,
          }),
        });
      }
    revision++;
    await state();
    await post({ type: 'result', operationId: m.operationId, focusId });
  });
  await page.addInitScript((viewport) => {
    let state: unknown = { viewport };
    Object.assign(window, {
      acquireVsCodeApi: () => ({
        postMessage: (value: unknown) => {
          void (
            window as unknown as { hostMessage(value: unknown): Promise<void> }
          ).hostMessage(value);
        },
        getState: () => state,
        setState: (value: unknown) => {
          state = value;
        },
      }),
    });
  }, viewport);
  await page.route('http://localhost:4173/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/webview.js' || pathname === '/webview.css')
      await route.fulfill({
        body: await readFile(`dist${pathname}`),
        contentType: pathname.endsWith('.js')
          ? 'application/javascript'
          : 'text/css',
      });
    else
      await route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html><head><style>body { padding: 0 20px; }</style><link rel="stylesheet" href="/webview.css"></head><body><div id="root"></div><script src="/webview.js"></script></body></html>',
      });
  });
  await page.goto('http://localhost:4173/');
  await expect(page.getByRole('toolbar')).toContainText('Movement system');
  // Let initial node measurement and the queued initial Fit View finish before
  // tests take screen coordinates or start pointer gestures.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  return {
    data,
    system,
    getBoard: () => board,
    propose: async (edits: Parameters<typeof buildAiEdit>[2]['edits']) => {
      proposal = buildAiEdit(
        board,
        legend.catalog,
        {
          boardHandle: 'test:board',
          revision,
          legendRevision: legend.revision,
          explanation: 'One coherent scheduling capability',
          edits,
        },
        randomUUID,
      );
      undo.push({ board, legend });
      redo.length = 0;
      board = proposal.candidate;
      proposal.resultingRevision = ++revision;
      await state();
      return proposal;
    },
    apply: async (operation: Operation) => {
      board = applyOperation(board, operation);
      revision++;
      await state();
    },
    getLegend: () => legend,
    setLegend: async (next: LegendState) => {
      legend = next;
      await state();
    },
    messages,
    post,
    revision: () => revision,
    rejectNext: () => {
      rejectNext = true;
    },
    externalText: async (id: string, text: string) => {
      board = applyOperation(board, {
        type: 'updateObject',
        id,
        changes: { text },
      });
      revision++;
      await state();
    },
  };
}

export const card = (page: Page, text: string) =>
  page.getByRole('article', { name: `Object ${text}`, exact: true });

export async function openSelectionProperties(page: Page) {
  await page.keyboard.press('Escape');
  const tabName = (await page.locator('.react-flow__node.selected').count())
    ? 'Objects'
    : 'Relationships';
  const tab = page.getByRole('tab', { name: tabName, exact: true });
  if (await tab.isVisible()) await tab.click();
  await expect(
    page.getByRole('toolbar', {
      name: /^(Object|Group|Relationship) toolbar$/,
    }),
  ).toBeVisible();
  await page.locator('.canvas').focus();
}

export async function connect(
  page: Page,
  source = 'Movement system',
  target = 'Player data',
  sourceSide = 'left',
  targetSide = 'right',
) {
  await page.getByRole('button', { name: 'Fit View', exact: true }).click();
  // Controls animate the viewport; mouse coordinates must come from its final position.
  await page.waitForTimeout(400);
  await card(page, source).click();
  await page
    .getByLabel(`${sourceSide} connector for ${source}`, { exact: true })
    .hover();
  const from = (await page
    .getByLabel(`${sourceSide} connector for ${source}`, { exact: true })
    .boundingBox())!;
  const to = (await card(page, target).boundingBox())!;
  const targetPoint = {
    x:
      targetSide === 'left'
        ? to.x + 12
        : targetSide === 'right'
          ? to.x + to.width - 12
          : to.x + to.width / 2,
    y:
      targetSide === 'top'
        ? to.y + 12
        : targetSide === 'bottom'
          ? to.y + to.height - 12
          : to.y + to.height / 2,
  };
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetPoint.x, targetPoint.y, { steps: 15 });
  await page.mouse.up();
}

export async function field(page: Page, label: string, value: string) {
  if (label === 'Colour') return setCustomColour(page, value);
  if (/width|height/i.test(label)) {
    const axis = /width/i.test(label) ? 'width' : 'height';
    const button = page.getByRole('button', {
      name: axis === 'width' ? 'Width settings' : 'Height settings',
      exact: true,
    });
    if ((await button.getAttribute('aria-expanded')) !== 'true')
      await button.click();
    label = 'Object ' + axis;
  }
  const input = page
    .getByLabel(label, { exact: true })
    .and(page.locator('input,textarea'));
  await input.fill(value);
  await input.press(label === 'Type label' ? 'Enter' : 'Tab');
}

export async function dragObject(
  page: Page,
  target: string | Locator,
  dx: number,
  dy: number,
) {
  const object = typeof target === 'string' ? card(page, target) : target;
  const box = (await object.boundingBox())!;
  const zoom = await page
    .locator('.react-flow__viewport')
    .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  // React Flow captures the drag origin once its pointer threshold is crossed.
  await page.mouse.move(x + 2, y);
  await page.mouse.move(x + 2 + dx * zoom, y + dy * zoom, { steps: 12 });
}

import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  applyOperation,
  createBoard,
  defaultVisual,
} from '../../src/board/model';
import { applyFields } from '../../src/board/live-fields';

test('live peers, draft privacy, downgrade and revocation without refresh', async ({
  page,
}) => {
  const id = randomUUID();
  const board = createBoard(randomUUID(), 'Shared');
  const snapshot = {
    live: true,
    boardId: id,
    board,
    revision: 'initial',
    role: 'editor',
  };
  await page.route('https://bordje.dev/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        path: 'builds/bordje.html',
        contentType: 'text/html',
      });
    if (path === '/v1/session')
      return route.fulfill({ json: { id: 'bob', login: 'Bob' } });
    if (path === '/v1/boards/' + id) return route.fulfill({ json: snapshot });
    return route.fulfill({ status: 404 });
  });
  const welcome = {
    type: 'welcome',
    ...snapshot,
    epoch: 'epoch',
    seq: 0,
    id: 'self',
  };
  let send!: (data: object) => void;
  const traffic: string[] = [];
  await page.routeWebSocket('wss://bordje.dev/**', (socket) => {
    send = (message) => socket.send(JSON.stringify(message));
    socket.onMessage((raw) => traffic.push(String(raw)));
    send(welcome);
  });
  await page.goto('https://bordje.dev/?board=' + id);
  await expect(page.locator('#sync')).toHaveText('Saved');
  await expect
    .poll(() => traffic.some((raw) => JSON.parse(raw).type === 'activity'))
    .toBeTruthy();
  send({
    type: 'presence',
    peers: [
      {
        id: 'p',
        name: 'Alice',
        role: 'owner',
        locks: ['text:' + id],
        selection: [],
        preview: [{ id, x: 3, y: 7, width: 50, height: 80 }],
        cursor: { x: 50, y: 60 },
      },
    ],
  });
  await expect(page.locator('.live-peer')).toContainText('Alice');
  const canvasBox = (await page.locator('.canvas').boundingBox())!;
  const rosterBox = (await page.locator('.live-roster').boundingBox())!;
  const controlsBox = (await page
    .locator('.react-flow__controls')
    .boundingBox())!;
  const overlaps = (
    a: { x: number; y: number; width: number; height: number },
    b: { x: number; y: number; width: number; height: number },
  ) =>
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y;
  expect(rosterBox.x + rosterBox.width / 2).toBeGreaterThan(
    canvasBox.x + canvasBox.width / 2,
  );
  expect(rosterBox.y + rosterBox.height / 2).toBeGreaterThan(
    canvasBox.y + canvasBox.height / 2,
  );
  expect(overlaps(rosterBox, controlsBox)).toBe(false);
  const attribution = page.locator('.react-flow__attribution');
  if (await attribution.isVisible()) {
    const attributionBox = (await attribution.boundingBox())!;
    expect(overlaps(rosterBox, attributionBox)).toBe(false);
  }
  await expect(page.locator('.live-cursor')).toHaveCount(1);
  await expect(page.locator('.live-bounds')).toHaveCount(1);
  send({
    type: 'commit',
    id: 'p',
    author: 'Alice',
    epoch: 'epoch',
    seq: 1,
    board: { ...board, name: 'Saved by peer' },
    revision: 'r1',
  });
  await expect(page.locator('.board-name')).toHaveText('Saved by peer');
  await page.locator('.board-name').dblclick();
  await page.getByLabel('Board name').fill('Local input');
  await expect
    .poll(() =>
      traffic.some((raw) => JSON.parse(raw).fields?.includes('name:')),
    )
    .toBeTruthy();
  expect(traffic.join('')).not.toContain('Local input');
  send({
    ...welcome,
    role: 'viewer',
    seq: 1,
    revision: 'r1',
    board: { ...board, name: 'Saved by peer' },
  });
  await expect(page.locator('#sync')).toHaveText('View only');
  await expect(page.locator('.board-name')).toBeDisabled();
  send({ type: 'revoked' });
  await expect(page.locator('#access-gate')).toBeVisible();
  const recovery = await page.evaluate(() => JSON.stringify(localStorage));
  expect(recovery).toContain('Local input');
  expect(recovery).not.toContain('Saved by peer');
  expect(traffic.some((raw) => JSON.parse(raw).type === 'edit')).toBeFalsy();
});

test('viewer upgraded to editor locks peer-dragged object and unlocks after commit', async ({
  page,
}) => {
  const boardId = randomUUID();
  const nodeId = randomUUID();
  const board = applyOperation(createBoard(randomUUID(), 'Shared'), {
    type: 'addObject',
    node: { id: nodeId, text: 'Card' },
    visual: defaultVisual({ x: 100, y: 100 }),
  });
  const snapshot = {
    live: true,
    boardId,
    board,
    revision: 'r0',
    role: 'viewer' as const,
  };
  await page.route('https://bordje.dev/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        path: 'builds/bordje.html',
        contentType: 'text/html',
      });
    if (path === '/v1/session')
      return route.fulfill({ json: { id: 'bob', login: 'Bob' } });
    if (path === '/v1/boards/' + boardId)
      return route.fulfill({ json: snapshot });
    return route.fulfill({ status: 404 });
  });
  let send!: (data: object) => void;
  const edits: Record<string, unknown>[] = [];
  await page.routeWebSocket('wss://bordje.dev/**', (socket) => {
    send = (message) => socket.send(JSON.stringify(message));
    socket.onMessage((raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'edit') edits.push(msg);
    });
    send({
      type: 'welcome',
      ...snapshot,
      epoch: 'epoch',
      seq: 0,
      id: 'self',
    });
  });
  await page.goto('https://bordje.dev/?board=' + boardId);
  await expect(page.locator('#sync')).toHaveText('View only');
  const node = page.locator(`.react-flow__node[data-id="${nodeId}"]`);
  await expect(node).toBeVisible();
  // Owner upgrades Bob from viewer to editor mid-session.
  send({
    type: 'welcome',
    ...snapshot,
    role: 'editor',
    epoch: 'epoch',
    seq: 0,
    id: 'self',
  });
  await expect(page.locator('#sync')).toHaveText('Saved');
  // Alice acquires geometry lock on the object.
  send({
    type: 'presence',
    peers: [
      {
        id: 'alice',
        name: 'Alice',
        role: 'owner',
        locks: ['geometry:' + nodeId],
        selection: [nodeId],
        preview: [],
      },
    ],
  });
  await expect(node).toHaveClass(/peer-locked/);
  await node.click();
  await expect(node.locator('.react-flow__resize-control')).toHaveCount(0);
  const beforeBox = (await node.boundingBox())!;
  await page.mouse.move(
    beforeBox.x + beforeBox.width / 2,
    beforeBox.y + beforeBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    beforeBox.x + beforeBox.width / 2 + 120,
    beforeBox.y + beforeBox.height / 2 + 40,
    { steps: 5 },
  );
  await page.mouse.up();
  expect(edits.length).toBe(0);
  // Alice commits moved position and releases lock.
  const moved = applyOperation(board, {
    type: 'transform',
    items: [{ id: nodeId, x: 260, y: 180 }],
  });
  send({
    type: 'commit',
    id: 'alice',
    author: 'Alice',
    epoch: 'epoch',
    seq: 1,
    board: moved,
    revision: 'r1',
  });
  send({
    type: 'presence',
    peers: [
      {
        id: 'alice',
        name: 'Alice',
        role: 'owner',
        locks: [],
        selection: [],
        preview: [],
      },
    ],
  });
  await expect(node).not.toHaveClass(/peer-locked/);
  await expect(page.locator('#sync')).toHaveText('Saved');
  await expect(
    node.locator('.react-flow__resize-control').first(),
  ).toBeVisible();
});

test('simultaneous drag race rebases cleanly and keeps live sync healthy', async ({
  page,
}) => {
  const boardId = randomUUID();
  const nodeId = randomUUID();
  let serverBoard = applyOperation(createBoard(randomUUID(), 'Shared'), {
    type: 'addObject',
    node: { id: nodeId, text: 'Race' },
    visual: defaultVisual({ x: 100, y: 100 }),
  });
  let serverRev = 'r0';
  let seq = 0;
  const snapshot = {
    live: true,
    boardId,
    board: serverBoard,
    revision: serverRev,
    role: 'editor' as const,
  };
  await page.route('https://bordje.dev/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        path: 'builds/bordje.html',
        contentType: 'text/html',
      });
    if (path === '/v1/session')
      return route.fulfill({ json: { id: 'bob', login: 'Bob' } });
    if (path === '/v1/boards/' + boardId)
      return route.fulfill({ json: snapshot });
    return route.fulfill({ status: 404 });
  });
  let send!: (data: object) => void;
  const traffic: Record<string, unknown>[] = [];
  let peerCommitted = false;
  await page.routeWebSocket('wss://bordje.dev/**', (socket) => {
    send = (message) => socket.send(JSON.stringify(message));
    socket.onMessage((raw) => {
      const msg = JSON.parse(String(raw));
      traffic.push(msg);
      if (msg.type === 'lease') {
        if (
          !peerCommitted &&
          Array.isArray(msg.fields) &&
          msg.fields.includes('geometry:' + nodeId)
        ) {
          peerCommitted = true;
          // Simulate Alice committing her move while Bob drags the same object.
          serverBoard = applyOperation(serverBoard, {
            type: 'transform',
            items: [{ id: nodeId, x: 240, y: 160 }],
          });
          serverRev = 'r1';
          seq = 1;
          send({
            type: 'commit',
            id: 'alice',
            author: 'Alice',
            epoch: 'epoch',
            seq,
            board: serverBoard,
            revision: serverRev,
          });
        }
        send({
          type: 'leased',
          editId: msg.editId,
          fields: msg.fields,
          tokens: (msg.fields ?? []).map(() => 'tok'),
        });
      } else if (msg.type === 'edit') {
        if (msg.base !== serverRev) {
          send({
            type: 'rejected',
            editId: msg.editId,
            reason: 'Another version was saved. Review your edits.',
          });
          return;
        }
        try {
          const next = applyFields(serverBoard, msg.changes);
          serverBoard = next as typeof serverBoard;
          serverRev = 'r' + ++seq;
          send({
            type: 'commit',
            id: 'self',
            author: 'Bob',
            epoch: 'epoch',
            seq,
            board: serverBoard,
            revision: serverRev,
            editId: msg.editId,
          });
        } catch {
          send({
            type: 'rejected',
            editId: msg.editId,
            reason: 'A field or dependency changed. Review your edits.',
          });
        }
      }
    });
    send({
      type: 'welcome',
      ...snapshot,
      epoch: 'epoch',
      seq: 0,
      id: 'self',
    });
  });
  await page.goto('https://bordje.dev/?board=' + boardId);
  await expect(page.locator('#sync')).toHaveText('Saved');
  const node = page.locator(`.react-flow__node[data-id="${nodeId}"]`);
  await expect(node).toBeVisible();
  const box = (await node.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 180,
    box.y + box.height / 2 + 60,
    {
      steps: 6,
    },
  );
  await expect
    .poll(() =>
      traffic.some(
        (m) =>
          m.type === 'lease' &&
          Array.isArray(m.fields) &&
          m.fields.includes('geometry:' + nodeId),
      ),
    )
    .toBeTruthy();
  await page.mouse.up();
  await expect.poll(() => seq).toBe(2);
  await expect(page.locator('#sync')).toHaveText('Saved');
  // Subsequent peer commit still applies cleanly.
  serverBoard = applyOperation(serverBoard, {
    type: 'transform',
    items: [{ id: nodeId, x: 400, y: 220 }],
  });
  serverRev = 'r3';
  seq = 3;
  send({
    type: 'commit',
    id: 'alice',
    author: 'Alice',
    epoch: 'epoch',
    seq,
    board: serverBoard,
    revision: serverRev,
  });
  await expect(page.locator('#sync')).toHaveText('Saved');
  const afterBox = (await node.boundingBox())!;
  expect(Math.abs(afterBox.x - box.x)).toBeGreaterThan(200);
});

test('drop rejected by peer lock shows notice, reverts position and stays synced', async ({
  page,
}) => {
  const boardId = randomUUID();
  const nodeId = randomUUID();
  const board = applyOperation(createBoard(randomUUID(), 'Shared'), {
    type: 'addObject',
    node: { id: nodeId, text: 'Locked' },
    visual: defaultVisual({ x: 100, y: 100 }),
  });
  const snapshot = {
    live: true,
    boardId,
    board,
    revision: 'r0',
    role: 'editor' as const,
  };
  await page.route('https://bordje.dev/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        path: 'builds/bordje.html',
        contentType: 'text/html',
      });
    if (path === '/v1/session')
      return route.fulfill({ json: { id: 'bob', login: 'Bob' } });
    if (path === '/v1/boards/' + boardId)
      return route.fulfill({ json: snapshot });
    return route.fulfill({ status: 404 });
  });
  let send!: (data: object) => void;
  await page.routeWebSocket('wss://bordje.dev/**', (socket) => {
    send = (message) => socket.send(JSON.stringify(message));
    socket.onMessage((raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'lease' && msg.editId) {
        send({
          type: 'rejected',
          editId: msg.editId,
          reason: 'Alice is editing this field.',
        });
      }
    });
    send({
      type: 'welcome',
      ...snapshot,
      epoch: 'epoch',
      seq: 0,
      id: 'self',
    });
  });
  await page.goto('https://bordje.dev/?board=' + boardId);
  await expect(page.locator('#sync')).toHaveText('Saved');
  const node = page.locator(`.react-flow__node[data-id="${nodeId}"]`);
  const box = (await node.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 160,
    box.y + box.height / 2 + 50,
    {
      steps: 6,
    },
  );
  await page.mouse.up();
  await expect(page.locator('.live-roster')).toContainText('Alice is editing');
  await expect(page.locator('#sync')).toHaveText('Saved');
  const revertedBox = (await node.boundingBox())!;
  expect(Math.abs(revertedBox.x - box.x)).toBeLessThan(2);
  expect(Math.abs(revertedBox.y - box.y)).toBeLessThan(2);
  // Subsequent peer commit applies normally.
  const moved = applyOperation(board, {
    type: 'transform',
    items: [{ id: nodeId, x: 320, y: 200 }],
  });
  send({
    type: 'commit',
    id: 'alice',
    author: 'Alice',
    epoch: 'epoch',
    seq: 1,
    board: moved,
    revision: 'r1',
  });
  await expect
    .poll(async () => Math.abs((await node.boundingBox())!.x - box.x))
    .toBeGreaterThan(150);
});

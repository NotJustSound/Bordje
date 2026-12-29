import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createBoard } from '../../src/board/model';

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

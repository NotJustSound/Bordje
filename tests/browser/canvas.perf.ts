import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpus, hostname, platform, arch } from 'node:os';
import { performanceBoard, workloads } from './performance-boards';
import { parseBoard } from '../../src/board/model';
import {
  parseClientMessage,
  type HostMessage,
} from '../../src/board/protocol/messages';

async function painted(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

for (const workload of workloads) {
  test(workload.name, async ({ page }, testInfo) => {
    const board = performanceBoard(workload);
    // Validate the same fixture that can be opened in the extension.
    parseBoard(JSON.stringify(board));
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const state: HostMessage = {
      type: 'state',
      revision: 1,
      board,
      missing: [],
      gridWidth: 20,
      legend: { catalog: board.legend!, revision: 'performance' },
      uiPreferences: { showLegend: true, bundleConnections: true },
    };
    await page.exposeFunction('hostMessage', async (value: unknown) => {
      const message = parseClientMessage(value);
      if (message.type === 'ready') {
        await page.evaluate((data) => {
          performance.mark('board-state');
          window.dispatchEvent(new MessageEvent('message', { data }));
        }, state);
      }
    });
    const actualSize = process.env.BORDJE_PERF_VIEW === '100%';
    await page.addInitScript((actualSize) => {
      let state: unknown = actualSize
        ? { viewport: { x: 0, y: 0, zoom: 1 } }
        : undefined;
      Object.assign(window, {
        acquireVsCodeApi: () => ({
          postMessage: (value: unknown) => {
            void (
              window as unknown as {
                hostMessage(value: unknown): Promise<void>;
              }
            ).hostMessage(value);
          },
          getState: () => state,
          setState: (value: unknown) => {
            state = value;
          },
        }),
      });
    }, actualSize);
    const [script, css] = await Promise.all([
      readFile('dist/webview.js'),
      readFile('dist/webview.css'),
    ]);
    await page.route('http://localhost:4173/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      await route.fulfill(
        path === '/webview.js'
          ? { body: script, contentType: 'application/javascript' }
          : path === '/webview.css'
            ? { body: css, contentType: 'text/css' }
            : {
                contentType: 'text/html',
                body: '<!doctype html><html><head><link rel="stylesheet" href="/webview.css"></head><body><div id="root"></div><script src="/webview.js"></script></body></html>',
              },
      );
    });
    await page.goto('http://localhost:4173/');
    // Flow wrappers represent the full graph, including culled artwork.
    await expect(page.locator('.react-flow__node')).toHaveCount(
      workload.objects,
      { timeout: 120_000 },
    );
    await expect(page.locator('.react-flow__edge')).toHaveCount(
      workload.connections,
      { timeout: 120_000 },
    );
    await expect
      .poll(
        () =>
          page.locator('.react-flow__node').evaluateAll((nodes) =>
            nodes.every((node) => {
              const bounds = node.getBoundingClientRect();
              return (
                (bounds.right < 0 ||
                  bounds.bottom < 0 ||
                  bounds.left > innerWidth ||
                  bounds.top > innerHeight ||
                  !!node.querySelector('.object')) &&
                bounds.width > 0 &&
                bounds.height > 0 &&
                getComputedStyle(node).visibility !== 'hidden'
              );
            }),
          ),
        { timeout: 120_000 },
      )
      .toBe(true);
    await painted(page);
    const loadMs = await page.evaluate(
      () =>
        performance.now() -
        performance.getEntriesByName('board-state')[0].startTime,
    );

    const rendered = await page.evaluate(() => ({
      objects: document.querySelectorAll('.react-flow__node .object').length,
      connections: document.querySelectorAll('.react-flow__edge-interaction')
        .length,
      descendants: document.querySelectorAll('.react-flow__viewport *').length,
    }));
    expect(rendered.objects).toBeGreaterThan(0);
    if (workload.connections)
      await expect(
        page.locator(
          `[data-id="${board.edges[0].id}"] .react-flow__edge-interaction`,
        ),
      ).toHaveCount(1);
    if (!actualSize) {
      expect(rendered.objects).toBe(workload.objects);
      expect(rendered.connections).toBe(workload.connections);
    }

    // The reporter compares with the old result and flags every measured increase.
    // The user/AI judges significance and feature benefit; tests set no cost budget.
    await page.evaluate(() => {
      const samples: number[] = [];
      let previous = performance.now();
      let frame = 0;
      const tick = (now: number) => {
        samples.push(now - previous);
        previous = now;
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      Object.assign(window, {
        panFrames: () => samples.length,
        finishFrames: () => {
          cancelAnimationFrame(frame);
          return samples;
        },
      });
    });
    const viewport = page.locator('.react-flow__viewport');
    const beforePan = await viewport.getAttribute('style');
    await page.mouse.move(700, 650);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(1000, 700, { steps: 30 });
    await page.mouse.up({ button: 'middle' });
    await painted(page);
    expect(await viewport.getAttribute('style')).not.toBe(beforePan);
    const split = await page.evaluate(() =>
      (window as unknown as { panFrames(): number }).panFrames(),
    );
    const beforeZoom = await viewport.getAttribute('style');
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, i < 6 ? -80 : 60);
      await painted(page);
    }
    expect(await viewport.getAttribute('style')).not.toBe(beforeZoom);
    const frames = await page.evaluate(() =>
      (window as unknown as { finishFrames(): number[] }).finishFrames(),
    );
    expect(errors).toEqual([]);
    expect(frames.length).toBeGreaterThan(0);
    const sorted = [...frames].sort((a, b) => a - b);
    const p95 = (values: number[]) =>
      values.sort((a, b) => a - b)[Math.floor(values.length * 0.95)];
    const metrics = {
      rendered,
      actualSize,
      panP95Ms: p95(frames.slice(0, split)),
      zoomP95Ms: p95(frames.slice(split)),
      workload,
      repeat: testInfo.repeatEachIndex,
      loadMs,
      frameCount: frames.length,
      frameMedianMs: sorted[Math.floor(sorted.length * 0.5)],
      frameP95Ms:
        sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
      frameMaxMs: Math.max(...frames),
      framesOver50Ms: frames.filter((ms) => ms > 50).length,
      browser: page.context().browser()?.version(),
      viewport: page.viewportSize(),
      bundleConnections: true,
      environment: {
        machine: hostname(),
        cpu: `${cpus()[0]?.model}/${cpus().length}`,
        platform: `${platform()}/${arch()}`,
        node: process.version,
        build: script.includes('//# sourceMappingURL=webview.js.map')
          ? 'development'
          : 'production',
        harness: createHash('sha256')
          .update(actualSize ? '100%' : 'fit')
          .update(await readFile('tests/browser/canvas.perf.ts'))
          .update(await readFile('tests/browser/performance-boards.ts'))
          .digest('hex'),
      },
      source: {
        commit:
          spawnSync('git', ['rev-parse', 'HEAD'], {
            encoding: 'utf8',
          }).stdout?.trim() || null,
        dirty: (() => {
          const status = spawnSync('git', ['status', '--porcelain'], {
            encoding: 'utf8',
          });
          return status.status === 0 ? status.stdout.trim().length > 0 : null;
        })(),
        bundleHash: createHash('sha256')
          .update(script)
          .update(css)
          .digest('hex'),
      },
    };
    await testInfo.attach('metrics', {
      body: JSON.stringify(metrics, null, 2),
      contentType: 'application/json',
    });
    console.log(JSON.stringify(metrics));
  });
}

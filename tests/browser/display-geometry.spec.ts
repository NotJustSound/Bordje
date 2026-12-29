import { test, expect, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { displayGeometryFixture } from './display-geometry-fixture';

let script: string;
test.beforeAll(async () => {
  const output = await build({
    stdin: {
      contents: displayGeometryFixture,
      loader: 'jsx',
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    outfile: 'display.js',
    platform: 'browser',
    target: 'chrome132',
    tsconfig: 'tsconfig.webview.json',
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
  });
  script = output.outputFiles.find((file) => file.path.endsWith('.js'))!.text;
});
const settle = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
async function fixture(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('http://localhost:4173/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<div id="root"></div><script>' + script + '</script>',
    }),
  );
  await page.goto('http://localhost:4173/');
  await expect(page.locator('[data-case]')).toHaveCount(8);
  await settle(page);
  await settle(page);
  return errors;
}
const update = async (page: Page, mode: string, version = 0) => {
  await page.evaluate(
    ({ mode, version }) => {
      (
        window as unknown as {
          updateFixture(mode: string, version: number): void;
        }
      ).updateFixture(mode, version);
    },
    { mode, version },
  );
  await settle(page);
};
const geometry = (page: Page) =>
  page.locator('[data-case]').evaluateAll((elements) =>
    elements.map((element) => ({
      id: element.getAttribute('data-case'),
      paths: Array.from(element.querySelectorAll('path')).map((path) =>
        path.getAttribute('d'),
      ),
      labelGap: element
        .querySelector('.react-flow__edge-path')
        ?.getAttribute('data-label-gap'),
      masks: element.querySelectorAll('mask').length,
      markers: Array.from(element.querySelectorAll('marker')).map((marker) =>
        marker.getAttribute('viewBox'),
      ),
    })),
  );

const svgState = (page: Page) =>
  page
    .locator('svg')
    .first()
    .evaluate((element) => {
      const encode = (node: Element): unknown => ({
        name: node.tagName,
        attributes: node
          .getAttributeNames()
          .filter((name) => name !== 'style')
          .sort()
          .map((name) => [name, node.getAttribute(name)]),
        style:
          node instanceof SVGElement
            ? Array.from(node.style)
                .sort()
                .map((name) => [name, node.style.getPropertyValue(name)])
            : [],
        children: Array.from(node.children).map(encode),
      });
      return encode(element);
    });

test('unchanged geometry keeps current colours and marker gradients', async ({
  page,
}) => {
  const errors = await fixture(page),
    before = await geometry(page);
  await update(page, 'colour', 1);
  expect(await geometry(page)).toEqual(before);
  await expect(
    page.locator('[data-case="elbow"] .react-flow__edge-path'),
  ).toHaveCSS('stroke', 'rgb(170, 51, 68)');
  await expect(
    page.locator('[data-case="elbow"] stop').first(),
  ).toHaveAttribute('stop-color', '#aa3344');
  await update(page, 'colour', 2);
  expect(await geometry(page)).toEqual(before);
  await expect(
    page.locator('[data-case="elbow"] stop').first(),
  ).toHaveAttribute('stop-color', '#3344aa');
  expect(errors).toEqual([]);
});

test('path, marker, width, cap and label changes invalidate geometry and restore exactly', async ({
  page,
}) => {
  const errors = await fixture(page);
  const before = await svgState(page);
  const elbow = page.locator('[data-case="elbow"]');
  const originalShaft = await elbow
    .locator('.react-flow__edge-path')
    .getAttribute('data-display-path');
  await update(page, 'path');
  await expect(elbow.locator('.react-flow__edge-path')).toHaveAttribute(
    'data-routing-path',
    /430/,
  );
  await update(page, 'marker');
  await expect(elbow.locator('[data-marker-kind]')).toHaveAttribute(
    'data-marker-kind',
    'triangle',
  );
  await update(page, 'width');
  await expect(elbow.locator('.react-flow__edge-path')).toHaveCSS(
    'stroke-width',
    '3px',
  );
  await update(page, 'cap');
  expect(
    await elbow
      .locator('.react-flow__edge-path')
      .getAttribute('data-display-path'),
  ).not.toBe(originalShaft);
  await update(page, 'label');
  const label = await page.evaluate(
    () =>
      (window as unknown as { readLabels(): [string, { text: string }][] })
        .readLabels()
        .find(([id]) => id === 'manual')?.[1].text,
  );
  expect(label).toBe('Changed');
  await update(page, 'stable');
  expect(await svgState(page)).toEqual(before);
  expect(errors).toEqual([]);
});

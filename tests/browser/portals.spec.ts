import { test, expect, type Page } from '@playwright/test';
import { build } from 'esbuild';

let script: string;
let css: string;

test.beforeAll(async () => {
  // Exercise the real portals and React Flow lifecycle without production test
  // hooks. Independent stores also catch accidentally shared/global targets.
  const bundle = await build({
    stdin: {
      contents: `
        import React, {useState} from 'react';
        import {createRoot} from 'react-dom/client';
        import {ReactFlow,ReactFlowProvider} from '@xyflow/react';
        import '@xyflow/react/dist/style.css';
        import {ViewportPortal,EdgeLabelRenderer} from './src/webview/canvas/portal-roots';
        function Overlays({name}) {
          return Array.from({length:50},(_,i)=><React.Fragment key={i}>
            <ViewportPortal><input data-testid={name+'-draft-'+i} defaultValue="Draft"
              style={{position:'absolute',left:20,top:30+i*40,width:120,pointerEvents:'all'}} /></ViewportPortal>
            <EdgeLabelRenderer><span data-testid={name+'-label-'+i}
              style={{position:'absolute',left:180,top:30+i*40}}>{name} label {i}</span></EdgeLabelRenderer>
          </React.Fragment>);
        }
        function Canvas({name}) {
          const [visible,setVisible]=useState(false),[generation,setGeneration]=useState(0);
          return <section data-canvas={name} style={{width:500}}>
            <button data-testid={name+'-toggle'} onClick={()=>setVisible(v=>!v)}>Toggle</button>
            <button data-testid={name+'-new-store'} onClick={()=>setGeneration(v=>v+1)}>New store</button>
            <div style={{height:320,position:'relative'}}>
              <ReactFlowProvider key={generation}>
                {visible&&<ReactFlow
                  defaultNodes={[]} defaultEdges={[]} defaultViewport={{x:30,y:40,zoom:1}}>
                  <Overlays name={name}/>
                </ReactFlow>}
              </ReactFlowProvider>
            </div>
          </section>;
        }
        createRoot(document.getElementById('root')).render(<div style={{display:'flex'}}>
          <Canvas name="left"/><Canvas name="right"/>
        </div>);
      `,
      resolveDir: process.cwd(),
      loader: 'jsx',
    },
    bundle: true,
    write: false,
    outfile: 'portals.js',
    platform: 'browser',
    target: 'chrome132',
    tsconfig: 'tsconfig.webview.json',
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
  });
  script = bundle.outputFiles.find((file) => file.path.endsWith('.js'))!.text;
  css = bundle.outputFiles.find((file) => file.path.endsWith('.css'))!.text;
});

type Counts = { viewport: number; labels: number };
type TrackedWindow = Window & {
  portalQueries: Counts;
  draft?: Element;
  label?: Element;
  retiredCanvas?: Element;
  removedLabels?: Element;
};

async function fixture(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const counts = { viewport: 0, labels: 0 };
    Object.assign(window, { portalQueries: counts });
    const prototype = Element.prototype as {
      querySelector(this: Element, selector: string): Element | null;
    };
    const original = prototype.querySelector;
    prototype.querySelector = function (this: Element, selector: string) {
      if (this.classList.contains('react-flow')) {
        if (selector === '.react-flow__viewport-portal') counts.viewport++;
        if (selector === '.react-flow__edgelabel-renderer') counts.labels++;
      }
      return original.call(this, selector);
    };
  });
  await page.route('http://localhost:4173/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill(
      path === '/portals.js'
        ? { contentType: 'application/javascript', body: script }
        : path === '/portals.css'
          ? { contentType: 'text/css', body: css }
          : {
              contentType: 'text/html',
              body: '<html><head><link rel="stylesheet" href="/portals.css"></head><body style="margin:0"><div id="root"></div><script src="/portals.js"></script></body></html>',
            },
    );
  });
  await page.goto('http://localhost:4173/');
  await expect(page.getByTestId('left-toggle')).toBeVisible();
  return errors;
}

const queries = (page: Page) =>
  page.evaluate(() => (window as unknown as TrackedWindow).portalQueries);
const resetQueries = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as TrackedWindow).portalQueries.viewport = 0;
    (window as unknown as TrackedWindow).portalQueries.labels = 0;
  });
const left = (page: Page) => page.locator('[data-canvas="left"]');

test('shared portal roots keep drafts, identity and coordinates while panning without repeated queries', async ({
  page,
}) => {
  const errors = await fixture(page);
  expect(await queries(page)).toEqual({ viewport: 0, labels: 0 });
  await page.getByTestId('left-toggle').click();
  await page.getByTestId('right-toggle').click();
  await expect(
    left(page).locator('.react-flow__viewport-portal input'),
  ).toHaveCount(50);
  await expect(
    left(page).locator('.react-flow__edgelabel-renderer span'),
  ).toHaveCount(50);
  const input = page.getByTestId('left-draft-0');
  await input.fill('Uncommitted draft');
  await input.evaluate((element) => {
    (window as unknown as TrackedWindow).draft = element;
  });
  const before = (await input.boundingBox())!;
  const pane = (await left(page).locator('.react-flow').boundingBox())!;
  await resetQueries(page);
  await page.mouse.move(pane.x + 300, pane.y + 240);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(pane.x + 380, pane.y + 270, { steps: 12 });
  await page.mouse.up({ button: 'middle' });
  await expect
    .poll(async () => Math.round((await input.boundingBox())!.x - before.x))
    .toBe(80);
  expect(Math.round((await input.boundingBox())!.y - before.y)).toBe(30);
  await expect(input).toHaveValue('Uncommitted draft');
  expect(
    await input.evaluate(
      (element) => element === (window as unknown as TrackedWindow).draft,
    ),
  ).toBe(true);
  expect(await queries(page)).toEqual({ viewport: 0, labels: 0 });
  await expect(page.getByTestId('right-draft-0')).toHaveValue('Draft');
  expect(errors).toEqual([]);
});

test('portal roots recover replacements and delayed mounting, dispose on unmount and isolate new stores', async ({
  page,
}) => {
  const errors = await fixture(page);
  await page.getByTestId('left-toggle').click();
  await page.getByTestId('right-toggle').click();
  await expect(page.getByTestId('left-label-0')).toBeVisible();
  await page.getByTestId('right-draft-0').fill('Other canvas');
  await page.getByTestId('left-label-0').evaluate((element) => {
    (window as unknown as TrackedWindow).label = element;
  });
  await left(page)
    .locator('.react-flow__viewport-portal')
    .evaluate((element) => {
      element.replaceWith(element.cloneNode(false));
    });
  await expect(
    left(page).locator('.react-flow__viewport-portal input'),
  ).toHaveCount(50);
  expect(
    await page
      .getByTestId('left-label-0')
      .evaluate(
        (element) => element === (window as unknown as TrackedWindow).label,
      ),
  ).toBe(true);
  await page.getByTestId('left-draft-0').fill('Preserved viewport');
  await left(page)
    .locator('.react-flow__edgelabel-renderer')
    .evaluate((element) => {
      (window as unknown as TrackedWindow).removedLabels = element;
      element.remove();
    });
  await expect(page.getByTestId('left-label-0')).toHaveCount(0);
  await left(page)
    .locator('.react-flow__viewport')
    .evaluate((element) => {
      element.append((window as unknown as TrackedWindow).removedLabels!);
    });
  await expect(page.getByTestId('left-label-0')).toBeVisible();
  await expect(page.getByTestId('left-draft-0')).toHaveValue(
    'Preserved viewport',
  );
  await left(page)
    .locator('.react-flow')
    .evaluate((element) => {
      (window as unknown as TrackedWindow).retiredCanvas = element;
    });
  await page.getByTestId('left-toggle').click();
  await expect(left(page).locator('.react-flow')).toHaveCount(0);
  await resetQueries(page);
  await page.evaluate(() => {
    (window as unknown as TrackedWindow).retiredCanvas!.replaceChildren(
      document.createElement('div'),
    );
  });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  expect(await queries(page)).toEqual({ viewport: 0, labels: 0 });
  await page.getByTestId('left-toggle').click();
  await expect(page.getByTestId('left-draft-0')).toHaveValue('Draft');
  await page.getByTestId('left-new-store').click();
  await expect(
    left(page).locator('.react-flow__viewport-portal input'),
  ).toHaveCount(50);
  await expect(
    left(page).locator('.react-flow__edgelabel-renderer span'),
  ).toHaveCount(50);
  await expect(page.getByTestId('right-draft-0')).toHaveValue('Other canvas');
  expect(errors).toEqual([]);
});

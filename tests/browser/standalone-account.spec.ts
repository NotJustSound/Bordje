import { expect, test } from '@playwright/test';
import { download } from './standalone.helpers';

test('hosted account changes preserve the browser draft and never upload it', async ({
  page,
  context,
}) => {
  const site = 'https://bordje.dev/';
  let login = '';
  let failed = true;
  const requests: string[] = [];
  await context.route(site + '**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/')
      return route.fulfill({
        path: 'builds/bordje.html',
        contentType: 'text/html',
      });
    requests.push(request.method() + ' ' + path);
    expect(request.postData()).toBeNull();
    if (path === '/v1/session')
      return login
        ? route.fulfill({ json: { id: 'github:' + login, login } })
        : route.fulfill({ status: 401 });
    if (path === '/v1/auth/github') {
      login = 'alice';
      return route.fulfill({ body: 'Signed in', contentType: 'text/plain' });
    }
    if (path === '/v1/logout') {
      if (failed) return route.fulfill({ status: 503 });
      login = '';
      return route.fulfill({ status: 204 });
    }
    return route.abort();
  });
  await page.goto(site);
  await page.locator('.board-name').dblclick();
  await page.getByLabel('Board name').fill('Private draft');
  await page.getByLabel('Board name').press('Enter');
  await expect(page.locator('.standalone-file-actions')).toHaveCount(0);
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Account' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const bar = page.locator('#session');
  const popup = context.waitForEvent('page');
  await bar.getByRole('link').click();
  const tab = await popup;
  await tab.waitForLoadState();
  await tab.evaluate(() => {
    const channel = new BroadcastChannel('bordje-session');
    channel.postMessage('changed');
    channel.close();
  });
  await expect(bar).toContainText('@alice');
  await tab.close();
  const focus = () =>
    page.evaluate(() => {
      window.dispatchEvent(new Event('focus'));
    });

  await expect(page.locator('.board-name')).toHaveText('Private draft');
  await page.reload();
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await expect(bar).toContainText('@alice');
  login = '';
  await focus();
  await expect(bar).toContainText('Sign in again');
  login = 'bob';
  await focus();
  await expect(bar).toContainText('@bob');
  await bar.getByRole('button', { name: 'Sign out' }).click();
  await expect(bar).toContainText('unconfirmed');
  failed = false;
  await bar.getByRole('button', { name: 'Sign out' }).click();
  await expect(bar).toContainText('Guest');
  await page.locator('.shape-manager .settings-close').click();
  expect((await download(page)).name).toBe('Private draft');
  expect(new Set(requests)).toEqual(
    new Set(['GET /v1/session', 'GET /v1/auth/github', 'POST /v1/logout']),
  );
});

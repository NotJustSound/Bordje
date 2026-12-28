import { expect, test } from '@playwright/test';
import { download } from './standalone.helpers';

for (const name of ['GitHub', 'Google', 'Microsoft']) {
  const provider = name.toLowerCase();
  const prefix = provider === 'github' ? '@' : name + ' · ';
  test(
    name + ' account changes preserve the browser draft and never upload it',
    async ({ page, context }) => {
      const site = 'https://bordje.dev/';
      let login = '';
      let failed = true;
      let cancel = true;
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
        if (path === '/v1/usage')
          return route.fulfill({ json: { boards: 0, limit: 100 } });
        if (path === '/v1/session')
          return login
            ? route.fulfill({
                json: { provider, id: provider + ':' + login, login },
              })
            : route.fulfill({ status: 401 });
        if (path === '/v1/auth/' + provider) {
          if (cancel) return route.fulfill({ status: 400, body: 'Cancelled' });
          login = 'alice';
          return route.fulfill({
            body: 'Signed in',
            contentType: 'text/plain',
          });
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
      const link = bar.getByRole('link', { name: 'Sign in with ' + name });
      await expect(bar.getByRole('link', { name: /Sign in/ })).toHaveCount(3);
      const cancelled = context.waitForEvent('page');
      await link.click();
      const closed = await cancelled;
      await expect(closed.locator('body')).toHaveText('Cancelled');
      expect(await closed.evaluate(() => window.opener)).toBeNull();
      expect(await closed.evaluate(() => document.referrer)).toBe('');
      await closed.close();
      await expect(bar).toContainText('Guest');
      cancel = false;
      const popup = context.waitForEvent('page');
      await link.click();
      const tab = await popup;
      await expect(tab.locator('body')).toHaveText('Signed in');
      const closing = tab.waitForEvent('close');
      await tab.evaluate(() => {
        const channel = new BroadcastChannel('bordje-session');
        channel.postMessage('changed');
        channel.close();
        window.close();
      });
      await closing;
      await expect(bar).toContainText(prefix + 'alice');
      await expect(bar.getByRole('link', { name: /Sign in/ })).toHaveCount(0);
      const focus = () =>
        page.evaluate(() => {
          window.dispatchEvent(new Event('focus'));
        });

      await expect(page.locator('.board-name')).toHaveText('Private draft');
      await page.reload();
      await page.getByRole('button', { name: 'Account', exact: true }).click();
      await expect(bar).toContainText(prefix + 'alice');
      login = '';
      await focus();
      await expect(bar).toContainText('Sign in again');
      login = 'bob';
      await focus();
      await expect(bar).toContainText(prefix + 'bob');
      await bar.getByRole('button', { name: 'Sign out' }).click();
      await expect(bar).toContainText('unconfirmed');
      failed = false;
      await bar.getByRole('button', { name: 'Sign out' }).click();
      await expect(bar).toContainText('Guest');
      await page.locator('.shape-manager .settings-close').click();
      expect((await download(page)).name).toBe('Private draft');
      expect(new Set(requests)).toEqual(
        new Set([
          'GET /v1/session',
          'GET /v1/usage',
          'GET /v1/auth/' + provider,
          'POST /v1/logout',
        ]),
      );
    },
  );
}

test('deletion confirms the owner and preserves local work on cancel, failure and success', async ({
  page,
}) => {
  let login = '';
  let attempts = 0;
  await page.route('https://bordje.dev/**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === '/')
      return route.fulfill({
        path: 'builds/bordje.html',
        contentType: 'text/html',
      });
    if (path === '/v1/session')
      return login
        ? route.fulfill({ json: { id: 'github:21', login } })
        : route.fulfill({ status: 401 });
    if (path === '/v1/account') {
      expect(req.method()).toBe('DELETE');
      expect(req.headers()['x-bordje-account']).toBe('github:21');
      if (++attempts === 1) return route.fulfill({ status: 503 });
      login = '';
      return route.fulfill({ status: 204 });
    }
    return route.abort();
  });
  await page.goto('https://bordje.dev/');
  await page.locator('.board-name').dblclick();
  await page.getByLabel('Board name').fill('Keep me');
  await page.getByLabel('Board name').press('Enter');
  const before = await download(page);
  login = 'alice';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.locator('#profile').click();
  const remove = page.locator('#delete-account');
  page.once('dialog', (d) => {
    expect(d.message()).toContain('@alice');
    return d.dismiss();
  });
  await remove.click();
  expect(attempts).toBe(0);
  page.on('dialog', (d) => d.accept());
  await remove.click();
  await expect(page.locator('#session')).toContainText('Deletion unconfirmed');
  await remove.click();
  await expect(page.locator('#session')).toContainText('Account deleted');
  await expect(remove).toBeHidden();
  await page.locator('.settings-close:visible').click();
  expect(await download(page)).toEqual(before);
});

test('profile handles long names, invalid photos, switching and expiry', async ({
  page,
}) => {
  const long = 'Long name '.repeat(20).trim();
  let user: object | undefined = {
    id: 'github:21',
    login: 'alice',
    displayName: long,
    avatar:
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  };
  await page.route('https://bordje.dev/**', (route) => {
    if (new URL(route.request().url()).pathname === '/')
      return route.fulfill({
        path: 'builds/bordje.html',
        contentType: 'text/html',
      });
    return user
      ? route.fulfill({ json: user })
      : route.fulfill({ status: 401 });
  });
  await page.goto('https://bordje.dev/');
  const profile = page.locator('#profile');
  const focus = () =>
    page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(profile.locator('img')).toBeVisible();
  await expect(profile.locator('span')).toHaveText(long);
  expect(await profile.evaluate((el) => el.clientWidth)).toBeLessThan(230);
  await page.setViewportSize({ width: 360, height: 720 });
  await expect(page.locator('#boards')).toBeInViewport();
  await expect(profile).toBeInViewport();
  await expect(profile.locator('span')).toBeHidden();
  await profile.press('Enter');
  await expect(page.locator('#session')).toContainText('@alice');
  user = {
    id: 'google:b',
    provider: 'google',
    login: 'Bob',
    avatar: 'data:image/png;base64,AAAA',
  };
  await focus();
  await expect(profile).toHaveAttribute('title', 'Account · Bob');
  await expect(profile.locator('svg')).toBeVisible();
  user = { id: 'microsoft:c', provider: 'microsoft' };
  await focus();
  await expect(profile).toHaveAttribute('title', 'Account · Signed in');
  user = undefined;
  await focus();
  await expect(profile).toHaveAttribute('title', 'Account');
  await expect(profile.locator('img')).not.toHaveAttribute('src', /.+/);
});

test('privacy policy opens directly and from Account before and after sign-in', async ({
  page,
}) => {
  let active = false;
  await page.route('https://bordje.dev/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        path: 'builds/bordje.html',
        contentType: 'text/html',
      });
    if (path === '/v1/usage')
      return route.fulfill({ json: { boards: 0, limit: 100 } });
    return active
      ? route.fulfill({ json: { id: 'github:21', login: 'alice' } })
      : route.fulfill({ status: 401 });
  });
  await page.goto('https://bordje.dev/?privacy');
  const policy = page.getByRole('dialog', { name: 'Bordje privacy policy' });
  await expect(policy).toContainText('Cloudflare');
  await expect(policy.getByRole('link', { name: 'seven days' })).toBeVisible();
  await expect(
    policy.getByRole('link', { name: 'matthias@notjustsound.studio' }),
  ).toHaveAttribute('href', 'mailto:matthias@notjustsound.studio');
  await policy.getByRole('button', { name: 'Close privacy policy' }).click();
  await expect(page).toHaveURL('https://bordje.dev/');
  await page.locator('#profile').click();
  for (const signedIn of [false, true]) {
    active = signedIn;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.locator('#session')).toContainText(
      signedIn ? '@alice' : 'Guest',
    );
    await page.getByRole('link', { name: 'Privacy policy' }).click();
    await expect(policy).toContainText('Delete account');
    await page.keyboard.press('Escape');
    await expect(policy).toBeHidden();
  }
});

test('Account verifies the current method before linking and protects the last method', async ({
  page,
  context,
}) => {
  const site = 'https://bordje.dev/';
  const identities = [{ id: 'first', provider: 'github', login: 'alice' }];
  let boardCount = 1;
  await context.route('https://github.com/**', (route) =>
    route.fulfill({ body: 'Verify GitHub', contentType: 'text/plain' }),
  );
  await context.route(site + '**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/')
      return route.fulfill({
        path: 'builds/bordje.html',
        contentType: 'text/html',
      });
    if (path === '/v1/usage')
      return route.fulfill({ json: { boards: boardCount, limit: 100 } });
    if (path === '/v1/session')
      return route.fulfill({
        json: {
          id: 'owner',
          identityId: 'first',
          provider: 'github',
          login: 'alice',
          identities,
        },
      });
    if (path === '/v1/identities/google') {
      expect(request.method()).toBe('POST');
      expect(request.headers()['x-bordje-identity']).toBe('first');
      return route.fulfill({
        json: { url: 'https://github.com/login/oauth/authorize' },
      });
    }
    if (path === '/v1/identities/second') {
      expect(request.method()).toBe('DELETE');
      expect(request.headers()['x-bordje-account']).toBe('owner');
      identities.pop();
      return route.fulfill({ status: 204 });
    }
    return route.abort();
  });
  await page.goto(site);
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const methods = page.locator('#sign-in-methods');
  await expect(methods).toContainText('GitHub · Signed in');
  await expect(button('Unlink GitHub')).toBeDisabled();
  await expect(button('Link Google account')).toBeVisible();
  await expect(button('Link Microsoft account')).toBeVisible();
  page.once('dialog', (dialog) => {
    expect(dialog.message()).toContain('confirm merging it into this account');
    return dialog.accept();
  });
  const popup = context.waitForEvent('page');
  await button('Link Google account').click();
  const tab = await popup;
  await expect(tab.locator('body')).toHaveText('Verify GitHub');
  expect(await tab.evaluate(() => window.opener)).toBeNull();
  identities.push({ id: 'second', provider: 'google', login: 'Alice Smith' });
  boardCount = 50;
  await tab.close();
  await page.evaluate(() =>
    new BroadcastChannel('bordje-session').postMessage('changed'),
  );
  await expect(button('Unlink GitHub')).toBeEnabled();
  await expect(button('Unlink Google')).toBeEnabled();
  await expect(methods).toContainText('Google · Linked');
  await expect(methods).toContainText('Alice Smith');
  await expect(page.locator('#usage')).toContainText('50 of 100 cloud boards');
  page.once('dialog', (dialog) => dialog.accept());
  await button('Unlink Google').click();
  await expect(button('Unlink GitHub')).toBeDisabled();
  await expect(button('Link Google account')).toBeVisible();
});

test('Account keeps branded providers visible when signed in with Google or when linking is unavailable', async ({
  page,
}) => {
  const site = 'https://bordje.dev/';
  let mode: 'google' | 'missing-identities' | 'error' = 'google';
  await page.route(site + '**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        path: 'builds/bordje.html',
        contentType: 'text/html',
      });
    if (path === '/v1/usage')
      return route.fulfill({ json: { boards: 12, limit: 100 } });
    if (path === '/v1/session') {
      if (mode === 'error') return route.fulfill({ status: 503 });
      if (mode === 'missing-identities')
        return route.fulfill({
          json: { id: 'google:123', provider: 'google', login: 'Alice' },
        });
      return route.fulfill({
        json: {
          id: 'owner',
          identityId: 'g-1',
          provider: 'google',
          login: 'Alice',
          identities: [{ id: 'g-1', provider: 'google', login: 'Alice' }],
        },
      });
    }
    return route.abort();
  });
  await page.goto(site);
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  const methods = page.locator('#sign-in-methods');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await expect(methods).toContainText('Google · Signed in');
  await expect(button('Unlink Google')).toBeDisabled();
  await expect(button('Link GitHub account')).toBeEnabled();
  await expect(button('Link Microsoft account')).toBeEnabled();
  await expect(methods.locator('svg')).toHaveCount(3);

  mode = 'missing-identities';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(methods).toContainText('temporarily unavailable');
  await expect(methods).toContainText('Google · Signed in');
  await expect(button('Unlink Google')).toBeDisabled();
  await expect(button('Link GitHub account')).toBeDisabled();
  await expect(button('Link Microsoft account')).toBeDisabled();
  await expect(methods.locator('svg')).toHaveCount(3);

  mode = 'error';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(methods).toContainText('temporarily unavailable');
  await expect(button('Unlink Google')).toBeDisabled();
  await expect(button('Link GitHub account')).toBeDisabled();
  await expect(button('Link Microsoft account')).toBeDisabled();
  await expect(methods.locator('svg')).toHaveCount(3);
});

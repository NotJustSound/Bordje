import { formatCloudBytes } from '../../board/cloud';
import { connectLibrary } from './cloud';

function signInWindow() {
  const width = Math.min(500, window.outerWidth);
  const height = Math.min(680, window.outerHeight);
  const left = Math.round(window.screenX + (window.outerWidth - width) / 2);
  const top = Math.round(window.screenY + (window.outerHeight - height) / 2);
  // Open a blank window first so a blocked popup can fall back to the link.
  return window.open(
    '',
    '_blank',
    `popup,width=${width},height=${height},left=${left},top=${top}`,
  );
}

function openSignIn(event: MouseEvent) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  const popup = signInWindow();
  if (!popup) return;
  popup.opener = null;
  const target = popup.document.createElement('a');
  target.href = (event.currentTarget as HTMLAnchorElement).href;
  target.rel = 'noreferrer';
  target.click();
  event.preventDefault();
}

export function connectAccount(bar: HTMLElement) {
  const label = bar.querySelector('span')!;
  const providers = bar.querySelectorAll<HTMLAnchorElement>(
    'a[href^="/v1/auth/"]',
  );
  document
    .querySelectorAll<HTMLAnchorElement>('a[href^="/v1/auth/"]')
    .forEach((link) => link.addEventListener('click', openSignIn));
  const privacy = document.querySelector<HTMLDialogElement>('#privacy')!;
  bar.querySelector('#privacy-link')!.addEventListener('click', (event) => {
    event.preventDefault();
    privacy.showModal();
  });
  const url = new URL(location.href);
  if (url.searchParams.has('privacy')) {
    privacy.showModal();
    privacy.addEventListener(
      'close',
      () => {
        const current = new URL(location.href);
        current.searchParams.delete('privacy');
        history.replaceState(null, '', current);
      },
      { once: true },
    );
  }
  const logout = bar.querySelector<HTMLButtonElement>('#logout')!;
  const remove = bar.querySelector<HTMLButtonElement>('#delete-account')!;
  const error = bar.querySelector<HTMLElement>('#account-error')!;
  const profile = document.querySelector<HTMLButtonElement>('#profile')!;
  const name = profile.querySelector('span')!;
  const photo = profile.querySelector('img')!;
  photo.onload = () => {
    photo.hidden = !photo.hasAttribute('src');
  };
  photo.onerror = () => {
    photo.hidden = true;
  };
  function display(text = '', avatar?: unknown) {
    name.textContent = text;
    name.hidden = !text;
    profile.title = text ? 'Account · ' + text : 'Account';
    profile.setAttribute('aria-description', text);
    const src =
      typeof avatar === 'string' &&
      avatar.length <= 45000 &&
      /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(avatar)
        ? avatar
        : '';
    if (src === (photo.getAttribute('src') ?? '')) return;
    photo.hidden = true;
    if (src) photo.src = src;
    else photo.removeAttribute('src');
  }
  let owner = '';
  let identity = '';
  let currentProvider = '';
  let currentLogin = '';
  const usage = bar.querySelector<HTMLElement>('#usage')!;
  const count = usage.querySelector<HTMLElement>('#usage-boards')!;
  const meter = usage.querySelector<HTMLProgressElement>(
    '#usage-boards-meter',
  )!;
  const storageText = usage.querySelector<HTMLElement>('#usage-storage')!;
  const storageMeter = usage.querySelector<HTMLProgressElement>(
    '#usage-storage-meter',
  )!;
  const usageNote = usage.querySelector<HTMLElement>('#usage-note')!;
  let request = 0;
  async function refreshUsage() {
    const current = ++request;
    usage.hidden = !owner;
    meter.hidden = true;
    storageText.hidden = true;
    storageMeter.hidden = true;
    count.textContent = '';
    storageText.textContent = '';
    if (!owner || !bar.getClientRects().length) return;
    count.textContent = 'Loading usage…';
    try {
      const response = await fetch('/v1/usage', {
        headers: { 'X-Bordje-Account': owner },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error();
      const {
        boards,
        limit,
        bytesUsed,
        bytesLimit,
        bytesRemaining,
        maxBoardBytes,
      } = (await response.json()) as {
        boards: number;
        limit: number;
        bytesUsed?: number;
        bytesLimit?: number;
        bytesRemaining?: number;
        maxBoardBytes?: number;
      };
      if (current !== request) return;
      if (
        !Number.isSafeInteger(boards) ||
        boards < 0 ||
        !Number.isSafeInteger(limit) ||
        limit < 1
      )
        throw new Error();
      count.textContent = boards + ' of ' + limit + ' cloud boards';
      meter.max = limit;
      meter.value = boards;
      meter.hidden = false;
      if (
        Number.isSafeInteger(bytesUsed) &&
        bytesUsed! >= 0 &&
        Number.isSafeInteger(bytesLimit) &&
        bytesLimit! >= 1
      ) {
        const remaining =
          Number.isSafeInteger(bytesRemaining) && bytesRemaining! >= 0
            ? bytesRemaining!
            : Math.max(0, bytesLimit! - bytesUsed!);
        storageText.textContent =
          formatCloudBytes(bytesUsed!) +
          ' of ' +
          formatCloudBytes(bytesLimit!) +
          ' used · ' +
          formatCloudBytes(remaining) +
          ' remaining';
        storageMeter.max = bytesLimit!;
        storageMeter.value = Math.min(bytesUsed!, bytesLimit!);
        storageText.hidden = false;
        storageMeter.hidden = false;
        if (Number.isSafeInteger(maxBoardBytes) && maxBoardBytes! >= 1)
          usageNote.textContent =
            'Up to ' +
            formatCloudBytes(maxBoardBytes!) +
            ' per board within your ' +
            formatCloudBytes(bytesLimit!) +
            ' allowance. Embedded images count toward storage.';
      }
    } catch {
      if (current === request) {
        count.textContent = 'Cloud usage unavailable';
        storageText.hidden = true;
        storageMeter.hidden = true;
      }
    }
  }
  bar.addEventListener('account-visible', () => void refreshUsage());
  const library = connectLibrary(
    bar,
    () => void restore(),
    () => void refreshUsage(),
  );
  const channel = new BroadcastChannel('bordje-session');
  let signedIn = false;
  let revision = 0;
  let signingOut = false;

  const methods = bar.querySelector<HTMLElement>('#sign-in-methods')!;
  const names = { github: 'GitHub', google: 'Google', microsoft: 'Microsoft' };
  const providerIcons: Partial<Record<keyof typeof names, SVGElement>> = {};
  for (const key of Object.keys(names) as (keyof typeof names)[]) {
    const icon = bar.querySelector<SVGElement>(`a[href="/v1/auth/${key}"] svg`);
    if (icon) providerIcons[key] = icon;
  }
  function cloneIcon(provider: string) {
    const icon = providerIcons[provider as keyof typeof names];
    return icon ? (icon.cloneNode(true) as SVGElement) : undefined;
  }
  function providerFromId(id: string) {
    if (id.startsWith('github:')) return 'github';
    if (id.startsWith('google:')) return 'google';
    if (id.startsWith('microsoft:')) return 'microsoft';
    return '';
  }
  function renderMethods(
    data?: unknown,
    current?: unknown,
    fallback?: { unavailable?: boolean; provider?: string; login?: string },
  ) {
    methods.hidden = true;
    methods.replaceChildren();
    if (!signedIn) return;
    methods.hidden = false;
    const heading = document.createElement('h3');
    heading.textContent = 'Sign-in methods';
    methods.append(heading);
    const available =
      !fallback?.unavailable &&
      Array.isArray(data) &&
      typeof current === 'string' &&
      data.some((item) => item?.id === current);
    if (!available) {
      const notice = document.createElement('p');
      notice.className = 'methods-unavailable';
      notice.setAttribute('role', 'status');
      notice.textContent =
        'Sign-in method linking is temporarily unavailable. Try reopening Account shortly.';
      methods.append(notice);
    }
    const knownProvider = fallback?.provider || currentProvider;
    const knownLogin = fallback?.login ?? currentLogin;
    for (const [provider, name] of Object.entries(names)) {
      const icon = cloneIcon(provider);
      const item = available
        ? data.find((entry) => entry?.provider === provider)
        : undefined;
      if (item || (!available && provider === knownProvider)) {
        const row = document.createElement('div');
        row.className = 'provider-row';
        const info = document.createElement('div');
        info.className = 'provider-info';
        if (icon) info.append(icon);
        const meta = document.createElement('div');
        meta.className = 'provider-meta';
        const title = document.createElement('span');
        title.className = 'provider-title';
        const active = item ? item.id === current : true;
        title.textContent = active ? name + ' · Signed in' : name + ' · Linked';
        meta.append(title);
        const loginText = item ? item.login : knownLogin;
        if (typeof loginText === 'string' && loginText.trim()) {
          const detail = document.createElement('small');
          detail.textContent = loginText.trim();
          meta.append(detail);
        }
        info.append(meta);
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'Unlink';
        button.setAttribute('aria-label', 'Unlink ' + name);
        if (!available) {
          button.disabled = true;
          button.title = 'Sign-in method linking is temporarily unavailable.';
        } else if (data.length === 1) {
          button.disabled = true;
          button.title = 'Link another sign-in method first.';
        } else {
          button.onclick = () => {
            void unlink(
              item.id,
              name + (loginText ? ' · ' + loginText : ''),
              item.id === current,
            );
          };
        }
        row.append(info, button);
        methods.append(row);
      } else {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'provider-button';
        if (icon) button.append(icon);
        const text = document.createElement('span');
        text.textContent = 'Link ' + name + ' account';
        button.append(text);
        if (!available) {
          button.disabled = true;
          button.title = 'Sign-in method linking is temporarily unavailable.';
        } else {
          button.onclick = () => void link(provider, name, current);
        }
        methods.append(button);
      }
    }
  }

  function report(message: string) {
    error.textContent = message;
    error.hidden = false;
  }

  async function link(provider: string, name: string, current: string) {
    if (
      !confirm(
        'Link ' +
          name +
          ' to this account? Verify ' +
          identity +
          ' first, then choose your ' +
          name +
          ' account. Both will have full access to your cloud boards. If that ' +
          name +
          ' account already owns a Bordje account, you will be asked to confirm merging it into this account.',
      )
    )
      return;
    const popup = signInWindow();
    if (!popup) return report('Allow popups to link a sign-in method.');
    popup.opener = null;
    error.hidden = true;
    try {
      const response = await fetch('/v1/identities/' + provider, {
        method: 'POST',
        headers: { 'X-Bordje-Identity': current },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error();
      const { url } = await response.json();
      const target = new URL(url);
      if (
        ![
          'https://github.com',
          'https://accounts.google.com',
          'https://login.microsoftonline.com',
        ].includes(target.origin)
      )
        throw new Error();
      popup.location.replace(target.href);
    } catch {
      popup.close();
      report('Could not start linking. Check your session and try again.');
      void restore();
    }
  }

  async function unlink(id: string, name: string, active: boolean) {
    if (active && !library.canLeave()) return;
    if (
      !confirm(
        'Unlink ' +
          name +
          '? All sessions using it will end' +
          (active ? ', including this one' : '') +
          '. Your boards will stay with the remaining sign-in methods.',
      )
    )
      return;
    error.hidden = true;
    try {
      const response = await fetch('/v1/identities/' + encodeURIComponent(id), {
        method: 'DELETE',
        headers: { 'X-Bordje-Account': owner },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (response.status !== 204) throw new Error();
      channel.postMessage('changed');
    } catch {
      report(
        'Could not unlink. Check your sign-in methods and keep at least one linked.',
      );
    }
    await restore();
  }

  function show(message: string, active: boolean, id?: string) {
    if (!active || id) {
      if (owner !== (id ?? '')) error.hidden = true;
      owner = id ?? '';
      identity = message;
      library.identify(id);
      void refreshUsage();
    }
    signedIn = active;
    if (!active) {
      currentProvider = '';
      currentLogin = '';
      display();
      renderMethods();
    }
    remove.hidden = !owner;
    label.textContent = message;
    providers.forEach((link) => {
      link.hidden = active;
    });
    logout.hidden = !active;
  }

  async function restore() {
    if (signingOut) return;
    const current = ++revision;
    try {
      const response = await fetch('/v1/session', {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (current !== revision) return;
      if (response.status === 401) {
        show(
          signedIn ? 'Session ended. Sign in again.' : 'Guest · Browser draft',
          false,
        );
        return;
      }
      if (response.status !== 200) throw new Error();
      const user: unknown = await response.json();
      if (current !== revision) return;
      if (
        !user ||
        typeof user !== 'object' ||
        !('id' in user) ||
        typeof user.id !== 'string' ||
        !user.id
      )
        throw new Error();
      const provider = 'provider' in user ? user.provider : undefined;
      const prefix =
        provider === 'google'
          ? 'Google · '
          : provider === 'microsoft'
            ? 'Microsoft · '
            : '@';
      const login =
        'login' in user && typeof user.login === 'string'
          ? user.login.trim()
          : '';
      const fullName =
        'displayName' in user && typeof user.displayName === 'string'
          ? user.displayName.trim()
          : '';
      const identity = login ? prefix + login : 'Signed in';
      currentProvider =
        typeof provider === 'string' && provider in names
          ? provider
          : providerFromId(user.id);
      currentLogin = login;
      show(identity, true, user.id);
      renderMethods(
        'identities' in user ? user.identities : undefined,
        'identityId' in user ? user.identityId : undefined,
        { provider: currentProvider, login: currentLogin },
      );
      display(
        fullName || login || identity,
        'avatar' in user ? user.avatar : undefined,
      );
    } catch {
      // Static deployments without a session endpoint remain guest-only.
      if (current === revision) {
        show(
          'Could not verify session. Draft stays in this browser.',
          signedIn,
        );
        if (signedIn)
          renderMethods(undefined, undefined, {
            unavailable: true,
            provider: currentProvider,
            login: currentLogin,
          });
      }
    }
  }

  async function endSession(deleting: boolean) {
    if (signingOut || !owner) return;
    if (deleting) {
      if (!library.canDelete()) {
        error.textContent =
          'Finish saving or download pending edits before deleting your account.';
        error.hidden = false;
        return;
      }
      if (
        !confirm(
          'Permanently delete the Bordje account for ' +
            identity +
            '?\n\n' +
            'All its cloud boards will be deleted and all devices signed out. This cannot be undone. Deleted data can remain in database recovery copies for up to seven days.\n\n' +
            'All linked sign-in methods will be removed. Your provider accounts are unaffected. Browser drafts, local recovery copies and downloads stay on your devices.',
        )
      )
        return;
    } else if (!library.canLeave()) return;
    error.hidden = true;
    signingOut = true;
    remove.disabled = logout.disabled = true;
    ++revision;
    try {
      const response = await fetch(deleting ? '/v1/account' : '/v1/logout', {
        method: deleting ? 'DELETE' : 'POST',
        headers: deleting ? { 'X-Bordje-Account': owner } : {},
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (response.status !== 204) throw new Error();
      if (deleting) library.deleted();
      show(
        deleting
          ? 'Account deleted. Guest · Browser draft'
          : 'Guest · Browser draft',
        false,
      );
      channel.postMessage('changed');
    } catch {
      error.textContent = deleting
        ? 'Deletion unconfirmed. Check your account and try again.'
        : 'Sign-out unconfirmed. Try again.';
      error.hidden = false;
    } finally {
      remove.disabled = logout.disabled = signingOut = false;
    }
  }
  logout.onclick = () => void endSession(false);
  remove.onclick = () => void endSession(true);
  // A tab may stay focused throughout sign-in. Never trust a broadcast as identity.
  channel.onmessage = () => void restore();
  window.addEventListener('focus', restore);
  window.addEventListener('online', restore);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) void restore();
  });
  void restore();
  return library;
}

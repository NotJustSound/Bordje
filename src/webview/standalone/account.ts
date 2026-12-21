import { connectLibrary } from './cloud';
// The editor stays mounted while OAuth runs in a separate tab.
export function connectAccount(bar: HTMLElement) {
  const label = bar.querySelector('span')!;
  const providers = bar.querySelectorAll('a');
  const logout = bar.querySelector<HTMLButtonElement>('#logout')!;
  const remove = bar.querySelector<HTMLButtonElement>('#delete-account')!;
  const error = bar.querySelector<HTMLElement>('#account-error')!;
  let owner = '';
  let identity = '';
  const library = connectLibrary(bar, () => void restore());
  const channel = new BroadcastChannel('bordje-session');
  let signedIn = false;
  let revision = 0;
  let signingOut = false;

  function show(message: string, active: boolean, id?: string) {
    if (!active || id) {
      if (owner !== (id ?? '')) error.hidden = true;
      owner = id ?? '';
      identity = message;
      library.identify(id);
    }
    remove.hidden = !owner;
    signedIn = active;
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
        !user.id ||
        !('login' in user) ||
        typeof user.login !== 'string' ||
        !user.login
      )
        throw new Error();
      const provider = 'provider' in user ? user.provider : undefined;
      const prefix =
        provider === 'google'
          ? 'Google · '
          : provider === 'microsoft'
            ? 'Microsoft · '
            : '@';
      show(prefix + user.login, true, user.id);
    } catch {
      // Static deployments without a session endpoint remain guest-only.
      if (current === revision)
        show(
          'Could not verify session. Draft stays in this browser.',
          signedIn,
        );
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
            'All its cloud boards will be deleted and all devices signed out. This cannot be undone. Backups may retain copies for up to 30 days.\n\n' +
            'Your provider account is unaffected. Browser drafts, local recovery copies and downloads stay on your devices.',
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

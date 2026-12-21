import { connectLibrary } from './cloud';
// The editor stays mounted while OAuth runs in a separate tab.
export function connectAccount(bar: HTMLElement) {
  const label = bar.querySelector('span')!;
  const providers = bar.querySelectorAll('a');
  const logout = bar.querySelector<HTMLButtonElement>('#logout')!;
  const library = connectLibrary(bar, () => void restore());
  const channel = new BroadcastChannel('bordje-session');
  let signedIn = false;
  let revision = 0;
  let signingOut = false;

  function show(message: string, active: boolean, id?: string) {
    if (!active || id) library.identify(id);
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

  logout.addEventListener('click', async () => {
    if (!library.canLeave()) return;
    signingOut = true;
    logout.disabled = true;
    ++revision;
    try {
      const response = await fetch('/v1/logout', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (response.status !== 204) throw new Error();
      show('Guest · Browser draft', false);
      channel.postMessage('changed');
    } catch {
      show('Sign-out unconfirmed. Try again.', true);
    } finally {
      logout.disabled = signingOut = false;
    }
  });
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

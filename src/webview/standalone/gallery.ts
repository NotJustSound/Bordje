import { thumbnail } from './preview';
import type { BoardRole, Client } from './sync';

export interface Summary {
  boardId: string;
  revision: string;
  modified: number;
  name: string;
  role?: BoardRole;
}
function elapsed(modified: number) {
  const minutes = Math.floor((Date.now() - modified) / 60000);
  if (minutes < 1) return 'edited just now';
  const [n, unit] =
    minutes < 60
      ? [minutes, 'minute']
      : minutes < 1440
        ? [Math.floor(minutes / 60), 'hour']
        : [Math.floor(minutes / 1440), 'day'];
  return 'edited ' + n + ' ' + unit + (n === 1 ? '' : 's') + ' ago';
}

export function gallery(dialog: HTMLDialogElement, list: HTMLElement) {
  const cache = new Map<string, string>();
  const visible = new Set<HTMLElement>();
  const pending = new Map<HTMLElement, () => Promise<void>>();
  let rendering = false;
  async function render() {
    if (rendering) return;
    rendering = true;
    try {
      for (const element of visible) {
        const load = pending.get(element);
        if (!load) continue;
        pending.delete(element);
        observer.unobserve(element);
        visible.delete(element);
        await load();
      }
    } finally {
      rendering = false;
    }
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const target = entry.target as HTMLElement;
        if (entry.isIntersecting && pending.has(target)) visible.add(target);
        else visible.delete(target);
      }
      void render();
    },
    { root: dialog },
  );
  const menu = document.createElement('div');
  menu.className = 'context-menu';
  let trigger: HTMLButtonElement | undefined;
  function dismiss() {
    menu.remove();
    menu.replaceChildren();
    trigger?.setAttribute('aria-expanded', 'false');
    trigger = undefined;
  }
  dialog.addEventListener('pointerdown', (event) => {
    if (
      !menu.contains(event.target as Node) &&
      !trigger?.contains(event.target as Node)
    )
      dismiss();
  });
  dialog.addEventListener('keydown', (event) => {
    if (!trigger) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      trigger.focus();
      dismiss();
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const buttons = Array.from(menu.querySelectorAll('button'));
      const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[
        (i + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) %
          buttons.length
      ].focus();
    }
  });
  menu.addEventListener('focusout', (event) => {
    if (
      event.relatedTarget instanceof Node &&
      !menu.contains(event.relatedTarget) &&
      event.relatedTarget !== trigger
    )
      dismiss();
  });
  dialog
    .querySelector('.settings-content')!
    .addEventListener('scroll', dismiss);
  function clear() {
    dismiss();
    observer.disconnect();
    pending.clear();
    visible.clear();
    list.replaceChildren();
  }
  dialog.addEventListener('close', () => {
    if (!dialog.open) clear();
  });
  function card(
    api: Client,
    item: Summary,
    open: () => void,
    actions: Record<string, () => void>,
  ) {
    const section = document.createElement('section');
    const control = document.createElement('button');
    control.className = 'board-card';
    control.setAttribute('aria-label', 'Open ' + item.name);
    control.onclick = open;
    const preview = document.createElement('span');
    preview.className = 'board-preview';
    preview.textContent = 'Loading…';
    const title = document.createElement('strong');
    title.textContent = item.name;
    title.title = item.name;
    const time = document.createElement('small');
    const rolePrefix =
      item.role === 'viewer'
        ? 'View only · '
        : item.role === 'editor'
          ? 'Can edit · '
          : '';
    time.textContent = rolePrefix + elapsed(item.modified);
    time.title = new Date(item.modified).toLocaleString();
    control.append(preview, title, time);
    const more = document.createElement('button');
    more.className = 'toolbar-button';
    more.textContent = '•••';
    more.setAttribute('aria-label', 'Actions for ' + item.name);
    more.setAttribute('aria-expanded', 'false');
    function show(x: number, y: number) {
      dismiss();
      if (more.disabled) return;
      trigger = more;
      more.setAttribute('aria-expanded', 'true');
      for (const [text, handler] of Object.entries(actions)) {
        const action = document.createElement('button');
        action.textContent = text;
        action.onclick = () => {
          dismiss();
          more.focus({ preventScroll: true });
          handler();
        };
        menu.append(action);
      }
      dialog.append(menu);
      menu.style.left =
        Math.max(0, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px';
      menu.style.top =
        Math.max(0, Math.min(y, innerHeight - menu.offsetHeight - 8)) + 'px';
      menu.querySelector('button')!.focus({ preventScroll: true });
    }
    more.onclick = () => {
      if (trigger === more) return dismiss();
      const box = more.getBoundingClientRect();
      show(box.left, box.bottom);
    };
    section.oncontextmenu = (event) => {
      event.preventDefault();
      show(event.clientX, event.clientY);
    };
    section.append(control, more);
    list.append(section);
    const key = item.boardId + ':' + item.revision;
    function display(data: string) {
      if (!data) {
        preview.textContent = 'Empty board';
        return;
      }
      const image = new Image();
      image.alt = '';
      image.src = 'data:image/png;base64,' + data;
      preview.replaceChildren(image);
    }
    if (cache.has(key)) display(cache.get(key)!);
    else {
      pending.set(preview, async () => {
        try {
          const snapshot = await api.snapshot('GET', item.boardId);
          if (!preview.isConnected || !dialog.open) return;
          const data = await thumbnail(snapshot.board);
          if (!api.active || !preview.isConnected) return;
          if (cache.size >= 100) cache.delete(cache.keys().next().value!);
          cache.set(item.boardId + ':' + snapshot.revision, data);
          display(data);
        } catch {
          preview.textContent = 'Preview unavailable';
        }
      });
      observer.observe(preview);
    }
  }
  return {
    card,
    clear,
    forget() {
      clear();
      cache.clear();
    },
  };
}

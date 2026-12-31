import type { BoardMember } from '../../board/cloud';

type Role = BoardMember['role'];
export const permission = { viewer: 'Can view', editor: 'Can edit' };
const paths = {
  viewer: 'M2 12Q12 -3 22 12Q12 27 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  editor: 'm16 3 5 5-12 12-6 1 1-6Z M13 6l5 5',
  copy: 'M7 16H3V3h13v4 M8 8h13v13H8Z',
  trash: 'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7',
  check: 'm4 12 5 5L20 6',
  close: 'M5 5l14 14M19 5 5 19',
  block: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M5 5l14 14',
  undo: 'M9 7 4 12l5 5 M5 12h8a6 6 0 0 1 6 6',
};

export type ShareIcon = keyof typeof paths;

export function icon(name: ShareIcon) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}

export function iconButton(name: ShareIcon, label: string, click: () => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'toolbar-button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(icon(name));
  button.onclick = click;
  return button;
}

export function permissionSelect(
  label: string,
  role: Role,
  change: (role: Role) => void,
) {
  const select = document.createElement('select');
  select.className = 'share-permission';
  select.setAttribute('aria-label', label);
  // Customizable selects show the icon alone when closed. Native pickers
  // without this support still have both text labels and keyboard controls.
  const face = document.createElement('button');
  face.type = 'button';
  select.append(face);
  for (const value of ['viewer', 'editor'] as const) {
    const option = new Option(permission[value], value);
    option.prepend(icon(value));
    select.append(option);
  }
  function display(value: Role) {
    select.value = value;
    select.title = permission[value];
    face.replaceChildren(icon(value));
  }
  display(role);
  select.onchange = () => {
    const value = select.value === 'editor' ? 'editor' : 'viewer';
    display(value);
    change(value);
  };
  return select;
}

export function attachCopyButton(
  input: HTMLInputElement,
  id: string,
  label: string,
) {
  let timer: number | undefined;
  const button = iconButton('copy', label, async () => {
    const url = input.value;
    try {
      await navigator.clipboard.writeText(url);
      if (input.value !== url) return;
      clearTimeout(timer);
      button.title = 'Copied';
      button.replaceChildren(icon('check'));
      timer = window.setTimeout(reset, 1500);
    } catch {
      if (input.value === url) input.select();
    }
  });
  function reset() {
    clearTimeout(timer);
    button.title = label;
    button.replaceChildren(icon('copy'));
  }
  button.id = id;
  input.after(button);
  return reset;
}

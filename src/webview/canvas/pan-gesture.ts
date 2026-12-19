import { useRef, type MouseEvent, type PointerEvent } from 'react';
import type { MenuTarget } from './context-menu';

export function usePanGesture(openMenu: (menu: MenuTarget) => void) {
  const rightPress = useRef<{ menu?: MenuTarget } | undefined>(undefined);
  const dragged = useRef(false);

  function start(event: PointerEvent) {
    dragged.current = false;
    rightPress.current = event.button === 2 ? {} : undefined;
    if (event.button !== 0) return true;
    // React Flow makes the pane draggable while its Space shortcut is active.
    // Stop pointer-based editing (e.g. moving a label) before mousedown.
    if (!(event.target as Element).closest('.react-flow__pane.draggable'))
      return false;
    event.stopPropagation();
    return true;
  }

  function onMouseDownCapture(event: MouseEvent) {
    const target = event.target as Element;
    const pane = target.closest('.react-flow__pane');
    if (
      !pane ||
      (event.button !== 2 &&
        !(event.button === 0 && pane.classList.contains('draggable')))
    )
      return;
    if (
      !target.closest('.nopan') ||
      target.closest('input, textarea, button, [contenteditable]')
    )
      return;
    // React Flow accepts middle drags over nodes and edges, but filters
    // right and Space drags there. Give its zoom handler the same press on
    // the pane so it owns the whole drag, including release outside the graph.
    event.stopPropagation();
    event.preventDefault();
    pane.dispatchEvent(new MouseEvent('mousedown', event.nativeEvent));
  }

  // Browsers deliver contextmenu either on press or on release. Defer a
  // press-time menu and suppress a release-time menu after a right drag.
  function showMenu(menu: MenuTarget) {
    if (rightPress.current) rightPress.current.menu = menu;
    else openMenu(menu);
  }

  function onPointerUpCapture(event: PointerEvent) {
    if (event.button !== 2) return;
    if (!dragged.current && rightPress.current?.menu)
      openMenu(rightPress.current.menu);
    rightPress.current = undefined;
  }

  function onMove() {
    if (rightPress.current) dragged.current = true;
  }

  function onContextMenuCapture(event: MouseEvent) {
    if (event.button === 2 && dragged.current) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function onPointerCancelCapture() {
    rightPress.current = undefined;
  }

  return {
    start,
    showMenu,
    handlers: {
      onMouseDownCapture,
      onPointerUpCapture,
      onPointerCancelCapture,
      onMove,
      onContextMenuCapture,
    },
  };
}

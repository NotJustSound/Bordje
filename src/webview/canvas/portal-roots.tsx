import { useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useStoreApi } from '@xyflow/react';

type PortalRoots = { viewport: Element | null; labels: Element | null };
type CanvasStore = ReturnType<typeof useStoreApi>;
const emptyRoots: PortalRoots = { viewport: null, labels: null };

function createRegistry(store: CanvasStore) {
  const listeners = new Set<() => void>();
  let canvas: HTMLElement | null = null;
  let roots = emptyRoots;
  let prepared = false;
  let observer: MutationObserver | undefined;
  let unsubscribe: (() => void) | undefined;

  const refresh = () => {
    const viewportValid = roots.viewport && canvas?.contains(roots.viewport);
    const labelsValid = roots.labels && canvas?.contains(roots.labels);
    if (viewportValid && labelsValid) return;
    const viewport = viewportValid
      ? roots.viewport
      : (canvas?.querySelector('.react-flow__viewport-portal') ?? null);
    const labels = labelsValid
      ? roots.labels
      : (canvas?.querySelector('.react-flow__edgelabel-renderer') ?? null);
    if (viewport === roots.viewport && labels === roots.labels) return;
    roots = { viewport, labels };
    for (const listener of listeners) listener();
  };
  const connect = (next: HTMLElement | null) => {
    observer?.disconnect();
    observer = undefined;
    canvas = next;
    refresh();
    if (canvas) {
      observer = new MutationObserver(refresh);
      observer.observe(canvas, { childList: true, subtree: true });
    }
  };

  return {
    // Prepare a first render before subscribing, as the native portals do. This
    // only reads DOM while inactive; getSnapshot itself stays side-effect free.
    // Aborted renders acquire no observer or store subscription.
    prepare() {
      if (listeners.size) return;
      const next = store.getState().domNode;
      if (
        !prepared ||
        next !== canvas ||
        (roots.viewport && !next?.contains(roots.viewport)) ||
        (roots.labels && !next?.contains(roots.labels))
      ) {
        canvas = next;
        roots = emptyRoots;
        refresh();
        prepared = true;
      }
    },
    snapshot: () => roots,
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (listeners.size === 1) {
        // Only this callback runs on ordinary store updates, independently of
        // relationship count. Portal subscribers hear only changed targets.
        unsubscribe = store.subscribe((state) => {
          if (state.domNode !== canvas) connect(state.domNode);
        });
        connect(store.getState().domNode);
      }
      return () => {
        listeners.delete(listener);
        if (!listeners.size) {
          unsubscribe?.();
          observer?.disconnect();
          unsubscribe = undefined;
          observer = undefined;
          canvas = null;
          roots = emptyRoots;
          prepared = false;
        }
      };
    },
  };
}

const registries = new WeakMap<
  CanvasStore['getState'],
  ReturnType<typeof createRegistry>
>();
function usePortalRoots() {
  const store = useStoreApi();
  // useStoreApi's wrapper is local to each hook; getState identifies the actual
  // owning store, matching the connection-label registry's canvas identity.
  let registry = registries.get(store.getState);
  if (!registry) {
    registry = createRegistry(store);
    registries.set(store.getState, registry);
  }
  registry.prepare();
  return useSyncExternalStore(registry.subscribe, registry.snapshot);
}

export function ViewportPortal({ children }: { children: ReactNode }) {
  const { viewport } = usePortalRoots();
  return viewport ? createPortal(children, viewport) : null;
}

export function EdgeLabelRenderer({ children }: { children: ReactNode }) {
  const { labels } = usePortalRoots();
  return labels ? createPortal(children, labels) : null;
}

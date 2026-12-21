import { useStore } from '@xyflow/react';
import { useContext } from 'react';
import { ActionsContext } from './canvas-actions';

type Bounds = { left: number; top: number; right: number; bottom: number };

// Keep Flow's measurement, selection and routing graph intact. Subscribe only
// to the boolean so moving within the overscan does not redraw each item.
export function useVisible(id: string, intersects: (view: Bounds) => boolean) {
  const actions = useContext(ActionsContext);
  return useStore((state) => {
    if (
      !actions?.cull ||
      actions.editing === id ||
      !state.width ||
      !state.height ||
      state.nodeLookup.get(id)?.selected ||
      state.edgeLookup.get(id)?.selected ||
      actions.routeDrafts.has(id) ||
      actions.movingRoutes.has(id)
    )
      return true;
    const [x, y, zoom] = state.transform;
    // A zoom step near Fit View sweeps many more objects across a boundary.
    // Keep a wider buffer there to avoid repeatedly mounting entire rows.
    const margin = Math.max(240, 160 / zoom);
    return intersects({
      left: (-margin - x) / zoom,
      top: (-margin - y) / zoom,
      right: (state.width + margin - x) / zoom,
      bottom: (state.height + margin - y) / zoom,
    });
  });
}

export function overlaps(
  view: Bounds,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  return (
    x <= view.right &&
    y <= view.bottom &&
    x + width >= view.left &&
    y + height >= view.top
  );
}

import { useEffect, useRef } from 'react';
import { useStore } from '@xyflow/react';

export function ZoomRasterization() {
  const zoom = useStore((state) => state.transform[2]);
  const domNode = useStore((state) => state.domNode);
  const previousZoom = useRef(zoom);
  useEffect(() => {
    if (previousZoom.current === zoom) return;
    previousZoom.current = zoom;
    const viewport = domNode?.querySelector<HTMLElement>(
      '.react-flow__viewport',
    );
    if (!viewport) return;
    const previousHint = viewport.style.willChange;
    let firstFrame = 0;
    let secondFrame = 0;
    // Wait for wheel/pinch and animated zoom to settle. Keep the hint cleared
    // through one paint so Chromium rasterizes at the final scale, then restore
    // the compositing hint used for stable panning.
    const timer = window.setTimeout(() => {
      viewport.style.willChange = 'auto';
      firstFrame = requestAnimationFrame(() => {
        secondFrame = requestAnimationFrame(() => {
          viewport.style.willChange = previousHint;
        });
      });
    }, 120);
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(firstFrame);
      cancelAnimationFrame(secondFrame);
      viewport.style.willChange = previousHint;
    };
  }, [zoom, domNode]);
  return null;
}

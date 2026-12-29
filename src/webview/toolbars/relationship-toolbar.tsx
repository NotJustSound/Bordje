import { ColourButton } from '../controls/colour-button';
import { LineStyleButton, LineStyleOptions } from '../controls/line-style';
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import type { ToolbarHotkeyHandle } from './object-toolbar';
import { createPortal } from 'react-dom';
import { useStore } from '@xyflow/react';
import {
  connectorMarker,
  connectorMarkers,
  type Connector,
  type ConnectorMarker,
  type ConnectorVisual,
} from '../../board/model';
import { varied } from './selection-tabs';
import { ColourPalette } from '../controls/colour-palette';
import { useThemeColours } from '../controls/theme-colours';

const markerNames: Record<ConnectorMarker, string> = {
  none: 'None',
  arrow: 'Arrow',
  triangle: 'Hollow triangle',
  'diamond-open': 'Hollow diamond',
  'diamond-filled': 'Filled diamond',
};

function MarkerPreview({
  marker,
  start = false,
}: {
  marker: ConnectorMarker;
  start?: boolean;
}) {
  if (marker === 'none') return <span>None</span>;
  return (
    <svg viewBox="0 0 40 24" aria-hidden="true">
      <g transform={start ? 'translate(40 0) scale(-1 1)' : undefined}>
        <path d="M3 12H25" />
        {marker === 'arrow' ? (
          <path d="m25 5 9 7-9 7" />
        ) : marker === 'triangle' ? (
          <path d="m25 5 9 7-9 7Z" />
        ) : (
          <path
            d="m20 12 7-6 7 6-7 6Z"
            style={{
              fill:
                marker === 'diamond-filled'
                  ? 'currentColor'
                  : 'var(--vscode-editor-background, #181b22)',
            }}
          />
        )}
      </g>
    </svg>
  );
}

export function RelationshipToolbar({
  connector,
  visual,
  disabled,
  update,
  swap,
  tabs,
  items,
  hotkeyRef,
  returnFocus,
}: {
  connector: Connector;
  visual: ConnectorVisual;
  disabled: boolean;
  update(changes: Partial<ConnectorVisual>): void;
  swap(): void;
  tabs: ReactNode;
  items: { connector: Connector; visual: ConnectorVisual }[];
  hotkeyRef?: RefObject<ToolbarHotkeyHandle | null>;
  returnFocus?: () => void;
}) {
  const toolbar = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const widthInputRef = useRef<HTMLInputElement>(null);
  const canvas = useStore((state) => state.domNode);
  const transform = useStore((state) => state.transform);
  const [popup, setPopup] = useState<
    'start' | 'end' | 'colour' | 'width' | 'style' | 'routing' | 'orientation'
  >();
  const { resolve } = useThemeColours();
  const width = visual.strokeWidth ?? 2;
  const style = visual.lineStyle ?? 'solid';
  const mixed = (key: keyof ConnectorVisual, fallback?: unknown) =>
    varied(items, (item) => item.visual[key] ?? fallback);
  const markerMixed = (side: 'start' | 'end') =>
    varied(items, (item) =>
      connectorMarker(item.visual, item.connector.direction, side),
    );
  const toggle = (next: typeof popup) =>
    setPopup(popup === next ? undefined : next);
  useLayoutEffect(() => {
    const element = toolbar.current;
    const edge = canvas?.querySelector(
      `.react-flow__edge[data-id="${CSS.escape(connector.id)}"]`,
    );
    const path =
      edge?.querySelector<SVGPathElement>('.react-flow__edge-interaction') ??
      edge?.querySelector<SVGPathElement>('.react-flow__edge-path');
    if (!element || !path || !canvas) return;
    const place = () => {
      if (!path.getAttribute('d')) return;
      const length = path.getTotalLength();
      if (!Number.isFinite(length)) return;
      const point = path.getPointAtLength(length / 2);
      const matrix = path.getScreenCTM();
      if (!matrix) return;
      const anchor = new DOMPoint(point.x, point.y).matrixTransform(matrix);
      const minTop = Math.max(12, canvas.getBoundingClientRect().top + 12);
      const height = element.offsetHeight;
      const top = anchor.y - height - 36;
      element.style.left = `${Math.max(12, Math.min(anchor.x - element.offsetWidth / 2, window.innerWidth - element.offsetWidth - 12))}px`;
      const left = Number.parseFloat(element.style.left);
      // Keep objects, detached labels and endpoint/segment controls reachable.
      const obstacles = [
        ...canvas.querySelectorAll(
          '.react-flow__node, .react-flow__edge-textwrapper, [data-connection-controls] button',
        ),
      ]
        .map((item) => item.getBoundingClientRect())
        .filter(
          (box) =>
            box.width &&
            box.height &&
            box.left < left + element.offsetWidth + 16 &&
            box.right > left - 16,
        );
      const clear = (initial: number, above: boolean) => {
        let candidate = initial;
        for (const box of [...obstacles].sort((a, b) =>
          above ? b.top - a.top : a.top - b.top,
        )) {
          if (box.top < candidate + height + 16 && box.bottom + 16 > candidate)
            candidate = above ? box.top - height - 20 : box.bottom + 20;
        }
        return candidate;
      };
      const above = clear(top, true);
      const below = clear(anchor.y + 36, false);
      const preferred =
        above >= minTop
          ? above
          : below + height <= window.innerHeight - 12
            ? below
            : top;
      element.style.top = `${Math.max(minTop, Math.min(preferred, window.innerHeight - height - 12))}px`;
      const popover = element.querySelector<HTMLElement>(
        '.object-toolbar-popover',
      );
      if (popover) {
        const bounds = element.getBoundingClientRect();
        const below = window.innerHeight - bounds.bottom - 20;
        const above = bounds.top - minTop - 8;
        const up = below < popover.scrollHeight && above > below;
        popover.style.top = up ? 'auto' : 'calc(100% + 8px)';
        popover.style.bottom = up ? 'calc(100% + 8px)' : 'auto';
        popover.style.maxHeight = `${Math.max(40, Math.min(420, up ? above : below))}px`;
      }
    };
    place();
    const resize = new ResizeObserver(place);
    resize.observe(element);
    resize.observe(canvas);
    const observer = new MutationObserver(place);
    observer.observe(path, { attributes: true, attributeFilter: ['d'] });
    // Labels render in a separate portal and can move without changing the
    // connection path. Recheck clearance after their DOM geometry settles.
    const labels = canvas.querySelector('.react-flow__edgelabel-renderer');
    if (labels)
      observer.observe(labels, {
        attributes: true,
        attributeFilter: [
          'transform',
          'x',
          'y',
          'width',
          'height',
          'visibility',
        ],
        childList: true,
        subtree: true,
      });
    window.addEventListener('resize', place);
    return () => {
      resize.disconnect();
      observer.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [canvas, connector.id, transform, popup, visual]);
  useLayoutEffect(() => {
    if (!popup) return;
    const dismiss = (event: PointerEvent) => {
      if (!toolbar.current?.contains(event.target as Node)) setPopup(undefined);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [popup]);
  useEffect(() => {
    if (!popup) return;
    if (popup === 'width') {
      widthInputRef.current?.focus({ preventScroll: true });
      widthInputRef.current?.select();
      return;
    }
    if (popup === 'colour') return;
    const container = popoverRef.current;
    const target =
      container?.querySelector<HTMLButtonElement>(
        'button[aria-pressed="true"]:not(:disabled)',
      ) ?? container?.querySelector<HTMLButtonElement>('button:not(:disabled)');
    target?.focus({ preventScroll: true });
  }, [popup]);
  const closePopup = () => {
    setPopup(undefined);
    returnFocus?.();
  };
  useImperativeHandle(hotkeyRef, () => ({
    handleHotkey(stroke: string) {
      if (disabled) return false;
      const key = stroke.toLowerCase();
      if (key === 's') {
        toggle('start');
        return true;
      }
      if (key === 'x') {
        swap();
        return true;
      }
      if (key === 'e') {
        toggle('end');
        return true;
      }
      if (key === 'p') {
        toggle('colour');
        return true;
      }
      if (key === 'w') {
        toggle('width');
        return true;
      }
      if (key === 'l') {
        toggle('style');
        return true;
      }
      if (key === 'y') {
        toggle('routing');
        return true;
      }
      if (key === 'o') {
        toggle('orientation');
        return true;
      }
      return false;
    },
  }));
  const setWidth = (value: number) => {
    if (
      Number.isFinite(value) &&
      value >= 1 &&
      value <= 12 &&
      Number.isInteger(value) &&
      (mixed('strokeWidth', 2) || value !== width)
    )
      update({ strokeWidth: value });
  };
  return createPortal(
    <div
      ref={toolbar}
      tabIndex={-1}
      className="object-toolbar relationship-toolbar nodrag nopan nowheel"
      role="toolbar"
      aria-label="Relationship toolbar"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') closePopup();
      }}
    >
      {tabs}
      <div className="selection-toolbar-controls">
        <button
          type="button"
          data-mixed={markerMixed('start') || undefined}
          aria-label="Line start"
          title="Line start (S)"
          aria-expanded={popup === 'start'}
          disabled={disabled}
          onClick={() => toggle('start')}
        >
          <MarkerPreview
            marker={connectorMarker(visual, connector.direction, 'start')}
            start
          />
        </button>
        <button
          type="button"
          aria-label="Swap line ends"
          title="Swap line ends (X)"
          disabled={disabled}
          onClick={swap}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4" />
          </svg>
        </button>
        <button
          type="button"
          data-mixed={markerMixed('end') || undefined}
          aria-label="Line end"
          title="Line end (E)"
          aria-expanded={popup === 'end'}
          disabled={disabled}
          onClick={() => toggle('end')}
        >
          <MarkerPreview
            marker={connectorMarker(visual, connector.direction, 'end')}
          />
        </button>
        <span className="object-toolbar-divider" />
        <ColourButton
          colour={resolve(visual.color ?? '#ffffff')}
          mixedColour={mixed('color', '#ffffff')}

          data-mixed={
            mixed('color', '#ffffff') ||
            mixed('colourMode', 'custom') ||
            undefined
          }
          aria-label="Line colour"
          title="Colour (P)"
          aria-expanded={popup === 'colour'}
          disabled={disabled}
          onClick={() => toggle('colour')}
        />
        <button
          type="button"
          data-mixed={mixed('strokeWidth', 2) || undefined}
          aria-label="Line thickness"
          title="Thickness (W)"
          aria-expanded={popup === 'width'}
          disabled={disabled}
          onClick={() => toggle('width')}
        >
          {width}
        </button>
        <LineStyleButton
          label="Line appearance"
          value={mixed('lineStyle', 'solid') ? undefined : style}
          expanded={popup === 'style'}
          disabled={disabled}
          toggle={() => toggle('style')}
        />
        <button
          type="button"
          data-mixed={mixed('routing') || undefined}
          aria-label="Routing style"
          title="Routing style (Y)"
          aria-expanded={popup === 'routing'}
          disabled={disabled}
          onClick={() => toggle('routing')}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d={visual.routing === 'elbow' ? 'M4 18h8V6h8' : 'M4 18 20 6'}
            />
          </svg>
        </button>
        <button
          type="button"
          data-mixed={mixed('labelOrientation', 'horizontal') || undefined}
          aria-label="Label orientation"
          title="Label orientation (O)"
          aria-expanded={popup === 'orientation'}
          disabled={disabled}
          onClick={() => toggle('orientation')}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <g
              transform={
                visual.labelOrientation === 'vertical'
                  ? 'rotate(-90 12 12)'
                  : undefined
              }
            >
              <path d="M6 5h12M12 5v14M8 19h8" />
            </g>
          </svg>
        </button>
      </div>
      {popup && (
        <div
          ref={popoverRef}
          className="object-toolbar-popover"
          role="dialog"
          onKeyDown={(event) => {
            if (
              !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(
                event.key,
              ) ||
              popup === 'width' ||
              popup === 'colour'
            )
              return;
            const buttons = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>(
                'button:not(:disabled)',
              ),
            );
            const index = buttons.indexOf(
              document.activeElement as HTMLButtonElement,
            );
            if (index < 0 || !buttons.length) return;
            event.preventDefault();
            const step =
              event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
            buttons[(index + step + buttons.length) % buttons.length].focus();
          }}
          aria-label={
            {
              start: 'Line start shapes',
              end: 'Line end shapes',
              colour: 'Line colours',
              width: 'Line thickness',
              style: 'Line styles',
              routing: 'Routing styles',
              orientation: 'Label orientations',
            }[popup]
          }
        >
          <h3 className="object-toolbar-popover-title">
            {
              {
                start: 'Line start',
                end: 'Line end',
                colour: 'Colour',
                width: 'Thickness',
                style: 'Line style',
                routing: 'Routing style',
                orientation: 'Label orientation',
              }[popup]
            }
          </h3>
          {(popup === 'start' || popup === 'end') && (
            <div className="relationship-options">
              {connectorMarkers.map((marker) => (
                <button
                  key={marker}
                  type="button"
                  aria-label={markerNames[marker]}
                  aria-pressed={
                    connectorMarker(visual, connector.direction, popup) ===
                    marker
                  }
                  disabled={disabled}
                  onClick={() => {
                    update({
                      [popup === 'start' ? 'startMarker' : 'endMarker']: marker,
                    });
                    setPopup(undefined);
                  }}
                >
                  <MarkerPreview marker={marker} start={popup === 'start'} />
                  {marker !== 'none' && <span>{markerNames[marker]}</span>}
                </button>
              ))}
            </div>
          )}
          {popup === 'colour' && (
            <>
              <label>
                Colour follows
                <select
                  aria-label="Line colour rule"
                  value={visual.colourMode ?? 'custom'}
                  disabled={disabled}
                  onChange={(e) =>
                    update({
                      colourMode: e.target
                        .value as ConnectorVisual['colourMode'],
                    })
                  }
                >
                  <option value="custom">Custom</option>
                  <option value="source">Source</option>
                  <option value="target">Target</option>
                </select>
              </label>
              <ColourPalette
                value={visual.color ?? '#ffffff'}
                disabled={disabled}
                onChange={(color) => update({ color, colourMode: 'custom' })}
              />
            </>
          )}
          {popup === 'width' && (
            <div className="relationship-thickness">
              <input
                type="range"
                aria-label="Line thickness slider"
                min="1"
                max="12"
                step="1"
                value={width}
                disabled={disabled}
                onChange={(e) => setWidth(Number(e.target.value))}
              />
              <input
                ref={widthInputRef}
                key={width}
                type="number"
                aria-label="Line thickness value"
                min="1"
                max="12"
                step="1"
                defaultValue={width}
                disabled={disabled}
                onBlur={(e) => {
                  setWidth(e.target.valueAsNumber);
                  e.target.value = String(width);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    setWidth(e.currentTarget.valueAsNumber);
                    closePopup();
                  }
                }}
              />
            </div>
          )}
          {popup === 'style' && (
            <LineStyleOptions
              value={mixed('lineStyle', 'solid') ? undefined : style}
              disabled={disabled}
              change={(lineStyle) => {
                update({ lineStyle });
                setPopup(undefined);
              }}
            />
          )}
          {popup === 'routing' && (
            <div className="relationship-options">
              {(['straight', 'elbow'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={visual.routing === value}
                  disabled={disabled}
                  onClick={() => {
                    update({ routing: value });
                    setPopup(undefined);
                  }}
                >
                  {value === 'straight' ? 'Straight' : 'Elbow'}
                </button>
              ))}
            </div>
          )}
          {popup === 'orientation' && (
            <div className="relationship-options">
              {(['horizontal', 'vertical'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={
                    (visual.labelOrientation ?? 'horizontal') === value
                  }
                  disabled={disabled}
                  onClick={() => {
                    update({ labelOrientation: value });
                    setPopup(undefined);
                  }}
                >
                  {value === 'horizontal' ? 'Horizontal' : 'Vertical'}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>,
    document.body,
  );
}

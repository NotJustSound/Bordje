import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { Board } from '../../board/model';
import {
  legendRows,
  type LegendEntry,
  type LegendRow,
  type LegendSection,
} from '../../board/legend/order';
import type { LegendState, ObjectType } from '../../board/legend/types';
import { groupTypeDefinition } from '../../board/legend/templates';
import { TypeIcon, typeDragMime } from './type-controls';
import {
  type Target,
  type Drag,
  moveLegendRows,
  groupLegendEntries,
} from './legend-reordering';

interface Props {
  board: Board;
  legend: LegendState;
  disabled: boolean;
  selectedType?: string;
  choose(type?: ObjectType): void;
  remove(entries: LegendEntry[]): void;
  edit(type: ObjectType): void;
  create(): void;
  add(type: ObjectType): void;
  organize(rows: LegendRow[]): void;
  open(): void;
  copy(): void;
  paste(): void;
  hide(): void;
}
export function Legend({
  board,
  legend,
  disabled,
  selectedType,
  choose,
  remove,
  edit,
  create,
  add,
  organize,
  open,
  copy,
  paste,
  hide,
}: Props) {
  const locked = disabled || !!legend.error;
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [selection, select] = useState(new Set<LegendEntry>());
  const anchor = useRef<LegendEntry>(undefined);
  const [renaming, rename] = useState<string>();
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    entries?: Set<LegendEntry>;
    section?: LegendSection;
  }>();
  const menuElement = useRef<HTMLDivElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const [target, setTarget] = useState<Target>();
  const drag = useRef<Drag>(undefined);
  const rows = useMemo(
    () => legendRows(board, legend.catalog),
    [board, legend.catalog],
  );
  const types = useMemo(() => {
    const next = new Map<LegendEntry, ObjectType>();
    for (const type of legend.catalog.types) next.set(`type:${type.id}`, type);
    for (const template of board.templates ?? [])
      next.set(`template:${template.id}`, groupTypeDefinition(template));
    return next;
  }, [board.templates, legend.catalog]);
  const visible = rows.flatMap((row) =>
    typeof row === 'string' ? [row] : collapsed.has(row.id) ? [] : row.entries,
  );
  useLayoutEffect(() => {
    const element = menuElement.current;
    if (!menu || !element) return;
    const { width, height } = element.getBoundingClientRect();
    element.style.left =
      Math.max(8, Math.min(menu.x, window.innerWidth - width - 8)) + 'px';
    element.style.top =
      Math.max(8, Math.min(menu.y, window.innerHeight - height - 8)) + 'px';
    element.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const outside = (event: PointerEvent) => {
      if (
        !menuElement.current?.contains(event.target as Node) &&
        !menuTrigger.current?.contains(event.target as Node)
      )
        setMenu(undefined);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [menu]);
  const toggleGroup = (id: string) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const activeSelection = (key: LegendEntry) =>
    selection.has(key)
      ? new Set(visible.filter((entry) => selection.has(entry)))
      : new Set([key]);
  const click = (
    event: MouseEvent<HTMLButtonElement>,
    key: LegendEntry,
    type: ObjectType,
  ) => {
    if (event.shiftKey && anchor.current && visible.includes(anchor.current)) {
      const [a, b] = [
        visible.indexOf(anchor.current),
        visible.indexOf(key),
      ].sort((x, y) => x - y);
      select(new Set(visible.slice(a, b + 1)));
      return;
    }
    anchor.current = key;
    if (event.ctrlKey || event.metaKey) {
      const next = new Set(selection);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      select(next);
      return;
    }
    select(new Set([key]));
    choose(type);
  };
  const dragOver = (event: DragEvent, location: Target) => {
    if (
      !drag.current ||
      locked ||
      ('section' in drag.current && location.section)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    setTarget((previous) =>
      previous?.index === location.index &&
      previous.section === location.section
        ? previous
        : location,
    );
  };
  const endDrag = () => {
    drag.current = undefined;
    setTarget(undefined);
  };
  const drop = (event: DragEvent, location: Target) => {
    if (!drag.current || locked) return;
    event.preventDefault();
    event.stopPropagation();
    const next = moveLegendRows(rows, drag.current, location);
    endDrag();
    if (JSON.stringify(next) !== JSON.stringify(rows)) organize(next);
  };
  const gap = (location: Target) => (
    <li
      key={'gap-' + location.index}
      className={
        'legend-gap' +
        (target?.index === location.index && target.section === location.section
          ? ' legend-gap-active'
          : '')
      }
      aria-hidden="true"
      onDragOver={(event) => dragOver(event, location)}
      onDrop={(event) => drop(event, location)}
    />
  );
  const item = (key: LegendEntry, location: Target) => {
    const type = types.get(key);
    if (!type) return null;
    const landing = (event: DragEvent) => ({
      ...location,
      index:
        location.index +
        Number(
          event.clientY >
            event.currentTarget.getBoundingClientRect().top +
              event.currentTarget.clientHeight / 2,
        ),
    });
    return (
      <li
        key={key}
        onDragOver={(event) => dragOver(event, landing(event))}
        onDrop={(event) => drop(event, landing(event))}
      >
        <button
          className="type-item"
          data-legend-type={type.id}
          disabled={locked}
          draggable={!locked}
          aria-label={'Add ' + type.name}
          aria-pressed={selectedType === type.id || selection.has(key)}
          title={
            (type.description || type.name) +
            '. Click to place. Double-click to edit. Shift+Enter places at center.'
          }
          onDragStart={(event) => {
            const entries = activeSelection(key);
            drag.current = { entries };
            select(entries);
            event.dataTransfer.setData(typeDragMime, type.id);
            event.dataTransfer.effectAllowed = 'copyMove';
          }}
          onDragEnd={endDrag}
          onClick={(event) => click(event, key, type)}
          onDoubleClick={(event) => {
            if (!(event.ctrlKey || event.metaKey || event.shiftKey)) edit(type);
          }}
          onContextMenu={(event) => {
            if (locked) return;
            event.preventDefault();
            const entries = activeSelection(key);
            choose();
            select(entries);
            anchor.current = key;
            setMenu({ x: event.clientX, y: event.clientY, entries });
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && event.shiftKey) {
              event.preventDefault();
              add(type);
            }
            if (event.key === 'F2') edit(type);
          }}
        >
          <TypeIcon type={type} />
          <span>{type.name}</span>
        </button>
      </li>
    );
  };
  const entryActions = (entries: Set<LegendEntry>, section?: LegendSection) => {
    const single = entries.size === 1 ? types.get([...entries][0]) : undefined;
    return [
      [
        'Edit',
        () => {
          if (section) rename(section.id);
          else if (single) edit(single);
        },
        locked || (!section && !single),
      ],
      [
        'Add to group',
        () => {
          const next = groupLegendEntries(rows, entries);
          if (next) organize(next);
        },
        locked,
      ],
      [
        'Remove',
        () => {
          if (section) {
            organize(
              rows.flatMap((row) =>
                row === section ? section.entries : [row],
              ),
            );
          } else {
            select(new Set());
            anchor.current = undefined;
            remove([...entries]);
          }
        },
        locked,
      ],
    ] as const;
  };
  return (
    <section
      className="legend"
      aria-label="Legend"
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setTarget(undefined);
      }}
    >
      <div className="legend-heading">
        <h2 className="section-title">Legend</h2>
        <button
          type="button"
          ref={menuTrigger}
          aria-label="Legend options"
          title="Legend options"
          aria-haspopup="menu"
          aria-expanded={!!menu && !menu.entries}
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            setMenu(
              menu && !menu.entries
                ? undefined
                : { x: box.left, y: box.bottom + 4 },
            );
          }}
        >
          ⋯
        </button>
      </div>
      {legend.error && (
        <p role="alert" className="missing">
          {legend.error}
        </p>
      )}
      <ul className="type-list">
        {rows.map((row, index) => {
          if (typeof row === 'string')
            return [gap({ index }), item(row, { index })];
          const expanded = !collapsed.has(row.id);
          const location = { section: row.id, index: 0 };
          return [
            gap({ index }),
            <li className="legend-group" key={row.id}>
              {renaming === row.id ? (
                <input
                  aria-label="Legend group name"
                  autoFocus
                  maxLength={80}
                  defaultValue={row.name}
                  onBlur={(event) => {
                    const name = event.target.value.trim();
                    if (name !== row.name)
                      organize(
                        rows.map((item) =>
                          typeof item !== 'string' && item.id === row.id
                            ? { ...item, name }
                            : item,
                        ),
                      );
                    rename(undefined);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                    if (event.key === 'Escape') {
                      event.currentTarget.value = row.name;
                      event.currentTarget.blur();
                    }
                  }}
                />
              ) : (
                <button
                  className="section-toggle legend-group-toggle"
                  type="button"
                  draggable={!locked}
                  aria-expanded={expanded}
                  aria-controls={'legend-group-' + row.id}
                  onClick={(event) => {
                    if (event.detail > 1) return;
                    toggleGroup(row.id);
                  }}
                  onContextMenu={(event) => {
                    if (locked) return;
                    event.preventDefault();
                    choose();
                    select(new Set());
                    anchor.current = undefined;
                    setMenu({
                      x: event.clientX,
                      y: event.clientY,
                      section: row,
                      entries: new Set(row.entries),
                    });
                  }}
                  onDoubleClick={() => {
                    if (locked) return;
                    toggleGroup(row.id);
                    rename(row.id);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'F2' && !locked) rename(row.id);
                  }}
                  onDragStart={(event) => {
                    drag.current = { section: row.id };
                    event.dataTransfer.setData(
                      'application/x-bordje-legend-section',
                      row.id,
                    );
                    event.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragEnd={endDrag}
                  onDragOver={(event) =>
                    dragOver(
                      event,
                      drag.current && 'section' in drag.current
                        ? { index }
                        : location,
                    )
                  }
                  onDrop={(event) =>
                    drop(
                      event,
                      drag.current && 'section' in drag.current
                        ? { index }
                        : location,
                    )
                  }
                  title="Double-click to rename"
                >
                  <span className="section-title">
                    {row.name || 'Unnamed group'}
                  </span>
                  <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>
                </button>
              )}
              {target?.section === row.id && !expanded && (
                <div className="legend-gap-active" />
              )}
              <ul
                id={'legend-group-' + row.id}
                className="type-list"
                hidden={!expanded}
              >
                {row.entries.map((entry, index) => [
                  gap({ section: row.id, index }),
                  item(entry, { section: row.id, index }),
                ])}
                {gap({ section: row.id, index: row.entries.length })}
              </ul>
            </li>,
          ];
        })}
        {gap({ index: rows.length })}
      </ul>
      <button
        className="type-add"
        type="button"
        aria-label="New type"
        title="New type"
        disabled={locked}
        onClick={create}
      >
        +
      </button>
      {menu &&
        createPortal(
          <div
            ref={menuElement}
            className="legend-menu"
            role="menu"
            aria-label={
              menu.entries ? 'Legend entry actions' : 'Legend options'
            }
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                setMenu(undefined);
              }
            }}
          >
            {(menu.entries
              ? entryActions(menu.entries, menu.section)
              : ([
                  ['Copy Legend .json', copy, locked],
                  ['Paste Legend .json', paste, locked],
                  ['View Legend .json', open, false],
                  [
                    'Collapse all Groups',
                    () =>
                      setCollapsed(
                        new Set(
                          rows.flatMap((row) =>
                            typeof row === 'string' ? [] : [row.id],
                          ),
                        ),
                      ),
                    false,
                  ],
                  ['Unfold all Groups', () => setCollapsed(new Set()), false],
                  ['Hide Legend', hide, disabled],
                ] as const)
            ).map(([name, action, unavailable]) => (
              <button
                type="button"
                role="menuitem"
                key={name}
                disabled={unavailable}
                onClick={() => {
                  setMenu(undefined);
                  action();
                }}
              >
                {name}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </section>
  );
}

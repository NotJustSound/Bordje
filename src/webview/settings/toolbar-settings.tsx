import { hasWorkspace } from '../vscode-api';
import { useContext, useState } from 'react';
import { isShape, shapeName } from '../../board/rendering/shapes';
import {
  defaultToolbar,
  isDivider,
  toolNames,
  type ToolbarItem,
  type Tool,
} from '../../board/rendering/toolbar';
import { ShapeContext } from '../shapes/shape-library';
import { ToolbarIcon } from '../controls/toolbar-icon';
import { ShapeToolIcon } from '../toolbars/drawing-tools';
export function ToolbarSettings({
  disabled,
  update,
}: {
  disabled: boolean;
  update(items: ToolbarItem[]): void;
}) {
  const { toolbar, shapes } = useContext(ShapeContext);

  const [selected, select] = useState<ToolbarItem>();
  const [drag, setDrag] = useState<ToolbarItem>();
  const [target, setTarget] = useState<number>();
  const index = selected ? toolbar.indexOf(selected) : -1;
  function name(item: ToolbarItem) {
    return isDivider(item)
      ? 'Divider'
      : isShape(item)
        ? shapeName(item, shapes)
        : toolNames[item];
  }
  function move(item: ToolbarItem, to: number) {
    const next = toolbar.filter((value) => value !== item);
    next.splice(to, 0, item);
    update(next);
    select(item);
  }
  function end() {
    setDrag(undefined);
    setTarget(undefined);
  }
  return (
    <>
      <h3>Drawing toolbar</h3>
      <p>Drag buttons to reorder, or select one and use the arrow keys.</p>
      <div
        className="toolbar-preview"
        role="group"
        aria-label="Toolbar preview"
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            setTarget(undefined);
        }}
      >
        {toolbar.map((item, i) => (
          <button
            type="button"
            key={item}
            className="toolbar-button"
            title={name(item)}
            aria-label={name(item)}
            aria-pressed={selected === item}
            disabled={disabled}
            draggable={!disabled}
            data-drop={
              target === i
                ? 'before'
                : i === toolbar.length - 1 && target === toolbar.length
                  ? 'after'
                  : undefined
            }
            onClick={() => select(item)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault();
                move(
                  item,
                  Math.max(0, i + (event.key === 'ArrowLeft' ? -1 : 1)),
                );
              }
            }}
            onDragStart={(event) => {
              event.dataTransfer.setData('text/plain', item);
              event.dataTransfer.effectAllowed = 'move';
              setDrag(item);
            }}
            onDragOver={(event) => {
              if (!drag) return;
              event.preventDefault();
              const bounds = event.currentTarget.getBoundingClientRect();
              setTarget(
                i + Number(event.clientX > bounds.left + bounds.width / 2),
              );
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (drag && target !== undefined)
                move(drag, target - Number(toolbar.indexOf(drag) < target));
              end();
            }}
            onDragEnd={end}
          >
            {isDivider(item) ? (
              <span className="toolbar-separator" />
            ) : isShape(item) ? (
              <ShapeToolIcon shape={item} />
            ) : (
              <ToolbarIcon name={item} />
            )}
          </button>
        ))}
      </div>
      <div className="legend-actions toolbar-edit">
        <button
          disabled={disabled || toolbar.length >= 240}
          onClick={() =>
            move(
              `divider:${crypto.randomUUID()}`,
              index < 0 ? toolbar.length : index + 1,
            )
          }
        >
          Add divider
        </button>
        <button
          disabled={disabled || index < 0 || selected === 'settings'}
          onClick={() => {
            update(toolbar.filter((item) => item !== selected));
            select(undefined);
          }}
        >
          Remove selected
        </button>
        <button disabled={disabled} onClick={() => update(defaultToolbar())}>
          Reset toolbar
        </button>
      </div>
      <fieldset className="shape-group">
        <legend>Controls</legend>
        <div className="shape-choices">
          {(Object.keys(toolNames) as Tool[]).map((tool) => (
            <label key={tool} hidden={!hasWorkspace && tool === 'image'}>
              <input
                type="checkbox"
                checked={toolbar.includes(tool)}
                disabled={
                  disabled ||
                  tool === 'settings' ||
                  (!toolbar.includes(tool) && toolbar.length >= 240)
                }
                onChange={(event) =>
                  update(
                    event.target.checked
                      ? [...toolbar, tool]
                      : toolbar.filter((value) => value !== tool),
                  )
                }
              />
              {toolNames[tool]}
            </label>
          ))}
        </div>
      </fieldset>
    </>
  );
}

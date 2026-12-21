import { hasWorkspace, vscode } from '../vscode-api';
import type { ToolbarItem } from '../../board/rendering/toolbar';
import { ToolbarSettings } from './toolbar-settings';
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  basicShapes,
  isShape,
  flowchartShapes,
  shapeName,
  flowchartDescriptions,
  type Shape,
  type CustomShape,
} from '../../board/rendering/shapes';
import type { Intent } from '../../board/protocol/messages';
import { SettingsEdit, useDelayedEdit, type Setting } from './settings-edit';
import { ToolbarIcon } from '../controls/toolbar-icon';
import { ShapeContext } from '../shapes/shape-library';
import { ShapeArtwork } from '../shapes/shape-artwork';

function ShapeGroupCheckbox({
  name,
  ids,
  order,
  disabled,
  change,
}: {
  name: string;
  ids: readonly Shape[];
  order: Shape[];
  disabled: boolean;
  change(selected: boolean): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const selected = ids.filter((id) => order.includes(id)).length;
  useEffect(() => {
    if (input.current)
      input.current.indeterminate = selected > 0 && selected < ids.length;
  }, [selected, ids.length]);
  return (
    <label className="shape-group-heading">
      <input
        ref={input}
        type="checkbox"
        aria-label={`Select all ${name} shapes`}
        disabled={disabled}
        checked={selected === ids.length}
        onChange={(event) => change(event.target.checked)}
      />
      <span>{name}</span>
    </label>
  );
}
export function SettingsDialog({
  initialTab,
  hotkeys,
  grid,
  appearance,
  disabled,
  send,
  close,
  hostError,
}: {
  initialTab: string;
  hostError?: string;
  disabled: boolean;
  send(intent: Intent): void;
  close(): void;
  hotkeys: ReactNode;
  grid: ReactNode;
  appearance: ReactNode;
}) {
  const [tab, setTab] = useState(initialTab);
  useEffect(() => {
    setTab(initialTab);
    if (initialTab === 'account')
      document.getElementById('settings-tab-' + initialTab)?.focus();
  }, [initialTab]);
  const tabs = [
    { id: 'ui', label: 'UI' },
    { id: 'hotkeys', label: 'Hotkeys' },
  ];
  const account = vscode.account;
  useEffect(() => {
    if (!account) return;
    const select = () => {
      setTab('account');
      document.getElementById('settings-tab-account')?.focus();
    };
    window.addEventListener('bordje-account', select);
    return () => window.removeEventListener('bordje-account', select);
  }, [account]);
  useEffect(() => {
    if (account && tab === 'account')
      account.dispatchEvent(new Event('account-visible'));
  }, [account, tab]);
  if (account) tabs.push({ id: 'account', label: 'Account' });
  const library = useContext(ShapeContext);
  const order = library.toolbar.filter(isShape);
  function update(items: ToolbarItem[]) {
    if (items.join() !== library.toolbar.join())
      edit(
        { type: 'setToolbar', items },
        { type: 'setToolbar', items: library.toolbar },
      );
  }

  const [draft, setDraft] = useState<{
    expected: CustomShape;
    definition: CustomShape;
  }>();

  const [history, setHistory] = useState<Setting[]>([]);
  const pending = useRef<{ inverse?: Setting }>(undefined);
  useEffect(() => {
    if (disabled || !pending.current) return;
    const { inverse } = pending.current;
    pending.current = undefined;
    if (!hostError)
      setHistory((previous) =>
        inverse ? [...previous.slice(-49), inverse] : previous.slice(0, -1),
      );
  }, [disabled, hostError]);
  function edit(next: Setting, inverse: Setting) {
    if (disabled || pending.current) return;
    pending.current = { inverse };
    send(next);
  }
  function undo() {
    if (disabled || pending.current || !history.length) return;
    pending.current = {};
    send(history[history.length - 1]);
  }
  function setOrder(shapes: Shape[]) {
    // Retain every existing control and divider when changing the shape selection.
    const items = library.toolbar.filter(
      (item) => !isShape(item) || shapes.includes(item),
    );
    const additions = shapes.filter((shape) => !order.includes(shape));
    const last = items.reduce(
      (index, item, i) => (isShape(item) ? i : index),
      -1,
    );
    const first = library.toolbar.findIndex(isShape);
    items.splice(
      last >= 0 ? last + 1 : first >= 0 ? first : items.length,
      0,
      ...additions,
    );
    update(items);
  }
  function preset(shapes: readonly Shape[]) {
    const items = library.toolbar.filter((item) => !isShape(item));
    const first = library.toolbar.findIndex(isShape);
    update([
      ...items.slice(0, first < 0 ? items.length : first),
      ...shapes,
      ...(first < 0 ? [] : items.slice(first)),
    ]);
  }
  const delay = useDelayedEdit();
  const current = library.shapes.find(
    (shape) => shape.id === draft?.definition.id,
  );
  const shapeSignature = JSON.stringify(current);
  useEffect(() => {
    if (current) setDraft({ expected: current, definition: current });
  }, [shapeSignature]);
  function changeShape(next: NonNullable<typeof draft>, immediate = false) {
    setDraft(next);
    const { expected, definition } = next;
    delay.cancel();
    if (
      !definition.name.trim() ||
      !Number.isInteger(definition.textInset) ||
      definition.textInset < 0 ||
      definition.textInset > 45
    )
      return;
    const commit = () =>
      edit(
        { type: 'saveShape', expected, definition },
        { type: 'saveShape', expected: definition, definition: expected },
      );
    if (immediate) commit();
    else delay.schedule(commit);
  }
  const groups: { name: string; ids: readonly Shape[] }[] = [
    { name: 'Basic', ids: basicShapes },
    { name: 'Flowchart', ids: flowchartShapes },
    ...(library.shapes.length
      ? [{ name: 'Custom', ids: library.shapes.map((shape) => shape.id) }]
      : []),
  ];
  return (
    <div
      className="shape-manager"
      role="dialog"
      aria-label="Bordje settings"
      onKeyDown={(event) => {
        if (
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === 'z' &&
          !event.shiftKey &&
          !(event.target instanceof HTMLInputElement)
        ) {
          event.preventDefault();
          undo();
        }
      }}
    >
      <div className="settings-header">
        <h2>Settings</h2>
        <button
          className="toolbar-button"
          title="Undo settings change"
          aria-label="Undo settings change"
          disabled={disabled || !history.length}
          onClick={undo}
        >
          <ToolbarIcon name="undo" />
        </button>
        <button
          className="settings-close"
          type="button"
          aria-label="Close"
          onClick={close}
        >
          ×
        </button>
      </div>
      <div
        className="settings-tabs"
        role="tablist"
        aria-label="Settings categories"
      >
        {tabs.map((item, index) => (
          <button
            key={item.id}
            id={`settings-tab-${item.id}`}
            role="tab"
            type="button"
            aria-selected={tab === item.id}
            aria-controls={`settings-panel-${item.id}`}
            tabIndex={tab === item.id ? 0 : -1}
            onClick={() => setTab(item.id)}
            onKeyDown={(event) => {
              const offset =
                event.key === 'ArrowRight'
                  ? 1
                  : event.key === 'ArrowLeft'
                    ? -1
                    : 0;
              if (!offset && event.key !== 'Home' && event.key !== 'End')
                return;
              event.preventDefault();
              const next =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? tabs.length - 1
                    : (index + offset + tabs.length) % tabs.length;
              setTab(tabs[next].id);
              document.getElementById(`settings-tab-${tabs[next].id}`)?.focus();
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="settings-content">
        <SettingsEdit.Provider value={edit}>
          {account && (
            <section
              role="tabpanel"
              id="settings-panel-account"
              aria-labelledby="settings-tab-account"
              hidden={tab !== 'account'}
              ref={(node) => {
                if (node && account.parentElement !== node) {
                  node.append(account);
                  account.hidden = false;
                }
              }}
            />
          )}
          <section
            role="tabpanel"
            id="settings-panel-hotkeys"
            aria-labelledby="settings-tab-hotkeys"
            hidden={tab !== 'hotkeys'}
            tabIndex={0}
          >
            {hotkeys}
          </section>
          <section
            role="tabpanel"
            id="settings-panel-ui"
            aria-labelledby="settings-tab-ui"
            hidden={tab !== 'ui'}
            tabIndex={0}
          >
            {appearance}
            {grid}
            <ToolbarSettings update={update} disabled={disabled} />
            <h3>Shapes</h3>
            <div className="legend-actions">
              <button disabled={disabled} onClick={() => preset(basicShapes)}>
                Basic preset
              </button>
              <button
                disabled={disabled}
                onClick={() => preset(flowchartShapes)}
              >
                Flowchart preset
              </button>
              <button
                disabled={disabled}
                hidden={!hasWorkspace}
                onClick={() => send({ type: 'importSvg' })}
              >
                Import SVG…
              </button>
            </div>
            {library.error && <p role="alert">{library.error}</p>}
            {groups.map((group) => (
              <fieldset
                className="shape-group"
                key={group.name}
                aria-label={group.name}
              >
                <legend>
                  <ShapeGroupCheckbox
                    name={group.name}
                    ids={group.ids}
                    order={order}
                    disabled={disabled}
                    change={(selected) =>
                      setOrder(
                        selected
                          ? [
                              ...order,
                              ...group.ids.filter((id) => !order.includes(id)),
                            ]
                          : order.filter((id) => !group.ids.includes(id)),
                      )
                    }
                  />
                </legend>
                <div className="shape-choices">
                  {group.ids.map((id) => (
                    <label
                      key={id}
                      title={
                        flowchartDescriptions[
                          id as keyof typeof flowchartDescriptions
                        ]
                      }
                    >
                      <input
                        type="checkbox"
                        disabled={disabled}
                        checked={order.includes(id)}
                        onChange={(event) =>
                          setOrder(
                            event.target.checked
                              ? [...order, id]
                              : order.filter((item) => item !== id),
                          )
                        }
                      />
                      <span className="shape-preview">
                        <ShapeArtwork shape={id} />
                      </span>
                      {shapeName(id, library.shapes)}
                      {id.startsWith('custom:') && (
                        <button
                          type="button"
                          disabled={disabled}
                          aria-label={`Edit shape ${shapeName(id, library.shapes)}`}
                          onClick={() => {
                            const shape = library.shapes.find(
                              (shape) => shape.id === id,
                            )!;
                            setDraft({
                              expected: shape,
                              definition: { ...shape },
                            });
                          }}
                        >
                          Edit
                        </button>
                      )}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
            {draft && (
              <form
                className="type-form"
                aria-label="Custom shape settings"
                onSubmit={(event) => {
                  event.preventDefault();
                  delay.flush();
                }}
              >
                <h3>Custom shape settings</h3>
                <div className="custom-shape-preview">
                  <ShapeContext.Provider
                    value={{
                      ...library,
                      shapes: library.shapes.map((shape) =>
                        shape.id === draft.definition.id
                          ? draft.definition
                          : shape,
                      ),
                    }}
                  >
                    <ShapeArtwork
                      shape={draft.definition.id}
                      fill="#283749"
                      border="#889bb0"
                    />
                  </ShapeContext.Provider>
                </div>
                <label>
                  Name
                  <input
                    required
                    maxLength={100}
                    readOnly={disabled}
                    onBlur={delay.flush}
                    value={draft.definition.name}
                    onChange={(event) =>
                      changeShape({
                        ...draft,
                        definition: {
                          ...draft.definition,
                          name: event.target.value,
                        },
                      })
                    }
                  />
                </label>
                <label>
                  Colours
                  <select
                    disabled={disabled}
                    value={draft.definition.colorMode}
                    onChange={(event) =>
                      changeShape(
                        {
                          ...draft,
                          definition: {
                            ...draft.definition,
                            colorMode: event.target
                              .value as CustomShape['colorMode'],
                          },
                        },
                        true,
                      )
                    }
                  >
                    <option value="original">Original SVG colours</option>
                    <option value="single">Use object / legend colour</option>
                  </select>
                </label>
                <label>
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={draft.definition.preserveAspectRatio}
                    onChange={(event) =>
                      changeShape(
                        {
                          ...draft,
                          definition: {
                            ...draft.definition,
                            preserveAspectRatio: event.target.checked,
                          },
                        },
                        true,
                      )
                    }
                  />
                  Preserve proportions
                </label>
                <label>
                  Text inset (%)
                  <input
                    type="number"
                    min={0}
                    max={45}
                    required
                    readOnly={disabled}
                    onBlur={delay.flush}
                    value={
                      Number.isNaN(draft.definition.textInset)
                        ? ''
                        : draft.definition.textInset
                    }
                    onChange={(event) =>
                      changeShape({
                        ...draft,
                        definition: {
                          ...draft.definition,
                          textInset: event.target.valueAsNumber,
                        },
                      })
                    }
                  />
                </label>
                <p>Applies to this project's uses of the shape.</p>
                <button type="button" onClick={() => setDraft(undefined)}>
                  Close shape settings
                </button>
              </form>
            )}
          </section>
        </SettingsEdit.Provider>
      </div>
      {hostError && (
        <p className="settings-footer" role="alert">
          {hostError}
        </p>
      )}
    </div>
  );
}

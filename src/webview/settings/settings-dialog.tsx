import {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  basicShapes,
  flowchartShapes,
  shapeName,
  flowchartDescriptions,
  type Shape,
  type CustomShape,
} from '../../board/rendering/shapes';
import type { Intent } from '../../board/protocol/messages';
import { SettingsDraftContext, type SettingsDraft } from './settings-drafts';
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
  hotkeys,
  general,
  appearance,
  disabled,
  send,
  close,
  hostError,
}: {
  hostError?: string;
  disabled: boolean;
  send(intent: Intent): void;
  close(): void;
  hotkeys: ReactNode;
  general: ReactNode;
  appearance: ReactNode;
}) {
  const [tab, setTab] = useState('general');
  const tabs = [
    { id: 'general', label: 'General' },
    { id: 'ui', label: 'UI' },
    { id: 'hotkeys', label: 'Hotkeys' },
  ];
  const library = useContext(ShapeContext);
  const [order, setOrder] = useState<Shape[]>(library.toolbar);
  const [drag, setDrag] = useState<Shape>();
  const [draft, setDraft] = useState<{
    expected: CustomShape;
    definition: CustomShape;
  }>();
  const [awaitingSave, setAwaitingSave] = useState(false);
  const [sections, setSections] = useState<Record<string, SettingsDraft>>({});
  const register = useCallback((id: string, section?: SettingsDraft) => {
    setSections((previous) => {
      const next = { ...previous };
      if (section) next[id] = section;
      else delete next[id];
      return next;
    });
  }, []);
  const [confirmClose, setConfirmClose] = useState(false);
  const [closeAfterSave, setCloseAfterSave] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const [saveQueue, setSaveQueue] = useState<Intent[]>([]);
  useEffect(() => {
    if (hostError) {
      if (saveQueue.length) setSaveQueue([]);
      setCloseAfterSave(false);
    } else if (!disabled && saveQueue.length) {
      send(saveQueue[0]);
      setSaveQueue(saveQueue.slice(1));
    }
  }, [disabled, hostError, saveQueue, send]);
  const shapeForm = useRef<HTMLFormElement>(null);
  const toolbarSignature = JSON.stringify(library.toolbar);
  useEffect(() => setOrder(library.toolbar), [toolbarSignature]);
  const toolbarDirty = JSON.stringify(order) !== toolbarSignature;
  const shapeDirty =
    !!draft &&
    JSON.stringify(draft.definition) !== JSON.stringify(draft.expected);
  const dirty =
    toolbarDirty ||
    shapeDirty ||
    Object.values(sections).some((section) => section.dirty);
  useEffect(() => {
    if (closeAfterSave && !dirty) close();
  }, [closeAfterSave, dirty, close]);
  function requestClose() {
    if (dirty) setConfirmClose(true);
    else close();
  }
  function save(thenClose = false) {
    try {
      // Validate every editor before sending any settings writes.
      const intents = Object.values(sections).flatMap((section) =>
        section.dirty ? section.prepare() : [],
      );
      if (shapeDirty && draft) {
        if (!shapeForm.current?.reportValidity()) return;
        intents.push({ type: 'saveShape', ...draft });
      }
      if (toolbarDirty) intents.push({ type: 'setToolbar', shapes: order });
      setSaveError(undefined);
      setConfirmClose(false);
      setCloseAfterSave(thenClose);
      if (shapeDirty) setAwaitingSave(true);
      if (intents.length) {
        send(intents[0]);
        setSaveQueue(intents.slice(1));
      }
      if (thenClose && !dirty) close();
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : String(cause));
    }
  }
  useEffect(() => {
    if (
      awaitingSave &&
      draft &&
      library.shapes.some(
        (shape) => JSON.stringify(shape) === JSON.stringify(draft.definition),
      )
    ) {
      setDraft(undefined);
      setAwaitingSave(false);
    }
  }, [awaitingSave, draft, library.shapes]);
  const groups: { name: string; ids: readonly Shape[] }[] = [
    { name: 'Basic', ids: basicShapes },
    { name: 'Flowchart', ids: flowchartShapes },
    ...(library.shapes.length
      ? [{ name: 'Custom', ids: library.shapes.map((shape) => shape.id) }]
      : []),
  ];
  const move = (id: Shape, target: Shape) => {
    const next = order.filter((item) => item !== id);
    next.splice(next.indexOf(target), 0, id);
    setOrder(next);
  };
  return (
    <div className="shape-manager" role="dialog" aria-label="Bordje settings">
      <div className="settings-header">
        <h2>Settings</h2>
        <button
          className="settings-close"
          type="button"
          aria-label="Close"
          onClick={requestClose}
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
        <SettingsDraftContext.Provider value={register}>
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
            id="settings-panel-general"
            aria-labelledby="settings-tab-general"
            hidden={tab !== 'general'}
            tabIndex={0}
          >
            <p className="settings-description">Canvas behavior.</p>
            {general}
          </section>
          <section
            role="tabpanel"
            id="settings-panel-ui"
            aria-labelledby="settings-tab-ui"
            hidden={tab !== 'ui'}
            tabIndex={0}
          >
            <p className="settings-description">
              Customize the canvas display and drawing toolbar. Saved to your VS
              Code user settings.
            </p>
            {appearance}
            <h3>Toolbar shapes</h3>
            <p>
              Choose visible shapes. Drag selected shapes to reorder, or use the
              arrow buttons. Saved to your VS Code user settings.
            </p>
            <div className="legend-actions">
              <button
                disabled={disabled}
                onClick={() => setOrder([...basicShapes])}
              >
                Basic preset
              </button>
              <button
                disabled={disabled}
                onClick={() => setOrder([...flowchartShapes])}
              >
                Flowchart preset
              </button>
              <button
                disabled={disabled}
                onClick={() => send({ type: 'importSvg' })}
              >
                Import SVG…
              </button>
            </div>
            {library.error && <p role="alert">{library.error}</p>}
            <ol className="shape-order">
              {order.map((id, index) => (
                <li
                  key={id}
                  draggable={!disabled}
                  onDragStart={() => setDrag(id)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={() => {
                    if (drag && drag !== id) move(drag, id);
                    setDrag(undefined);
                  }}
                >
                  <span className="shape-preview">
                    <ShapeArtwork shape={id} />
                  </span>
                  <span>{shapeName(id, library.shapes)}</span>
                  <button
                    disabled={disabled || index === 0}
                    aria-label={`Move ${shapeName(id, library.shapes)} up`}
                    onClick={() => move(id, order[index - 1])}
                  >
                    ↑
                  </button>
                  <button
                    disabled={disabled || index === order.length - 1}
                    aria-label={`Move ${shapeName(id, library.shapes)} down`}
                    onClick={() => {
                      const next = [...order];
                      [next[index], next[index + 1]] = [
                        next[index + 1],
                        next[index],
                      ];
                      setOrder(next);
                    }}
                  >
                    ↓
                  </button>
                </li>
              ))}
            </ol>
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
                            setAwaitingSave(false);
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
                ref={shapeForm}
                className="type-form"
                aria-label="Custom shape settings"
                onSubmit={(event) => {
                  event.preventDefault();
                  send({ type: 'saveShape', ...draft });
                  setAwaitingSave(true);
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
                    value={draft.definition.name}
                    onChange={(event) =>
                      setDraft({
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
                    value={draft.definition.colorMode}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        definition: {
                          ...draft.definition,
                          colorMode: event.target
                            .value as CustomShape['colorMode'],
                        },
                      })
                    }
                  >
                    <option value="original">Original SVG colours</option>
                    <option value="single">Use object / legend colour</option>
                  </select>
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={draft.definition.preserveAspectRatio}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        definition: {
                          ...draft.definition,
                          preserveAspectRatio: event.target.checked,
                        },
                      })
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
                    value={draft.definition.textInset}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        definition: {
                          ...draft.definition,
                          textInset: Number(event.target.value),
                        },
                      })
                    }
                  />
                </label>
                <p>Applies to this project's uses of the shape.</p>
                <button className="button-primary" disabled={disabled}>
                  Save shape settings
                </button>
                <button type="button" onClick={() => setDraft(undefined)}>
                  Close shape settings
                </button>
              </form>
            )}
          </section>
        </SettingsDraftContext.Provider>
      </div>
      <div className="settings-footer">
        {(saveError || hostError) && (
          <p role="alert">{saveError ?? hostError}</p>
        )}
        {confirmClose ? (
          <div role="alertdialog" aria-label="Save changes?">
            <p>Save changes?</p>
            <div className="legend-actions">
              <button type="button" onClick={close}>
                No
              </button>
              <button
                className="button-primary"
                type="button"
                disabled={disabled}
                onClick={() => save(true)}
              >
                Yes
              </button>
            </div>
          </div>
        ) : null}
        <button
          className="button-primary"
          disabled={disabled}
          onClick={() => save()}
        >
          Save
        </button>
      </div>
    </div>
  );
}

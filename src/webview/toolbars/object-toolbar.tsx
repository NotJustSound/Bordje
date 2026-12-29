import { hasWorkspace } from '../vscode-api';
import { ColourButton } from '../controls/colour-button';
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useInternalNode, useStore, useStoreApi } from '@xyflow/react';
import {
  isTypeId,
  type CanvasObject,
  type ObjectVisual,
} from '../../board/model';
import type { Intent } from '../../board/protocol/messages';
import {
  typeNameIdentity,
  type ObjectType,
  type LegendState,
} from '../../board/legend/types';
import type { BoardTemplate } from '../../board/legend/templates';
import type { SelectionEdit } from '../../board/editing/multi-edit';
import { changeGroupPaint } from '../../board/rendering/group-paint';
import { varied } from './selection-tabs';
import { ShapePicker } from '../shapes/shape-picker';
import { ColourPalette } from '../controls/colour-palette';
import {
  TextEmphasisButtons,
  TextAlignmentPicker,
  TextSizePicker,
} from '../controls/text-formatting';
import { textSizePixels } from '../../board/rendering/text-formatting';
import { useThemeColours } from '../controls/theme-colours';
import { IconGlyph, IconPicker } from '../controls/icon-picker';
import {
  GroupAppearanceFields,
  GroupLinkButtons,
  type GroupPopup,
} from './group-toolbar';
import { FileAttachment } from './file-attachment';
import { DimensionSettings } from './dimension-settings';

const groupPaintDefaults: Partial<ObjectVisual> = {
  fill: undefined,
  groupFill: false,
  groupOutline: true,
  groupFillColour: undefined,
  groupOutlineColour: undefined,
  groupAutoColour: 'none',
  groupOutlineStyle: 'dotted',
  groupFillOpacity: 1,
  groupOutlineOpacity: 1,
};

export function Icon({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

export interface ToolbarHotkeyHandle {
  handleHotkey(stroke: string): boolean;
}

export function ObjectToolbar({
  definition,
  template,
  templates,
  legend,
  disabled,
  send,
  items,
  tabs,
  edit,
  editType,
  error,
  children,
  linkGroup,
  unlinkGroup,
  hotkeyRef,
  returnFocus,
}: {
  definition?: ObjectType;
  template?: BoardTemplate;
  templates?: BoardTemplate[];
  legend: LegendState;
  disabled: boolean;
  send(intent: Intent): void;
  items: { node: CanvasObject; visual: ObjectVisual }[];
  tabs: ReactNode;
  edit(ids: string[], edit: SelectionEdit): void;
  editType(): void;
  error?: string;
  children: ReactNode;
  linkGroup(): void;
  unlinkGroup?: () => void;
  hotkeyRef?: RefObject<ToolbarHotkeyHandle | null>;
  returnFocus?: () => void;
}) {
  const { node: object, visual } = items[0];
  const toolbar = useRef<HTMLDivElement>(null);
  const shapeTriggerRef = useRef<HTMLButtonElement>(null);
  const alignTriggerRef = useRef<HTMLButtonElement>(null);
  const textSizeInputRef = useRef<HTMLInputElement>(null);
  const typeLabelInputRef = useRef<HTMLInputElement>(null);
  const node = useInternalNode(object.id);
  const transform = useStore((state) => state.transform);
  const canvasElement = useStore((state) => state.domNode);
  const canvasNodes = useStore((state) => state.nodes);
  const store = useStoreApi();
  const [popup, setPopup] = useState<
    'colour' | 'link' | 'new-type' | 'width' | 'height' | 'icon' | GroupPopup
  >();
  const [typeName, setTypeName] = useState('');
  const [nameError, setNameError] = useState<string>();
  const [awaitingName, setAwaitingName] = useState<string>();
  useEffect(() => {
    if (!awaitingName || disabled) return;
    const saved =
      object.kind === 'group'
        ? object.templateId === template?.id && template?.name === awaitingName
        : object.typeId === awaitingName && definition?.id === awaitingName;
    setAwaitingName(undefined);
    if (saved) {
      setPopup(undefined);
      editType();
    }
  }, [awaitingName, disabled, object, definition, template, editType]);
  const labelMixed = varied(items, (item) => item.node.objectType ?? '');
  const actualLabel =
    items.length > 1 && labelMixed
      ? ''
      : (template?.name ??
        definition?.name ??
        object.objectType ??
        object.typeId ??
        '');
  const [label, setLabel] = useState(actualLabel);
  const draftLabel = useRef(actualLabel);
  const committedLabel = useRef(actualLabel);
  const skipLabelBlur = useRef(false);
  useEffect(() => {
    setLabel(actualLabel);
    draftLabel.current = actualLabel;
    committedLabel.current = actualLabel;
    skipLabelBlur.current = false;
  }, [actualLabel]);
  const commitLabel = () => {
    if (
      disabled ||
      legend.error ||
      (!multiple && !canType) ||
      skipLabelBlur.current
    )
      return;
    const next = draftLabel.current.trim();
    if (next === actualLabel || next === committedLabel.current) return;
    committedLabel.current = next;
    if (items.length > 1) {
      edit(
        items.map((item) => item.node.id),
        { type: 'updateObject', changes: { objectType: next } },
      );
      return;
    }
    send({
      type: 'setObjectTypeLabel',
      id: object.id,
      label: next,
      legendRevision: legend.revision,
    });
  };
  const commitLabelRef = useRef(commitLabel);
  commitLabelRef.current = commitLabel;
  useEffect(() => () => commitLabelRef.current(), []);
  const { resolve } = useThemeColours();
  const group = object.kind === 'group';
  const canType = !object.image && !visual.drawing && (!object.kind || group);
  const multiple = items.length > 1;
  const ordinary = items.filter(
    ({ node, visual }) => !node.kind && !node.image && !visual.drawing,
  );
  const groups = items.filter(({ node }) => node.kind === 'group');
  const colourable = items.filter(
    ({ node }) => !node.image && node.kind !== 'group',
  );
  const nameable = [...ordinary, ...groups];
  const canSize = !!ordinary.length;
  const apply = (targets: typeof items, change: SelectionEdit) =>
    edit(
      targets.map((item) => item.node.id),
      change,
    );
  const update = (changes: Partial<ObjectVisual>, targets = items) =>
    apply(targets, { type: 'updateVisual', changes });
  const mixed = (key: keyof ObjectVisual, targets = items) =>
    varied(targets, (item) => item.visual[key]);
  const iconMixed = varied(
    items,
    ({ visual }) => visual.icon?.trim() || undefined,
  );
  const mixedGroup = new Set(
    (Object.keys(groupPaintDefaults) as (keyof ObjectVisual)[]).filter((key) =>
      varied(groups, ({ visual }) => visual[key] ?? groupPaintDefaults[key]),
    ),
  );
  const displayMixed = varied(
    nameable,
    (item) => item.visual.displayName !== false,
  );
  const showName = nameable[0]?.visual.displayName !== false;
  const fill = colourable[0]?.visual.fill ?? visual.fill;
  const dimensionMixed = (axis: 'width' | 'height') =>
    varied(items, ({ visual }) =>
      visual[`${axis}Mode`] === 'auto'
        ? (visual[axis === 'width' ? 'minWidth' : 'minHeight'] ?? visual[axis])
        : visual[axis],
    );
  useLayoutEffect(() => {
    const element = toolbar.current;
    if (!element || !node) return;
    const place = () => {
      const [x, y, zoom] = transform;
      const canvas = canvasElement?.getBoundingClientRect();
      if (!canvas) return;
      const minTop = Math.max(12, canvas.top + 12);
      const origin = node.internals.positionAbsolute;
      const center =
        canvas.left +
        x +
        (origin.x + (node.measured.width ?? visual.width) / 2) * zoom;
      const top = canvas.top + y + origin.y * zoom;
      const bottom = top + (node.measured.height ?? visual.height) * zoom;
      const width = element.offsetWidth;
      const height = element.offsetHeight;
      // Leave the object’s connection handles and sibling buttons reachable.
      const gap = Math.max(48, 44 * zoom);
      const left = Math.max(
        12,
        Math.min(center - width / 2, window.innerWidth - width - 12),
      );
      const obstacles = [...store.getState().nodeLookup.values()]
        .filter((other) => other.id !== object.id && !other.hidden)
        .map((other) => ({
          x: canvas.left + x + other.internals.positionAbsolute.x * zoom,
          y: canvas.top + y + other.internals.positionAbsolute.y * zoom,
          width: (other.measured.width ?? 0) * zoom,
          height: (other.measured.height ?? 0) * zoom,
        }))
        .filter((box) => box.x < left + width && box.x + box.width > left);
      const clear = (initial: number, above: boolean) => {
        let candidate = initial;
        const ordered = [...obstacles].sort((a, b) =>
          above ? b.y - a.y : a.y - b.y,
        );
        for (const box of ordered) {
          if (
            box.y < candidate + height + 8 &&
            box.y + box.height + 8 > candidate
          )
            candidate = above ? box.y - height - 12 : box.y + box.height + 12;
        }
        return candidate;
      };
      const above = clear(top - height - gap, true);
      const below = clear(bottom + gap, false);
      const preferred =
        above >= minTop
          ? above
          : below + height <= window.innerHeight - 12
            ? below
            : top - height - gap;
      element.style.left = `${left}px`;
      element.style.top = `${Math.max(minTop, Math.min(preferred, window.innerHeight - height - 12))}px`;
      const popover = element.querySelector<HTMLElement>(
        '.object-toolbar-popover',
      );
      if (popover) {
        const roomBelow =
          window.innerHeight - element.getBoundingClientRect().bottom - 20;
        const roomAbove = element.getBoundingClientRect().top - minTop - 8;
        const above = roomBelow < popover.scrollHeight && roomAbove > roomBelow;
        popover.style.top = above ? 'auto' : 'calc(100% + 8px)';
        popover.style.bottom = above ? 'calc(100% + 8px)' : 'auto';
        popover.style.maxHeight = `${Math.max(80, Math.min(420, above ? roomAbove : roomBelow))}px`;
      }
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    window.addEventListener('resize', place);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [
    node,
    transform,
    visual.width,
    visual.height,
    canvasElement,
    popup,
    canvasNodes,
    store,
    object.id,
    template,
  ]);
  useLayoutEffect(() => {
    if (!popup) return;
    const dismiss = (event: PointerEvent) => {
      if (!toolbar.current?.contains(event.target as Node)) setPopup(undefined);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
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
        if (group && !colourable.length) {
          setPopup(popup === 'style' ? undefined : 'style');
          return true;
        }
        if (shapeTriggerRef.current && !shapeTriggerRef.current.disabled) {
          shapeTriggerRef.current.click();
          return true;
        }
        return false;
      }
      if (key === 'p') {
        if (group && !colourable.length) {
          setPopup(popup === 'fill' ? undefined : 'fill');
          return true;
        }
        if (colourable.length && !(definition && legend.error)) {
          setPopup(popup === 'colour' ? undefined : 'colour');
          return true;
        }
        return false;
      }
      if (key === 'o' && groups.length) {
        setPopup(popup === 'outline' ? undefined : 'outline');
        return true;
      }
      if (key === 'd' && nameable.length) {
        update({ displayName: displayMixed || !showName }, nameable);
        return true;
      }
      if (key === 't') {
        if (typeLabelInputRef.current && !typeLabelInputRef.current.disabled) {
          typeLabelInputRef.current.focus();
          typeLabelInputRef.current.select();
          return true;
        }
        const select = toolbar.current?.querySelector<HTMLSelectElement>(
          'select[aria-label="Object type"]:not(:disabled), select[aria-label="Group type"]:not(:disabled)',
        );
        if (select) {
          select.focus();
          return true;
        }
        return false;
      }
      if (stroke === 'Shift+t') {
        const save = toolbar.current?.querySelector<HTMLButtonElement>(
          'button[data-save-type]:not(:disabled)',
        );
        if (save) {
          save.click();
          return true;
        }
        return false;
      }
      if (key === 'l') {
        if (alignTriggerRef.current && !alignTriggerRef.current.disabled) {
          alignTriggerRef.current.click();
          return true;
        }
        return false;
      }
      if (key === 'z') {
        if (textSizeInputRef.current && !textSizeInputRef.current.disabled) {
          textSizeInputRef.current.focus();
          textSizeInputRef.current.select();
          return true;
        }
        return false;
      }
      if (key === 'b' || stroke === 'Mod+b') {
        update({ bold: mixed('bold') || !visual.bold });
        return true;
      }
      if (key === 'i' || stroke === 'Mod+i') {
        update({ italic: mixed('italic') || !visual.italic });
        return true;
      }
      if (key === 'u' || stroke === 'Mod+u') {
        update({ underline: mixed('underline') || !visual.underline });
        return true;
      }
      if (key === 'w') {
        setPopup(popup === 'width' ? undefined : 'width');
        return true;
      }
      if (key === 'v') {
        setPopup(popup === 'height' ? undefined : 'height');
        return true;
      }
      if (key === 'f' && !multiple && (hasWorkspace || object.file)) {
        if (object.file) setPopup(popup === 'link' ? undefined : 'link');
        else {
          setPopup(undefined);
          send({ type: 'linkFile', ids: [object.id] });
        }
        return true;
      }
      if (key === 'e') {
        setPopup(popup === 'icon' ? undefined : 'icon');
        return true;
      }
      if (key === 'm') {
        const comment = toolbar.current?.querySelector<HTMLButtonElement>(
          '.object-comment-button:not(:disabled)',
        );
        if (comment) {
          comment.click();
          return true;
        }
        return false;
      }
      return false;
    },
  }));
  return createPortal(
    <div
      ref={toolbar}
      tabIndex={-1}
      className="object-toolbar nodrag nopan nowheel"
      role="toolbar"
      aria-label={group && !multiple ? 'Group toolbar' : 'Object toolbar'}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') closePopup();
      }}
    >
      {tabs}
      <div className="selection-toolbar-controls">
        {(groups.length > 0 || multiple) && (
          <>
            <GroupLinkButtons
              link={linkGroup}
              unlink={unlinkGroup}
              disabled={disabled}
            />
            <span className="object-toolbar-divider" aria-hidden="true" />
          </>
        )}
        {!!groups.length && (
          <>
            <GroupAppearanceFields
              visual={groups[0].visual}
              mixed={mixedGroup}
              update={(changes) => update(changes, groups)}
              chooseForSelection={
                multiple
                  ? (side, choice) =>
                      apply(groups, {
                        type: 'updateGroupPaint',
                        changes: groups.map(({ visual }) =>
                          changeGroupPaint(visual, side, choice, resolve),
                        ),
                      })
                  : undefined
              }
              disabled={disabled}
              toolbarPopover
              menu={{
                open:
                  popup === 'fill' || popup === 'outline' || popup === 'style'
                    ? popup
                    : undefined,
                toggle: (next) => setPopup(popup === next ? undefined : next),
              }}
            />
          </>
        )}
        {(!group || colourable.length > 0) && (
          <>
            <ShapePicker
              triggerRef={shapeTriggerRef}
              label="Object shape"
              value={ordinary[0]?.visual.shape ?? visual.shape}
              varied={mixed('shape', ordinary)}
              fill={visual.fill}
              disabled={
                disabled || !ordinary.length || (!!definition && !!legend.error)
              }
              send={send}
              change={(shape) => update({ shape }, ordinary)}
            />
            <ColourButton
              colour={resolve(fill)}
              mixedColour={mixed('fill', colourable)}

              aria-label="Object colour"
              title="Colour (P)"
              aria-expanded={popup === 'colour'}
              disabled={
                disabled ||
                !colourable.length ||
                (!!definition && !!legend.error)
              }
              onClick={() =>
                setPopup(popup === 'colour' ? undefined : 'colour')
              }
            />
          </>
        )}
        <button
          type="button"
          className="object-type-name-toggle"
          aria-label="Object display type name"
          title={
            (visual.displayName === false
              ? 'Show type name'
              : 'Hide type name') + ' (D)'
          }
          aria-pressed={displayMixed ? 'mixed' : showName}
          disabled={disabled || !nameable.length}
          onClick={() =>
            update({ displayName: displayMixed || !showName }, nameable)
          }
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 5h14m-7 0v14" />
            {visual.displayName === false && <path d="m4 3 16 18" />}
          </svg>
        </button>
        {multiple &&
          ordinary.length === items.length &&
          ordinary.every(({ node }) => !node.typeId) && (
            <input
              ref={typeLabelInputRef}
              className="bulk-type-label"
              aria-label="Type label"
              data-mixed={labelMixed || undefined}
              placeholder={labelMixed ? 'Mixed' : 'Untyped'}
              maxLength={80}
              disabled={disabled || !!legend.error}
              value={label}
              onChange={(event) => {
                skipLabelBlur.current = false;
                draftLabel.current = event.target.value;
                setLabel(event.target.value);
              }}
              onBlur={() => {
                if (skipLabelBlur.current) {
                  skipLabelBlur.current = false;
                  return;
                }
                commitLabel();
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
                if (event.key === 'Escape') {
                  skipLabelBlur.current = true;
                  draftLabel.current = actualLabel;
                  committedLabel.current = actualLabel;
                  setLabel(actualLabel);
                  event.currentTarget.blur();
                }
              }}
            />
          )}
        {multiple ? (
          (['object', 'group'] as const).map((kind) => {
            const isGroup = kind === 'group';
            const targets = isGroup ? groups : ordinary;
            if (!targets.length) return null;
            const key = isGroup ? 'templateId' : 'typeId';
            const different = varied(targets, (item) => item.node[key]);
            return (
              <select
                key={kind}
                aria-label={isGroup ? 'Group type' : 'Object type'}
                data-mixed={different || undefined}
                value={different ? '__mixed__' : (targets[0].node[key] ?? '')}
                disabled={disabled || !!legend.error}
                onChange={(event) =>
                  apply(
                    targets,
                    isGroup
                      ? {
                          type: 'assignGroupType',
                          templateId: event.target.value || undefined,
                        }
                      : {
                          type: 'assignType',
                          typeId: event.target.value || undefined,
                        },
                  )
                }
              >
                {different && (
                  <option value="__mixed__" disabled>
                    Mixed
                  </option>
                )}
                <option value="">Untyped</option>
                {(isGroup ? (templates ?? []) : legend.catalog.types).map(
                  (type) => (
                    <option key={type.id} value={type.id}>
                      {type.name}
                    </option>
                  ),
                )}
              </select>
            );
          })
        ) : (
          <>
            <div className="object-type-combo">
              <input
                ref={typeLabelInputRef}
                type="text"
                aria-label="Type label"
                title="Edit type label (T)"
                placeholder="Untyped"
                value={label}
                maxLength={80}
                disabled={disabled || !!legend.error || !canType}
                onChange={(event) => {
                  skipLabelBlur.current = false;
                  draftLabel.current = event.target.value;
                  setLabel(event.target.value);
                }}
                onBlur={(event) => {
                  if (skipLabelBlur.current) {
                    skipLabelBlur.current = false;
                    return;
                  }
                  if (!(
                    event.relatedTarget instanceof Element &&
                    event.relatedTarget.closest(
                      '[data-save-type], .object-type-combo',
                    )
                  ))
                    commitLabel();
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitLabel();
                  }
                  if (event.key === 'Escape') {
                    skipLabelBlur.current = true;
                    draftLabel.current = actualLabel;
                    committedLabel.current = actualLabel;
                    setLabel(actualLabel);
                    event.currentTarget.blur();
                  }
                }}
              />
              <select
                aria-label="Object type"
                title="Type"
                value={
                  group ? (object.templateId ?? '') : (object.typeId ?? '')
                }
                disabled={disabled || !!legend.error || !canType}
                onChange={(e) => {
                  skipLabelBlur.current = true;
                  if (!e.target.value) {
                    draftLabel.current = '';
                    committedLabel.current = '';
                    setLabel('');
                    send({
                      type: 'setObjectTypeLabel',
                      id: object.id,
                      label: '',
                      legendRevision: legend.revision,
                    });
                    return;
                  }
                  const selectedName = group
                    ? templates?.find((t) => t.id === e.target.value)?.name
                    : legend.catalog.types.find((t) => t.id === e.target.value)
                        ?.name;
                  if (selectedName !== undefined) {
                    draftLabel.current = selectedName;
                    committedLabel.current = selectedName;
                    setLabel(selectedName);
                  }
                  if (group) {
                    if (e.target.value)
                      send({
                        type: 'assignTemplate',
                        id: object.id,
                        templateId: e.target.value,
                      });
                    else if (object.templateId)
                      send({ type: 'detachTemplate', id: object.id });
                  } else
                    send({
                      type: 'assignType',
                      id: object.id,
                      typeId: e.target.value || undefined,
                    });
                }}
              >
                <option value="">Untyped</option>
                {((object.typeId && !definition) ||
                  (object.templateId && !template)) && (
                  <option value={object.typeId ?? object.templateId}>
                    Missing type
                  </option>
                )}
                {group
                  ? templates?.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))
                  : legend.catalog.types.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
              </select>
            </div>
            <button
              type="button"
              aria-label="Save type"
              data-save-type
              title={
                definition || template
                  ? "Save this object's appearance and sizing as type defaults"
                  : 'Create a type from this object'
              }
              disabled={
                disabled ||
                !!legend.error ||
                (!definition &&
                  !template &&
                  (!canType || !!(object.typeId || object.templateId)))
              }
              onClick={() => {
                const next = draftLabel.current.trim();
                if (next) {
                  committedLabel.current = next;
                  if ((!definition && !template) || next !== actualLabel)
                    setAwaitingName(next);
                  send({
                    type: 'saveObjectLabel',
                    id: object.id,
                    label: next,
                    legendRevision: legend.revision,
                  });
                } else {
                  setNameError(undefined);
                  setPopup(popup === 'new-type' ? undefined : 'new-type');
                }
              }}
            >
              <Icon path="M4 3h13l4 4v14H3V3Zm3 0v7h10V3M7 21v-7h10v7" />
            </button>
          </>
        )}
        <span className="object-toolbar-divider" />
        <TextAlignmentPicker
          triggerRef={alignTriggerRef}
          onClose={returnFocus}
          label="Object text alignment"
          value={mixed('textAlign') ? undefined : visual.textAlign}
          disabled={disabled}
          onChange={(textAlign) => update({ textAlign })}
        />
        <TextSizePicker
          inputRef={textSizeInputRef}
          onDone={returnFocus}
          label="Object text size"
          value={
            mixed('textSize') ? undefined : textSizePixels(visual.textSize)
          }
          disabled={disabled}
          onChange={(textSize) => update({ textSize })}
        />
        <TextEmphasisButtons
          label="Object"
          disabled={disabled}
          pressed={(format) => (mixed(format) ? 'mixed' : !!visual[format])}
          change={(format, enabled) => update({ [format]: enabled })}
        />
        <span className="object-toolbar-divider" />
        {(['width', 'height'] as const).map((axis) => (
          <button
            key={axis}
            type="button"
            aria-label={`${axis === 'width' ? 'Width' : 'Height'} settings`}
            title={`${axis === 'width' ? 'Width' : 'Height'} settings (${axis === 'width' ? 'W' : 'V'})`}
            data-mixed={
              dimensionMixed(axis) ||
              mixed(axis === 'width' ? 'widthMode' : 'heightMode', ordinary) ||
              undefined
            }
            aria-expanded={popup === axis}
            disabled={disabled}
            onClick={() => setPopup(popup === axis ? undefined : axis)}
          >
            <Icon
              path={
                axis === 'width'
                  ? 'M3 12h18M7 8l-4 4 4 4m10-8 4 4-4 4'
                  : 'M12 3v18M8 7l4-4 4 4m-8 10 4 4 4-4'
              }
            />
          </button>
        ))}
        <span className="object-toolbar-divider" />
        {!multiple && (hasWorkspace || object.file) && (
          <button
            type="button"
            aria-label={object.file ? 'File attachment' : 'Attach file'}
            title={(object.file ? 'File attachment' : 'Attach file') + ' (F)'}
            aria-expanded={object.file ? popup === 'link' : undefined}
            disabled={disabled}
            onClick={() => {
              if (object.file) setPopup(popup === 'link' ? undefined : 'link');
              else {
                setPopup(undefined);
                send({ type: 'linkFile', ids: [object.id] });
              }
            }}
          >
            <Icon path="m8 13 8-8a3 3 0 0 1 4 4L9 20a5 5 0 0 1-7-7L13 2 M6 15l9-9" />
          </button>
        )}
        <button
          type="button"
          data-mixed={iconMixed || undefined}
          aria-label="Icon"
          title="Icon (E)"
          aria-expanded={popup === 'icon'}
          disabled={disabled}
          onClick={() => setPopup(popup === 'icon' ? undefined : 'icon')}
        >
          <IconGlyph />
        </button>
        {children}
      </div>
      {popup &&
        popup !== 'fill' &&
        popup !== 'outline' &&
        popup !== 'style' &&
        (popup !== 'link' || object.file) && (
          <div
            className="object-toolbar-popover"
            role="dialog"
            aria-label={
              popup === 'colour'
                ? 'Object colours'
                : popup === 'link'
                  ? 'File attachment'
                  : popup === 'width'
                    ? 'Width settings'
                    : popup === 'height'
                      ? 'Height settings'
                      : popup === 'icon'
                        ? 'Object icon'
                        : 'New type'
            }
          >
            {popup === 'icon' && (
              <IconPicker
                value={visual.icon ?? definition?.icon ?? ''}
                disabled={disabled}
                change={(icon) => update({ icon })}
                onDone={closePopup}
              />
            )}
            {(popup === 'width' || popup === 'height') && (
              <DimensionSettings
                key={popup}
                axis={popup}
                visual={visual}
                disabled={disabled}
                canAuto={canSize}
                auto={
                  ordinary.length
                    ? ordinary[0].visual[`${popup}Mode`] === 'auto'
                    : false
                }
                varied={dimensionMixed(popup)}
                modeMixed={mixed(
                  popup === 'width' ? 'widthMode' : 'heightMode',
                  ordinary,
                )}
                update={(changes) => {
                  if ('widthMode' in changes || 'heightMode' in changes)
                    update(changes, ordinary);
                  else update(changes);
                }}
                close={closePopup}
              />
            )}
            {popup === 'colour' && (
              <>
                <h3 className="object-toolbar-popover-title">Colour</h3>
                <ColourPalette
                  value={fill}
                  disabled={disabled}
                  onChange={(fill) => update({ fill }, colourable)}
                />
              </>
            )}
            {popup === 'link' && object.file && (
              <FileAttachment
                object={object}
                disabled={disabled}
                send={send}
                close={() => setPopup(undefined)}
              />
            )}
            {popup === 'new-type' && (
              <form
                className="object-links"
                aria-label="Create type"
                onSubmit={(event) => {
                  event.preventDefault();
                  const name = typeName.trim();
                  if (!isTypeId(name)) {
                    setNameError(
                      'Use a single-line type name of 1–80 characters.',
                    );
                    return;
                  }
                  const identity = typeNameIdentity(name);
                  if (
                    legend.catalog.types.some(
                      (type) =>
                        type.id === name ||
                        typeNameIdentity(type.name) === identity,
                    ) ||
                    templates?.some(
                      (template) =>
                        (template.key ?? `group-${template.id}`) === name ||
                        typeNameIdentity(template.name) === identity,
                    )
                  ) {
                    setNameError(`A type named “${name}” already exists.`);
                    return;
                  }
                  setNameError(undefined);
                  setAwaitingName(name);
                  send({
                    type: 'saveObjectLabel',
                    id: object.id,
                    label: name,
                    legendRevision: legend.revision,
                  });
                }}
              >
                <label>
                  Type name
                  <input
                    aria-label="Type name"
                    autoFocus
                    required
                    maxLength={80}
                    value={typeName}
                    disabled={disabled}
                    onChange={(event) => {
                      setTypeName(event.target.value);
                      setNameError(undefined);
                    }}
                  />
                </label>
                {(nameError || error) && (
                  <small role="alert">{nameError ?? error}</small>
                )}
                <button
                  className="button-primary"
                  type="submit"
                  disabled={disabled || !typeName.trim()}
                >
                  Confirm
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setPopup(undefined)}
                >
                  Cancel
                </button>
              </form>
            )}
          </div>
        )}
    </div>,
    document.body,
  );
}

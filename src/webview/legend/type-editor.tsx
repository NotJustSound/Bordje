import { ColourButton } from '../controls/colour-button';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { defaultVisual, isTypeId } from '../../board/model';
import type { Intent } from '../../board/protocol/messages';
import {
  namedType,
  typeNameIdentity,
  type ObjectType,
} from '../../board/legend/types';
import {
  groupTypeSettings,
  type BoardTemplate,
} from '../../board/legend/templates';
import { textSizePixels } from '../../board/rendering/text-formatting';
import type { LegendEntry } from '../../board/legend/order';
import { IconGlyph, IconPicker } from '../controls/icon-picker';
import {
  GroupAppearanceFields,
  type GroupPopup,
} from '../toolbars/group-toolbar';
import { ColourPalette } from '../controls/colour-palette';
import { ShapePicker } from '../shapes/shape-picker';
import {
  TextEmphasisButtons,
  TextAlignmentPicker,
  TextSizePicker,
} from '../controls/text-formatting';
import { useThemeColours } from '../controls/theme-colours';
import { DeleteTypeButton } from './type-controls';

function TypeName({
  definition,
  names,
  disabled,
  update,
}: {
  definition: ObjectType;
  names: string[];
  disabled: boolean;
  update(name: string): void;
}) {
  const [name, setName] = useState(definition.name);
  const duplicate = names.some(
    (other) => typeNameIdentity(other) === typeNameIdentity(name),
  );
  const invalid = duplicate || !isTypeId(name.trim());
  return (
    <input
      className="floating-type-name"
      aria-label="Type name"
      aria-invalid={invalid}
      title={duplicate ? 'A type with this name already exists.' : 'Type name'}
      maxLength={80}
      value={name}
      disabled={disabled}
      onChange={(event) => setName(event.target.value)}
      onBlur={() => {
        if (!invalid && name.trim() !== definition.name) update(name.trim());
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
    />
  );
}

export function FloatingTypeEditor({
  definition,
  template,
  names,
  legendRevision,
  disabled,
  send,
  close,
  addToGroup,
  trackName,
}: {
  definition: ObjectType;
  template?: BoardTemplate;
  names: string[];
  legendRevision: string;
  disabled: boolean;
  send(intent: Intent): void;
  close(): void;
  addToGroup(): void;
  trackName(name: string): void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const dimensionId = useId();
  const [popup, setPopup] = useState<
    'colour' | 'icon' | 'comment' | GroupPopup
  >();
  const { resolve } = useThemeColours();
  const settings = template ? groupTypeSettings(template) : undefined;
  const { style } = definition;
  const styleUpdate = (patch: Partial<ObjectType['style']>) =>
    update({ style: { ...style, ...patch } });
  const update = (patch: Partial<ObjectType>) => {
    if (patch.name) trackName(patch.name);
    const next = { ...definition, ...patch };
    if (template && settings) {
      send({
        type: 'updateTemplate',
        templateId: template.id,
        settings: {
          ...settings,
          name: next.name,
          description: next.description,
          displayName: next.displayName !== false,
          icon: next.icon ?? '',
          width: next.style.width,
          height: next.style.height,
          fill: next.style.fill,
          textSize: next.style.textSize,
          textAlign: next.style.textAlign,
          bold: next.style.bold,
          italic: next.style.italic,
          underline: next.style.underline,
        },
        expected: settings,
      });
    } else {
      send({
        type: 'saveType',
        legendRevision,
        previousTypeId: definition.id,
        definition: namedType(next),
      });
    }
  };
  useLayoutEffect(() => {
    const element = panel.current;
    const origin = [
      ...document.querySelectorAll<HTMLElement>('[data-legend-type]'),
    ].find((button) => button.dataset.legendType === definition.id);
    if (!element || !origin) {
      if (!disabled) close();
      return;
    }
    const position = () => {
      if (!origin.getClientRects().length) {
        if (!disabled) close();
        return;
      }
      const row = origin.getBoundingClientRect();
      const bounds = origin.closest('.legend')?.getBoundingClientRect() ?? row;
      const right = bounds.right + 8;
      const left =
        right + element.offsetWidth <= window.innerWidth - 8
          ? right
          : bounds.left - element.offsetWidth - 8;
      element.style.left =
        Math.max(
          8,
          Math.min(left, window.innerWidth - element.offsetWidth - 8),
        ) + 'px';
      element.style.top =
        Math.max(
          8,
          Math.min(row.top, window.innerHeight - element.offsetHeight - 8),
        ) + 'px';
      element.style.visibility = 'visible';
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(element);
    observer.observe(origin);
    const dismissFromCanvas = (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest('.canvas') &&
        !element.contains(event.target)
      ) {
        const focused = document.activeElement;
        if (focused instanceof HTMLElement && element.contains(focused))
          focused.blur();
        close();
      }
    };
    document.addEventListener('pointerdown', dismissFromCanvas);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      observer.disconnect();
      document.removeEventListener('pointerdown', dismissFromCanvas);
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [definition.id, disabled, close]);

  useEffect(() => {
    panel.current?.focus();
  }, []);

  const toggle = (name: typeof popup) =>
    setPopup(popup === name ? undefined : name);
  const shapeButton = (
    <ShapePicker
      value={style.shape}
      fill={style.fill}
      label="Type shape"
      disabled={disabled}
      send={send}
      lockedReason={
        template?.root.entries?.length
          ? 'Only a Group can have children.'
          : undefined
      }
      change={(shape) => {
        if (shape === style.shape) return;
        if (template || shape === 'group') {
          const entry = template
            ? (definition.id as LegendEntry)
            : (('type:' + definition.id) as LegendEntry);
          send({
            type: 'convertLegendType',
            legendRevision,
            entry,
            shape,
          });
        } else styleUpdate({ shape });
      }}
    />
  );
  const formatting = (
    <div className="floating-editor-row" aria-label="Type text formatting">
      <TextAlignmentPicker
        label="Type text alignment"
        value={style.textAlign ?? (template ? 'left' : 'center')}
        disabled={disabled}
        onChange={(textAlign) => styleUpdate({ textAlign })}
      />
      <TextSizePicker
        label="Type text size"
        value={textSizePixels(style.textSize)}
        disabled={disabled}
        onChange={(textSize) => styleUpdate({ textSize })}
      />
      <TextEmphasisButtons
        label="Type"
        disabled={disabled}
        className="toolbar-button"
        pressed={(format) => !!style[format]}
        change={(format, enabled) => styleUpdate({ [format]: enabled })}
      />
    </div>
  );
  return createPortal(
    <div
      ref={panel}
      className={
        'object-toolbar floating-type-editor' +
        (template ? ' group-type-editor' : '')
      }
      role="dialog"
      aria-label={template ? 'Group type editor' : 'Type editor'}
      tabIndex={-1}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') {
          if (popup) setPopup(undefined);
          else close();
        }
      }}
    >
      <div className="floating-editor-row">
        <button
          type="button"
          className="toolbar-button"
          aria-label="Display type name"
          aria-pressed={definition.displayName !== false}
          title={
            definition.displayName === false
              ? 'Show type name'
              : 'Hide type name'
          }
          disabled={disabled}
          onClick={() =>
            update({ displayName: definition.displayName === false })
          }
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 5h14m-7 0v14" />
            {definition.displayName === false && <path d="m4 3 16 18" />}
          </svg>
        </button>
        <TypeName
          key={definition.name}
          definition={definition}
          names={names}
          disabled={disabled}
          update={(name) => update({ name })}
        />
        <button
          type="button"
          className="toolbar-button"
          aria-label="Type icon"
          title="Type icon"
          aria-expanded={popup === 'icon'}
          disabled={disabled}
          onClick={() => toggle('icon')}
        >
          <IconGlyph />
        </button>
        <button
          type="button"
          className="toolbar-button"
          aria-label="Type description"
          title="Type description"
          aria-expanded={popup === 'comment'}
          onClick={() => toggle('comment')}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M20 3H4a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h4v4l5-4h7a1 1 0 0 0 1-1V4a1 1 0 0 0-1-1Z" />
            <path d="M7 8h10M7 12h7" />
          </svg>
        </button>
      </div>
      {popup === 'comment' && (
        <label className="floating-type-field">
          Description
          <textarea
            key={definition.description}
            aria-label="Description"
            defaultValue={definition.description}
            disabled={disabled}
            onBlur={(event) => {
              if (event.target.value !== definition.description)
                update({ description: event.target.value });
            }}
          />
        </label>
      )}
      {popup === 'icon' && (
        <IconPicker
          value={definition.icon ?? ''}
          disabled={disabled}
          change={(icon) => update({ icon })}
        />
      )}
      {settings && template ? (
        <GroupAppearanceFields
          formatting={formatting}
          menu={{
            open:
              popup === 'fill' || popup === 'outline' || popup === 'style'
                ? popup
                : undefined,
            toggle,
          }}
          disabled={disabled}
          visual={{ ...defaultVisual({ x: 0, y: 0 }, 'group'), ...settings }}
          update={(patch) =>
            send({
              type: 'updateTemplate',
              templateId: template.id,
              settings: { ...settings, ...patch, icon: settings.icon },
              expected: settings,
            })
          }
        >
          {shapeButton}
        </GroupAppearanceFields>
      ) : (
        <div className="floating-editor-row floating-type-formatting">
          <div className="floating-editor-row">
            {shapeButton}
            <ColourButton
              colour={resolve(style.fill)}
              className="toolbar-button"
              aria-label="Type colour"
              title="Type colour"
              aria-expanded={popup === 'colour'}
              disabled={disabled}
              onClick={() => toggle('colour')}
            />
            <span className="object-toolbar-divider" aria-hidden="true" />
          </div>
          {formatting}
        </div>
      )}
      {popup === 'colour' && (
        <ColourPalette
          value={style.fill}
          disabled={disabled}
          onChange={(fill) => styleUpdate({ fill })}
        />
      )}
      <div className="floating-editor-row floating-type-dimensions">
        {(['width', 'height'] as const).map((axis) => {
          const mode = style[axis === 'width' ? 'widthMode' : 'heightMode'];
          const id = dimensionId + axis;
          return (
            <div key={axis} className="floating-type-dimension">
              <label htmlFor={id}>
                {mode === 'auto'
                  ? 'Minimum ' + axis
                  : axis[0].toUpperCase() + axis.slice(1)}
              </label>
              <input
                id={id}
                type="number"
                aria-label={'Type ' + axis}
                min={40}
                disabled={disabled}
                key={style[axis]}
                defaultValue={style[axis]}
                onBlur={(event) => {
                  const value = Number(event.target.value);
                  if (
                    Number.isFinite(value) &&
                    value >= 40 &&
                    value !== style[axis]
                  )
                    styleUpdate({ [axis]: value });
                  else event.target.value = String(style[axis]);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                }}
              />
              {!template && (
                <button
                  type="button"
                  className="toolbar-button"
                  aria-label={'Auto ' + axis}
                  aria-pressed={mode === 'auto'}
                  disabled={disabled}
                  onClick={() =>
                    styleUpdate({
                      [axis + 'Mode']: mode === 'auto' ? 'fixed' : 'auto',
                    })
                  }
                >
                  Auto
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div className="floating-editor-row floating-type-actions">
        <button
          type="button"
          className="toolbar-button"
          aria-label="Add to group"
          title="Add to group"
          disabled={disabled}
          onClick={addToGroup}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 5v13h16m-5-5 5 5-5 5M14 2v8m-4-4h8" />
          </svg>
        </button>
        <DeleteTypeButton
          label={template ? 'Delete group type' : undefined}
          disabled={disabled}
          onClick={() =>
            send(
              template
                ? { type: 'deleteTemplate', templateId: template.id }
                : {
                    type: 'removeLegendEntries',
                    entries: [`type:${definition.id}`],
                    legendRevision,
                  },
            )
          }
        />
      </div>
    </div>,
    document.body,
  );
}

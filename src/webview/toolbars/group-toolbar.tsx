import { useState, type ReactNode } from 'react';
import {
  changeGroupPaint,
  groupPaintColours,
  type GroupPaintSide,
} from '../../board/rendering/group-paint';
import { LineStyleButton, LineStyleOptions } from '../controls/line-style';
import { ColourPalette } from '../controls/colour-palette';
import { useThemeColours } from '../controls/theme-colours';
import type { ObjectVisual } from '../../board/model';

export function GroupLinkButtons({
  link,
  unlink,
  disabled,
}: {
  link(): void;
  unlink?: () => void;
  disabled: boolean;
}) {
  return (
    <>
      <button
        type="button"
        className="toolbar-button"
        aria-label="Link group"
        title="Link group"
        disabled={disabled}
        onClick={link}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l2-2" />
        </svg>
      </button>
      {unlink && (
        <>
          <span className="object-toolbar-divider" aria-hidden="true" />
          <button
            type="button"
            className="toolbar-button"
            aria-label="Unlink group"
            title="Unlink group"
            disabled={disabled}
            onClick={unlink}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m7 12-2 2a4 4 0 0 0 6 6l2-2m4-6 2-2a4 4 0 0 0-6-6l-2 2M4 8h4V4m8 16v-4h4" />
            </svg>
          </button>
        </>
      )}
    </>
  );
}

export type GroupPopup = GroupPaintSide | 'style';

function NoColourIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="m6 18 12-12" />
    </svg>
  );
}

export function GroupAppearanceFields({
  visual,
  disabled,
  update,
  mixed,
  children,
  formatting,
  menu,
  chooseForSelection,
  toolbarPopover,
}: {
  visual: ObjectVisual;
  children?: ReactNode;
  toolbarPopover?: boolean;
  formatting?: ReactNode;
  menu?: { open?: GroupPopup; toggle(value: GroupPopup): void };
  mixed?: ReadonlySet<keyof ObjectVisual>;
  disabled: boolean;
  update(changes: Partial<ObjectVisual>): void;
  chooseForSelection?(side: GroupPaintSide, choice: string): void;
}) {
  const { resolve } = useThemeColours();
  const [local, setLocal] = useState<GroupPopup>();
  const open = menu ? menu.open : local;
  const toggle = (next: GroupPopup) =>
    menu ? menu.toggle(next) : setLocal(local === next ? undefined : next);
  const side = open === 'fill' || open === 'outline' ? open : undefined;
  const colours = groupPaintColours(visual, resolve);
  const enabled = {
    fill: !!visual.groupFill,
    outline: visual.groupOutline !== false,
  };
  const opacity = {
    fill: visual.groupFillOpacity ?? 1,
    outline: visual.groupOutlineOpacity ?? 1,
  };
  const other = side === 'fill' ? 'outline' : 'fill';
  const unavailable =
    !enabled[other] ||
    !!mixed?.has(other === 'fill' ? 'groupFill' : 'groupOutline');
  const outlineStyle = mixed?.has('groupOutlineStyle')
    ? undefined
    : (visual.groupOutlineStyle ?? 'dotted');
  const automatic =
    side &&
    !unavailable &&
    visual.groupAutoColour === side &&
    !mixed?.has('groupAutoColour');
  const choose = (choice: string) => {
    if (!side) return;
    if (chooseForSelection) chooseForSelection(side, choice);
    else update(changeGroupPaint(visual, side, choice, resolve));
  };
  const options = (
    <>
      {open === 'style' && (
        <LineStyleOptions
          value={outlineStyle}
          disabled={disabled}
          change={(groupOutlineStyle) => {
            update({ groupOutlineStyle });
            toggle('style');
          }}
        />
      )}
      {side && (
        <ColourPalette
          key={side}
          value={
            automatic
              ? colours[side]
              : ((side === 'fill'
                  ? visual.groupFillColour
                  : visual.groupOutlineColour) ?? visual.fill)
          }
          manual={enabled[side] && !automatic}
          disabled={disabled}
          onChange={choose}
          choices={
            <>
              <button
                type="button"
                className="colour-swatch group-paint-choice"
                aria-label={'No ' + side}
                title={'No ' + side}
                aria-pressed={
                  !enabled[side] &&
                  !mixed?.has(side === 'fill' ? 'groupFill' : 'groupOutline')
                }
                disabled={disabled}
                onClick={() => choose('none')}
              >
                <NoColourIcon />
              </button>
              <button
                type="button"
                className="colour-swatch group-paint-choice"
                aria-label={'Auto ' + side}
                aria-disabled={disabled || unavailable}
                aria-pressed={!!automatic}
                title={
                  unavailable
                    ? 'Choose a colour for the ' +
                      other +
                      ' first. Auto ' +
                      side +
                      ' needs a colour to contrast with.'
                    : 'Auto ' +
                      side +
                      ' contrasts with the ' +
                      other +
                      ' colour.'
                }
                onClick={() => {
                  if (!disabled && !unavailable)
                    choose(automatic ? 'manual' : 'auto');
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M3 11a9 9 0 0 1 15-6l2 2m0-5v5h-5M21 13a9 9 0 0 1-15 6l-2-2m0 5v-5h5M9 15l3-7 3 7m-5-2h4" />
                </svg>
              </button>
            </>
          }
          opacity={{
            value: opacity[side],
            colour: colours[side],
            disabled: disabled || !enabled[side],
            change: (value) =>
              update(
                side === 'fill'
                  ? { groupFillOpacity: value }
                  : { groupOutlineOpacity: value },
              ),
          }}
        />
      )}
    </>
  );
  return (
    <div
      className="group-appearance-fields"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          toggle(open);
        }
      }}
    >
      <div className="floating-editor-row floating-type-formatting">
        <div className="floating-editor-row">
          {children}
          {(['fill', 'outline'] as const).map((part) => {
            const fill = part === 'fill';
            const varied =
              (mixed?.has('fill') &&
                !(fill ? visual.groupFillColour : visual.groupOutlineColour)) ||
              mixed?.has(fill ? 'groupFill' : 'groupOutline') ||
              mixed?.has(fill ? 'groupFillColour' : 'groupOutlineColour') ||
              mixed?.has(fill ? 'groupFillOpacity' : 'groupOutlineOpacity') ||
              mixed?.has('groupAutoColour');
            return (
              <button
                key={part}
                type="button"
                className="toolbar-button object-toolbar-colour"
                aria-label={'Group ' + part + ' colour'}
                data-mixed={varied || undefined}
                title={
                  (fill ? 'Fill' : 'Outline') +
                  ' colour' +
                  (varied ? ' (Mixed)' : '')
                }
                aria-expanded={open === part}
                disabled={disabled}
                onClick={() => toggle(part)}
              >
                {varied ? (
                  <span className="mixed-colour" />
                ) : (
                  <span
                    className={
                      fill ? 'group-fill-swatch' : 'group-outline-swatch'
                    }
                    style={{
                      color: enabled[part] ? colours[part] : undefined,
                      opacity: enabled[part] ? opacity[part] : undefined,
                    }}
                    data-empty={!enabled[part] || undefined}
                  />
                )}
              </button>
            );
          })}
          <LineStyleButton
            label="Group outline type"
            value={outlineStyle}
            expanded={open === 'style'}
            disabled={disabled}
            toggle={() => toggle('style')}
          />
          {formatting && (
            <span className="object-toolbar-divider" aria-hidden="true" />
          )}
        </div>
        {formatting}
      </div>
      {open &&
        (toolbarPopover ? (
          <div
            className="object-toolbar-popover"
            role="dialog"
            aria-label={
              open === 'style'
                ? 'Group outline type'
                : 'Group ' + open + ' colour'
            }
          >
            {options}
          </div>
        ) : (
          options
        ))}
    </div>
  );
}

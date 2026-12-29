import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  isNumericTextSize,
  legacyTextSizes,
  textAlignments,
  type TextAlignment,
} from '../../board/rendering/text-formatting';

const alignmentPaths: Record<TextAlignment, string> = {
  left: 'M3 5h18M3 10h11M3 15h18M3 20h11',
  center: 'M3 5h18M7 10h10M3 15h18M7 20h10',
  right: 'M3 5h18M10 10h11M3 15h18M10 20h11',
};

function AlignmentIcon({ alignment }: { alignment: TextAlignment }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={alignmentPaths[alignment]} />
    </svg>
  );
}

export function TextAlignmentPicker({
  label,
  value,
  disabled,
  onChange,
  triggerRef,
  onClose,
}: {
  label: string;
  value: TextAlignment | undefined;
  disabled: boolean;
  onChange(alignment: TextAlignment): void;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  onClose?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [above, setAbove] = useState(false);
  const localTrigger = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? localTrigger;
  const optionsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open || disabled) return;
    const target =
      optionsRef.current?.querySelector<HTMLButtonElement>(
        'button[aria-pressed="true"]',
      ) ?? optionsRef.current?.querySelector<HTMLButtonElement>('button');
    target?.focus({ preventScroll: true });
  }, [open, disabled]);
  return (
    <div
      className="text-alignment-picker"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          setOpen(false);
          if (onClose) onClose();
          else trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="text-alignment-button"
        aria-label={label}
        data-mixed={value === undefined || undefined}
        title={`${label} (${value ?? 'Mixed'})`}
        aria-expanded={open && !disabled}
        disabled={disabled}
        onClick={(event) => {
          setAbove(
            window.innerHeight -
              event.currentTarget.getBoundingClientRect().bottom <
              48,
          );
          setOpen(!open);
        }}
      >
        {value ? <AlignmentIcon alignment={value} /> : <small>Mixed</small>}
      </button>
      {open && !disabled && (
        <div
          ref={optionsRef}
          className={`text-alignment-options${above ? ' above' : ''}`}
          role="group"
          aria-label="Alignment options"
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            const buttons = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>('button'),
            );
            const index = buttons.indexOf(
              document.activeElement as HTMLButtonElement,
            );
            if (index < 0 || !buttons.length) return;
            event.preventDefault();
            const step = event.key === 'ArrowRight' ? 1 : -1;
            buttons[(index + step + buttons.length) % buttons.length].focus();
          }}
        >
          {textAlignments.map((alignment) => {
            const name = `Align ${alignment}`;
            return (
              <button
                key={alignment}
                type="button"
                className="text-alignment-button"
                aria-label={name}
                title={name}
                aria-pressed={value === alignment}
                onClick={() => {
                  setOpen(false);
                  if (value !== alignment) onChange(alignment);
                  if (onClose) onClose();
                  else trigger.current?.focus();
                }}
              >
                <AlignmentIcon alignment={alignment} />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const textSizePresets = Object.values(legacyTextSizes);

export function TextSizePicker({
  label,
  value,
  disabled,
  onChange,
  inputRef,
  onDone,
}: {
  label: string;
  value: number | undefined;
  disabled: boolean;
  onChange(size: number): void;
  inputRef?: RefObject<HTMLInputElement | null>;
  onDone?: () => void;
}) {
  const current = value === undefined ? '' : String(value);
  const [draft, setDraft] = useState(current);
  useEffect(() => setDraft(current), [current]);

  const commit = () => {
    const input = draft.trim();
    const size = Number(input);
    setDraft(current);
    if (/^[0-9]+$/.test(input) && isNumericTextSize(size) && size !== value)
      onChange(size);
  };
  return (
    <div className="text-size-picker">
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        aria-label={label}
        data-mixed={value === undefined || undefined}
        title={label}
        placeholder={value === undefined ? 'Mixed' : undefined}
        value={draft}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
            onDone?.();
          }
          if (event.key === 'Escape') {
            setDraft(current);
            onDone?.();
          }
        }}
      />
      <select
        aria-label={`${label} presets`}
        title={`${label} presets`}
        value=""
        disabled={disabled}
        onChange={(event) => {
          const size = Number(event.target.value);
          setDraft(current);
          if (size !== value) onChange(size);
        }}
      >
        <option value="" disabled hidden />
        {textSizePresets.map((size) => (
          <option value={size} key={size}>
            {size}
          </option>
        ))}
      </select>
    </div>
  );
}

type Emphasis = 'bold' | 'italic' | 'underline';

export function TextEmphasisButtons({
  label,
  disabled,
  pressed,
  change,
  className,
}: {
  label: string;
  disabled: boolean;
  pressed(format: Emphasis): boolean | 'mixed';
  change(format: Emphasis, enabled: boolean): void;
  className?: string;
}) {
  return (['bold', 'italic', 'underline'] as const).map((format) => {
    const current = pressed(format);
    return (
      <button
        key={format}
        type="button"
        className={`${className ? className + ' ' : ''}text-format-${format}`}
        aria-label={`${label} ${format}`}
        aria-pressed={current}
        title={format[0].toUpperCase() + format.slice(1)}
        disabled={disabled}
        onClick={() => change(format, current !== true)}
      >
        {format[0].toUpperCase()}
      </button>
    );
  });
}

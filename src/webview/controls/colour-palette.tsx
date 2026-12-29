import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  palette,
  paletteShade,
  shadeColour,
} from '../../board/rendering/colours';
import { useThemeColours } from './theme-colours';

export function ColourPalette({
  value,
  disabled,
  onChange,
  choices,
  manual = true,
  opacity,
}: {
  choices?: ReactNode;
  manual?: boolean;
  opacity?: {
    value: number;
    colour: string;
    disabled: boolean;
    change(value: number): void;
  };
  value: string;
  disabled?: boolean;
  onChange(value: string): void;
}) {
  const customInput = useRef<HTMLInputElement>(null);
  const paletteRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = paletteRef.current;
    if (!container) return;
    const active =
      container.querySelector<HTMLButtonElement>(
        '.colour-swatch[aria-pressed="true"]:not(:disabled)',
      ) ??
      container.querySelector<HTMLButtonElement>(
        '.colour-swatch:not(:disabled)',
      );
    active?.focus({ preventScroll: true });
  }, []);
  const { resolve, reference } = useThemeColours();
  const parsed = paletteShade(reference(value));
  const custom = useRef({ base: value, emitted: value, shade: 50 });
  if (!parsed && value !== custom.current.emitted) {
    custom.current = { base: value, emitted: value, shade: 50 };
  }
  const brightness = parsed?.shade ?? custom.current.shade;
  const base = resolve(parsed?.id ?? (custom.current.base || '#283749'));
  const alpha = Math.round((opacity?.value ?? 1) * 255)
    .toString(16)
    .padStart(2, '0');
  return (
    <div className="colour-picker">
      <div
        ref={paletteRef}
        className="colour-palette"
        role="group"
        aria-label="Colour scheme"
        onKeyDown={(event) => {
          if (
            !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(
              event.key,
            )
          )
            return;
          const swatches = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>(
              '.colour-swatch:not(:disabled)',
            ),
          );
          const index = swatches.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          if (index < 0 || !swatches.length) return;
          event.preventDefault();
          const step =
            event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
          swatches[(index + step + swatches.length) % swatches.length].focus();
        }}
      >
        <button
          className="colour-swatch colour-custom"
          type="button"
          disabled={disabled}
          aria-label="Custom colour"
          title="Custom colour"
          onClick={() => customInput.current?.click()}
        >
          <span aria-hidden="true">✎</span>
        </button>
        <input
          ref={customInput}
          className="colour-custom-input"
          aria-label="Custom colour picker"
          type="color"
          disabled={disabled}
          value={resolve(value || '#283749')}
          onChange={(event) => onChange(event.target.value)}
        />
        {choices}
        {palette.map((colour) => (
          <button
            key={colour.id}
            className="colour-swatch"
            type="button"
            disabled={disabled}
            aria-label={colour.name}
            title={colour.name}
            aria-pressed={manual && parsed?.id === colour.id}
            style={{ backgroundColor: resolve(colour.id) }}
            onClick={() => onChange(colour.id)}
          />
        ))}
      </div>
      <ColourSlider
        label="Brightness"
        rangeLabel="Colour brightness"
        value={brightness}
        disabled={disabled || !value || !manual}
        gradient={`linear-gradient(to right in oklab, #000000${alpha}, ${base}${alpha} 50%, #ffffff${alpha})`}
        change={(shade) => {
          if (parsed)
            onChange(shade === 50 ? parsed.id : `${parsed.id}${shade}`);
          else {
            const next = shadeColour(custom.current.base, shade);
            custom.current.emitted = next;
            custom.current.shade = shade;
            onChange(next);
          }
        }}
      />
      {opacity && (
        <ColourSlider
          label="Opacity"
          value={Math.round(opacity.value * 100)}
          disabled={opacity.disabled}
          gradient={`linear-gradient(to right, ${opacity.colour}00, ${opacity.colour})`}
          change={(percent) => opacity.change(percent / 100)}
        />
      )}
    </div>
  );
}

function ColourSlider({
  label,
  rangeLabel = label,
  value,
  disabled,
  gradient,
  change,
}: {
  label: string;
  rangeLabel?: string;
  value: number;
  disabled?: boolean;
  gradient: string;
  change(value: number): void;
}) {
  const id = useId();
  const dragging = useRef(false);
  const [draft, setDraft] = useState<string>();
  const number = draft === undefined || draft === '' ? value : Number(draft);
  const bounded = Math.max(0, Math.min(100, Math.round(number)));
  const commit = (next: number) => {
    setDraft(undefined);
    if (Number.isFinite(next) && next !== value) change(next);
  };
  return (
    <div className="colour-slider">
      <label htmlFor={id}>{label}</label>
      <div className="colour-slider-track">
        <span
          className="colour-slider-preview"
          style={{ backgroundImage: gradient }}
          aria-hidden="true"
        />
        <input
          id={id}
          type="range"
          min="0"
          max="100"
          step="1"
          value={bounded}
          aria-label={rangeLabel}
          aria-valuetext={bounded + '%'}
          disabled={disabled}
          onPointerDown={(event) => {
            dragging.current = true;
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onChange={(event) => {
            if (dragging.current) setDraft(event.target.value);
            else commit(event.target.valueAsNumber);
          }}
          onPointerUp={(event) => {
            dragging.current = false;
            commit(event.currentTarget.valueAsNumber);
          }}
          onPointerCancel={() => {
            dragging.current = false;
            setDraft(undefined);
          }}
        />
      </div>
      <div className="colour-slider-value">
        <input
          type="number"
          min="0"
          max="100"
          step="1"
          disabled={disabled}
          aria-label={label + ' value'}
          value={draft ?? value}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (draft !== undefined) commit(bounded);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
            if (event.key === 'Escape') {
              event.stopPropagation();
              setDraft(undefined);
            }
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault();
              commit(
                Math.min(
                  100,
                  Math.max(0, bounded + (event.key === 'ArrowUp' ? 1 : -1)),
                ),
              );
            }
          }}
        />
        <span aria-hidden="true">%</span>
        <div className="colour-slider-steps">
          {([1, -1] as const).map((step) => (
            <button
              key={step}
              type="button"
              aria-label={
                (step === 1 ? 'Increase ' : 'Decrease ') + label.toLowerCase()
              }
              disabled={
                disabled || (step === 1 ? bounded >= 100 : bounded <= 0)
              }
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => commit(bounded + step)}
            >
              <svg viewBox="0 0 12 8" aria-hidden="true">
                <path d={step === 1 ? 'm3 5.5 3-3 3 3' : 'm3 2.5 3 3 3-3'} />
              </svg>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

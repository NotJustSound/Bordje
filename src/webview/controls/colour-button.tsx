import type { ButtonHTMLAttributes } from 'react';

interface ColourButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  colour: string;
  mixedColour?: boolean;
}

export function ColourButton({
  colour,
  mixedColour,
  className = '',
  ...props
}: ColourButtonProps) {
  return (
    <button
      type="button"
      className={('object-toolbar-colour ' + className).trim()}
      {...props}
    >
      <span
        className={mixedColour ? 'mixed-colour' : undefined}
        style={{ backgroundColor: colour }}
      />
    </button>
  );
}

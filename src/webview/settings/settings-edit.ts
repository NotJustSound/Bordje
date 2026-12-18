import { createContext, useEffect, useRef } from 'react';
import type { Intent } from '../../board/protocol/messages';

export type Setting = Extract<
  Intent,
  {
    type:
      | 'setHotkeys'
      | 'setGridWidth'
      | 'setUiPreferences'
      | 'setToolbar'
      | 'saveShape';
  }
>;
export const SettingsEdit = createContext<
  (next: Setting, previous: Setting) => void
>(() => {});

// Coalesce typing into one edit, flushing immediately when leaving the field.
export function useDelayedEdit() {
  const timer = useRef<number>(undefined);
  const pending = useRef<() => void>(undefined);
  function cancel() {
    window.clearTimeout(timer.current);
    pending.current = undefined;
  }
  function flush() {
    const edit = pending.current;
    cancel();
    edit?.();
  }
  useEffect(() => cancel, []);
  return {
    flush,
    cancel,
    schedule(edit?: () => void) {
      cancel();
      pending.current = edit;
      if (edit) timer.current = window.setTimeout(flush, 400);
    },
  };
}

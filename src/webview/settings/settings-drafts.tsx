import { createContext, useContext, useEffect, useId, useRef } from 'react';
import type { Intent } from '../../board/protocol/messages';

export interface SettingsDraft {
  dirty: boolean;
  prepare(): Intent[];
}

export const SettingsDraftContext = createContext<
  (id: string, draft?: SettingsDraft) => void
>(() => {});

// Keep validation and draft ownership in each editor while allowing one Save.
export function useSettingsDraft(dirty: boolean, prepare: () => Intent[]) {
  const register = useContext(SettingsDraftContext);
  const id = useId();
  const prepareRef = useRef(prepare);
  prepareRef.current = prepare;
  useEffect(() => {
    register(id, { dirty, prepare: () => prepareRef.current() });
    return () => register(id);
  }, [dirty, id, register]);
}

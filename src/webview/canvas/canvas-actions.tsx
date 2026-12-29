import { ConnectionBundlingContext } from '../settings/ui-settings';
import {
  createContext,
  useRef,
  useMemo,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import type { Board, Operation } from '../../board/model';
import type { MovingRoute } from '../../board/layout/routing';
import type { ResizeParams } from './snapping';

export interface Actions {
  preview?: boolean;
  cull?: boolean;
  board?: Board;
  routeDrafts: Map<string, { x: number; y: number }[]>;
  movingRoutes: Map<string, MovingRoute>;
  previewRoutes(routes: Map<string, { x: number; y: number }[]>): void;

  disabled: boolean;
  multipleSelected: boolean;
  editing?: string;
  revision(): number;
  edit(id?: string): void;
  labelMenu(id: string, x: number, y: number): void;
  previewText(id: string, text?: string): void;
  operate(operation: Operation, revision?: number): void;
  startGesture(ids?: string[]): void;
  finishResize(
    id: string,
    geometry: { x: number; y: number; width: number; height: number },
  ): void;
  resize(id: string, geometry: ResizeParams & { direction: number[] }): void;
  open(id: string): void;
}
export const BoardContext = createContext<Board | undefined>(undefined);
export const ActionsContext = createContext<Omit<Actions, 'board'>>(null!);
export function CanvasActionsProvider({
  actions,
  bundleConnections,
  children,
}: {
  actions: Actions;
  bundleConnections: boolean;
  children: ReactNode;
}) {
  // Event handlers need the latest committed canvas, but new closures should
  // not invalidate every object and relationship on each host publication.
  const latest = useRef(actions);
  useLayoutEffect(() => {
    latest.current = actions;
  }, [actions]);
  const {
    preview,
    cull,
    routeDrafts,
    movingRoutes,
    disabled,
    multipleSelected,
    editing,
    previewRoutes,
  } = actions;
  const value = useMemo<Omit<Actions, 'board'>>(
    () => ({
      preview,
      cull,
      routeDrafts,
      movingRoutes,
      disabled,
      multipleSelected,
      editing,
      previewRoutes,
      revision: () => latest.current.revision(),
      edit: (...args) => latest.current.edit(...args),
      labelMenu: (...args) => latest.current.labelMenu(...args),
      previewText: (...args) => latest.current.previewText(...args),
      operate: (...args) => latest.current.operate(...args),
      startGesture: (...args) => latest.current.startGesture(...args),
      finishResize: (...args) => latest.current.finishResize(...args),
      resize: (...args) => latest.current.resize(...args),
      open: (...args) => latest.current.open(...args),
    }),
    [
      preview,
      cull,
      routeDrafts,
      movingRoutes,
      disabled,
      multipleSelected,
      editing,
      previewRoutes,
    ],
  );
  return (
    <ConnectionBundlingContext.Provider value={bundleConnections}>
      <BoardContext.Provider value={actions.board}>
        <ActionsContext.Provider value={value}>
          {children}
        </ActionsContext.Provider>
      </BoardContext.Provider>
    </ConnectionBundlingContext.Provider>
  );
}

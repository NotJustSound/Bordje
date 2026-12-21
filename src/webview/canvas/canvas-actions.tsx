import { ConnectionBundlingContext } from '../settings/ui-settings';
import { createContext, type ReactNode } from 'react';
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
  startGesture(): void;
  finishResize(
    id: string,
    geometry: { x: number; y: number; width: number; height: number },
  ): void;
  resize(id: string, geometry: ResizeParams & { direction: number[] }): void;
  open(id: string): void;
}
export const ActionsContext = createContext<Actions>(null!);
export function CanvasActionsProvider({
  actions,
  bundleConnections,
  children,
}: {
  actions: Actions;
  bundleConnections: boolean;
  children: ReactNode;
}) {
  return (
    <ConnectionBundlingContext.Provider value={bundleConnections}>
      <ActionsContext.Provider value={actions}>
        {children}
      </ActionsContext.Provider>
    </ConnectionBundlingContext.Provider>
  );
}

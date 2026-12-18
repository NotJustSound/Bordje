import { hasWorkspace } from '../vscode-api';
import { allObjects, type Board, type Operation } from '../../board/model';
import type { Intent } from '../../board/protocol/messages';
import type { SelectionText } from './selection-text-editor';

export interface MenuTarget {
  id: string;
  ids: string[];
  x: number;
  y: number;
  label?: boolean;
}
export function CanvasContextMenu({
  menu,
  board,
  selectedEdges,
  close,
  send,
  operate,
  setEditing,
  setSelectionText,
  copyImage,
  exportImage,
}: {
  menu: MenuTarget;
  board: Board;
  selectedEdges: { id: string }[];
  close(): void;
  send(intent: Intent): void;
  operate(operation: Operation): void;
  setEditing(id: string): void;
  setSelectionText(selection: SelectionText): void;
  copyImage(): void;
  exportImage(): void;
}) {
  const relationship = board.edges.some((edge) => edge.id === menu.id);
  const objectFile = allObjects(board).find(
    (node) => node.id === menu.id,
  )?.file;
  const editText = () => {
    if (menu.ids.length > 1 && !relationship) {
      const targets = allObjects(board).filter((item) =>
        menu.ids.includes(item.id),
      );
      const initialText = targets[0]?.text ?? '';
      setSelectionText({
        ids: menu.ids,
        text: targets.every((item) => item.text === initialText)
          ? initialText
          : '',
        x: Math.max(12, Math.min(menu.x, window.innerWidth - 320)),
        y: menu.y,
      });
    } else {
      setEditing(menu.id);
    }
  };
  return (
    <div
      className="context-menu"
      role="menu"
      aria-label={menu.label ? 'Label' : undefined}
      style={{ left: menu.x, top: menu.y }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
      }}
    >
      <button
        role="menuitem"
        autoFocus
        onClick={() => {
          editText();
          close();
        }}
      >
        Edit text
      </button>
      {menu.label ? (
        <button
          role="menuitem"
          onClick={() => {
            operate({
              type: 'updateConnectorVisual',
              id: menu.id,
              changes: {
                labelPosition: 0.5,
                labelOffset: { x: 0, y: 0 },
              },
            });
            close();
          }}
        >
          Reset position
        </button>
      ) : relationship ? (
        <button
          role="menuitem"
          onClick={() => {
            operate({
              type: 'setConnectorPositions',
              items: (selectedEdges.some((edge) => edge.id === menu.id)
                ? selectedEdges.map((edge) => edge.id)
                : [menu.id]
              ).map((id) => ({ id })),
            });
            close();
          }}
        >
          Reset Position
        </button>
      ) : hasWorkspace ? (
        <button
          role="menuitem"
          onClick={() => {
            send({ type: 'linkFile', ids: menu.ids });
            close();
          }}
        >
          Attach / replace file
        </button>
      ) : null}
      {hasWorkspace && !relationship && (
        <button
          role="menuitem"
          onClick={() => {
            send({
              type: 'compactToBoard',
              ids: menu.ids,
            });
            close();
          }}
        >
          Compact to new board
        </button>
      )}
      {hasWorkspace && objectFile && (
        <button
          role="menuitem"
          onClick={() => {
            send({ type: 'openFile', id: menu.id });
            close();
          }}
        >
          Open file
        </button>
      )}
      {!relationship &&
        (['foreground', 'background'] as const).map((placement) => (
          <button
            key={placement}
            role="menuitem"
            onClick={() => {
              operate({
                type: 'reorderObject',
                id: menu.id,
                placement,
              });
              close();
            }}
          >
            Move to {placement}
          </button>
        ))}
      {!menu.label && (
        <>
          <button
            role="menuitem"
            onClick={() => {
              copyImage();
              close();
            }}
          >
            Copy as PNG
          </button>
          <button
            role="menuitem"
            onClick={() => {
              exportImage();
              close();
            }}
          >
            Export selection…
          </button>
        </>
      )}
    </div>
  );
}

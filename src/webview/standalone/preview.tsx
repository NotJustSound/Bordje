import { ReactFlow, getViewportForBounds } from '@xyflow/react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { allObjects, type Board } from '../../board/model';
import { graph } from '../canvas/graph';
import { CanvasActionsProvider, type Actions } from '../canvas/canvas-actions';
import { Relationship } from '../connections/relationship';
import { ObjectCard } from '../objects/object-card';
import { renderedBounds } from '../images/image-export';
import { captureBoardImage } from '../images/inspect-board';

const noop = () => {};
const width = 480,
  height = 270;
export async function thumbnail(board: Board) {
  const count = allObjects(board).length + board.edges.length;
  if (!count) return '';
  // Bound DOM work before mounting, in addition to the inspector's capture limits.
  if (count > 500) throw new Error('Preview too large.');
  const { nodes, edges } = graph(board, [], board.legend);
  const actions: Actions = {
    board,
    preview: true,
    disabled: true,
    multipleSelected: false,
    routeDrafts: new Map(),
    movingRoutes: new Map(),
    revision: () => 0,
    previewRoutes: noop,
    edit: noop,
    labelMenu: noop,
    previewText: noop,
    operate: noop,
    startGesture: noop,
    finishResize: noop,
    resize: noop,
    open: noop,
  };
  const stage = document.createElement('div');
  stage.inert = true;
  stage.className = 'canvas';
  Object.assign(stage.style, {
    position: 'fixed',
    left: '-10000px',
    top: '0',
    width: width + 'px',
    height: height + 'px',
  });
  document.body.append(stage);
  const root = createRoot(stage);
  try {
    flushSync(() =>
      root.render(
        <CanvasActionsProvider actions={actions} bundleConnections>
          <ReactFlow
            id="thumbnail"
            defaultNodes={nodes}
            defaultEdges={edges}
            nodeTypes={{ object: ObjectCard }}
            edgeTypes={{ connector: Relationship }}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            deleteKeyCode={null}
            panActivationKeyCode={null}
            zoomActivationKeyCode={null}
          />
        </CanvasActionsProvider>,
      ),
    );
    await document.fonts.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    const bounds = renderedBounds(
      stage,
      new Set([...nodes, ...edges].map((item) => item.id)),
    );
    const {
      x,
      y,
      zoom: scale,
    } = getViewportForBounds(bounds, width, height, 0, 2, 0.12);
    return await captureBoardImage(
      {
        width,
        height,
        scale,
        bounds: {
          x: -x / scale,
          y: -y / scale,
          width: width / scale,
          height: height / scale,
        },
      },
      undefined,
      stage,
    );
  } finally {
    root.unmount();
    stage.remove();
  }
}

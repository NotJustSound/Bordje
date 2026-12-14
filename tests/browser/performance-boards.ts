import type { Board } from '../../src/board/model';

// Fixed UUIDs, geometry and topology keep before/after runs comparable.
function uuid(index: number): string {
  return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
}

export const workloads = [
  { name: 'objects', objects: 1000, connections: 0 },
  { name: 'connections', objects: 100, connections: 2000 },
  { name: 'mixed', objects: 1000, connections: 2000 },
] as const;

export function performanceBoard(workload: (typeof workloads)[number]): Board {
  const board: Board = {
    schemaVersion: 3,
    id: uuid(1),
    name: `Performance: ${workload.name}`,
    legend: { schemaVersion: 1, types: [] },
    nodes: [],
    edges: [],
    layout: { objects: {}, connectors: {} },
  };
  const columns = Math.ceil(Math.sqrt(workload.objects));
  for (let i = 0; i < workload.objects; i++) {
    const id = uuid(i + 2);
    board.nodes.push({ id, text: `Object ${i + 1}\nPerformance workload` });
    board.layout.objects[id] = {
      x: (i % columns) * 260,
      y: Math.floor(i / columns) * 160,
      width: 180,
      height: 80,
      shape: i % 3 === 0 ? 'rounded' : 'rectangle',
      fill: ['#345678', '#567834', '#783456'][i % 3],
      border: '#abcdef',
      color: '#ffffff',
    };
  }
  for (let i = 0; i < workload.connections; i++) {
    const source = i % workload.objects;
    // Each pass uses a different target offset; no self or duplicate pairs.
    const offset = 1 + Math.floor(i / workload.objects);
    const id = uuid(workload.objects + i + 2);
    board.edges.push({
      id,
      source: board.nodes[source].id,
      target: board.nodes[(source + offset) % workload.objects].id,
      label: i % 5 === 0 ? `Connection ${i + 1}` : '',
      direction: 'forward',
    });
    board.layout.connectors[id] = {
      routing: 'elbow',
      sourceSide: 'right',
      targetSide: 'left',
      color: '#abcdef',
    };
  }
  return board;
}

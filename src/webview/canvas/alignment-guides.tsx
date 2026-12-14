import { useViewport } from '@xyflow/react';
import type { AlignmentGuide } from './snapping';

export function AlignmentGuides({ guides }: { guides: AlignmentGuide[] }) {
  const { zoom } = useViewport();
  return (
    <svg className="alignment-guides" aria-hidden="true">
      {guides.map((guide, index) => {
        const horizontal = guide.axis === 'y';
        if (guide.distance === undefined)
          return (
            <line
              key={index}
              data-axis={guide.axis}
              x1={horizontal ? guide.from : guide.position}
              y1={horizontal ? guide.position : guide.from}
              x2={horizontal ? guide.to : guide.position}
              y2={horizontal ? guide.position : guide.to}
            />
          );
        // Distance guides run along the measured axis, with screen-sized labels.
        const x = guide.axis === 'x';
        const middle = (guide.from + guide.to) / 2;
        const tick = 4 / zoom;
        return (
          <g key={index} data-distance={guide.distance} data-axis={guide.axis}>
            <line
              x1={x ? guide.from : guide.position}
              y1={x ? guide.position : guide.from}
              x2={x ? guide.to : guide.position}
              y2={x ? guide.position : guide.to}
            />
            {[guide.from, guide.to].map((end) => (
              <line
                key={end}
                x1={x ? end : guide.position - tick}
                y1={x ? guide.position - tick : end}
                x2={x ? end : guide.position + tick}
                y2={x ? guide.position + tick : end}
              />
            ))}
            <g
              transform={`translate(${x ? middle : guide.position}, ${x ? guide.position : middle}) scale(${1 / zoom})`}
            >
              <text
                x={x ? 0 : 8}
                y={-8}
                textAnchor={x ? 'middle' : 'start'}
                fill="var(--vscode-focusBorder, #6cbcff)"
                stroke="var(--vscode-editor-background, #1e1e1e)"
                strokeWidth={4}
                strokeLinejoin="round"
                paintOrder="stroke"
                fontSize={12}
              >
                {Math.round(guide.distance * 10) / 10} px
              </text>
            </g>
          </g>
        );
      })}
    </svg>
  );
}

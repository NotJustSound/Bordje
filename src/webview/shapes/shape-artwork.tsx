import { useContext } from 'react';
import {
  cylinderGeometry,
  flowchartShapePaths,
  flowchartShapes,
  type Shape,
} from '../../board/rendering/shapes';
import { ShapeContext } from './shape-library';

const roundedRadius = 18;

export function ShapeArtwork({
  shape,
  fill = 'none',
  border = 'currentColor',
  width,
  height,
  className,
  groupOutline = true,
  groupFill = false,
  groupFillOpacity = 1,
  groupOutlineOpacity = 1,
  groupFillColour,
  groupOutlineColour,
  groupOutlineStyle = 'dotted',
  outlineOnly = false,
}: {
  shape: Shape;
  fill?: string;
  border?: string;
  width?: number;
  height?: number;
  className?: string;
  groupOutline?: boolean;
  groupFill?: boolean;
  groupFillOpacity?: number;
  groupOutlineOpacity?: number;
  groupFillColour?: string;
  groupOutlineColour?: string;
  groupOutlineStyle?: 'solid' | 'striped' | 'dotted';
  outlineOnly?: boolean;
}) {
  const library = useContext(ShapeContext);
  const custom = library.shapes.find((item) => item.id === shape);
  if (custom) {
    let svg = custom.svg;
    const customFill = fill === 'none' ? '#889bb0' : fill;
    const customBorder = border === 'currentColor' ? '#cdd6e0' : border;
    if (outlineOnly) {
      svg = svg
        .replace(/<[a-z][^>]*>/gi, (tag) =>
          tag.replace(/\s(?:fill|stroke|stroke-width)="[^"]*"/g, ''),
        )
        .replace(
          /<svg\b/,
          '<svg fill="none" stroke="#8c939d" stroke-width="2"',
        );
    } else if (custom.colorMode === 'single') {
      svg = svg.replace(
        /\s(fill|stroke)="(?!none")[^"]*"/g,
        (_, attr: string) =>
          ` ${attr}="${attr === 'fill' ? customFill : customBorder}"`,
      );
      svg = svg.replace(
        /<svg\s([^>]*)>/,
        (_, attrs: string) =>
          `<svg ${attrs.replace(/\s?(?:fill|stroke)="[^"]*"/g, '')} fill="${customFill}" stroke="${customBorder}">`,
      );
    }
    svg = svg.replace(
      '<svg ',
      `<svg preserveAspectRatio="${custom.preserveAspectRatio ? 'xMidYMid meet' : 'none'}" `,
    );
    return (
      <img
        className={className}
        src={`data:image/svg+xml,${encodeURIComponent(svg)}`}
        alt=""
        aria-hidden="true"
        style={{
          width: '100%',
          height: '100%',
          objectFit: custom.preserveAspectRatio ? 'contain' : 'fill',
        }}
      />
    );
  }
  const squareIcon = ['connector', 'or', 'summing-junction'].includes(shape);
  const w = width ?? (squareIcon ? 120 : 200);
  const h = height ?? 120;
  const isFlowchart = flowchartShapes.includes(
    shape as (typeof flowchartShapes)[number],
  );
  const paths = isFlowchart
    ? flowchartShapePaths(shape as (typeof flowchartShapes)[number], w, h)
    : undefined;
  const cylinder = shape === 'cylinder' ? cylinderGeometry(w, h) : undefined;
  const radius =
    shape === 'rounded' || shape === 'group'
      ? Math.min(
          roundedRadius,
          Math.max(0, (w - 2) / 2),
          Math.max(0, (h - 2) / 2),
        )
      : 0;
  const groupColour = fill !== 'none' ? fill : border;
  return (
    <svg
      className={className}
      width="100%"
      height="100%"
      viewBox={shape === 'text' ? '0 0 200 120' : `0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {paths ? (
        paths.map((d, index) => (
          <path
            key={index}
            d={d}
            fill={index && shape !== 'multiple-documents' ? 'none' : fill}
            stroke={border}
          />
        ))
      ) : shape === 'ellipse' ? (
        <ellipse
          cx={w / 2}
          cy={h / 2}
          rx={Math.max(0.5, (w - 2) / 2)}
          ry={Math.max(0.5, (h - 2) / 2)}
          fill={fill}
          stroke={border}
        />
      ) : shape === 'diamond' ? (
        <polygon
          points={`${w / 2},1 ${w - 1},${h / 2} ${w / 2},${h - 1} 1,${h / 2}`}
          fill={fill}
          stroke={border}
        />
      ) : cylinder ? (
        <>
          <path d={cylinder.body} fill={fill} stroke={border} />
          <ellipse
            cx={cylinder.cx}
            cy={cylinder.cy}
            rx={cylinder.rx}
            ry={cylinder.ry}
            fill={fill}
            stroke={border}
          />
        </>
      ) : shape === 'text' ? (
        <text x="70" y="90" fill={border} fontSize="90">
          T
        </text>
      ) : (
        <rect
          x={1}
          y={1}
          width={Math.max(0, w - 2)}
          height={Math.max(0, h - 2)}
          rx={radius}
          ry={radius}
          className={
            shape === 'group' && !groupOutline
              ? 'group-outline-hidden'
              : undefined
          }
          fill={
            shape === 'group'
              ? groupFill
                ? (groupFillColour ??
                  `color-mix(in srgb, ${groupColour} 20%, white)`)
                : 'transparent'
              : fill
          }
          stroke={
            shape === 'group' ? (groupOutlineColour ?? groupColour) : border
          }
          fillOpacity={
            shape === 'group' && !outlineOnly ? groupFillOpacity : undefined
          }
          strokeOpacity={
            shape === 'group' && !outlineOnly ? groupOutlineOpacity : undefined
          }
          strokeDasharray={
            shape === 'group' && !outlineOnly
              ? groupOutlineStyle === 'dotted'
                ? '0 6'
                : groupOutlineStyle === 'striped'
                  ? '8 5'
                  : undefined
              : undefined
          }
          strokeLinecap={shape === 'group' ? 'round' : undefined}
        />
      )}
    </svg>
  );
}

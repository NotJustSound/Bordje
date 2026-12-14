import { useContext } from 'react';
import { flowchartPaths, type Shape } from '../../board/rendering/shapes';
import { ShapeContext } from './shape-library';

const roundedRadius = 18;

export function ShapeArtwork({
  shape,
  fill = 'none',
  border = 'currentColor',
  width = 200,
  height = 120,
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
  const paths = flowchartPaths[shape as keyof typeof flowchartPaths];
  const groupColour = fill !== 'none' ? fill : border;
  return (
    <svg
      className={className}
      width="100%"
      height="100%"
      viewBox={
        ['connector', 'or', 'summing-junction'].includes(shape)
          ? '40 0 120 120'
          : '0 0 200 120'
      }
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
        <ellipse cx="100" cy="60" rx="98" ry="58" fill={fill} stroke={border} />
      ) : shape === 'diamond' ? (
        <polygon
          points="100,2 198,60 100,118 2,60"
          fill={fill}
          stroke={border}
        />
      ) : shape === 'cylinder' ? (
        <>
          <path
            d="M2 18 A98 16 0 0 1 198 18 L198 102 A98 16 0 0 1 2 102 Z"
            fill={fill}
            stroke={border}
          />
          <ellipse
            cx="100"
            cy="18"
            rx="98"
            ry="16"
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
          x="1"
          y="1"
          width="198"
          height="118"
          rx={
            shape === 'rounded' || shape === 'group'
              ? (roundedRadius * 200) / width
              : 0
          }
          ry={
            shape === 'rounded' || shape === 'group'
              ? (roundedRadius * 120) / height
              : 0
          }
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

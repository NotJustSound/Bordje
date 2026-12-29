export type ClipBox = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

const epsilon = 1e-6;
const joinEpsilon = 1e-4;
const tokenPattern = /[A-Za-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;

function insideBox(x: number, y: number, box: ClipBox): boolean {
  return x > box.left && x < box.right && y > box.top && y < box.bottom;
}

function clipLineInterval(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  box: ClipBox,
): [number, number] | undefined {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const checks: [number, number][] = [
    [-dx, x0 - box.left],
    [dx, box.right - x0],
    [-dy, y0 - box.top],
    [dy, box.bottom - y0],
  ];
  for (let i = 0; i < 4; i++) {
    const p = checks[i][0];
    const q = checks[i][1];
    if (Math.abs(p) < epsilon) {
      if (q <= 0) return undefined;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return undefined;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return undefined;
        if (r < t1) t1 = r;
      }
    }
  }
  return t1 - t0 > epsilon ? [t0, t1] : undefined;
}

function clipArcSubpaths(
  x0: number,
  y0: number,
  r: number,
  sweep: number,
  x1: number,
  y1: number,
  box: ClipBox,
): {
  changed: boolean;
  pieces: { sx: number; sy: number; ex: number; ey: number; r: number }[];
} {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const chord = Math.hypot(dx, dy);
  if (chord < epsilon || r < epsilon) {
    return { changed: false, pieces: [{ sx: x0, sy: y0, ex: x1, ey: y1, r }] };
  }
  const halfChord = chord / 2;
  const effectiveR = Math.max(r, halfChord);
  const h = Math.sqrt(
    Math.max(0, effectiveR * effectiveR - halfChord * halfChord),
  );
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const nx = -dy / chord;
  const ny = dx / chord;
  const sign = sweep ? 1 : -1;
  const cx = mx + sign * nx * h;
  const cy = my + sign * ny * h;
  if (
    cx + effectiveR <= box.left ||
    cx - effectiveR >= box.right ||
    cy + effectiveR <= box.top ||
    cy - effectiveR >= box.bottom
  ) {
    return {
      changed: false,
      pieces: [{ sx: x0, sy: y0, ex: x1, ey: y1, r: effectiveR }],
    };
  }
  const a0 = Math.atan2(y0 - cy, x0 - cx);
  const a1 = Math.atan2(y1 - cy, x1 - cx);
  let delta = a1 - a0;
  if (sweep) {
    if (delta < 0) delta += Math.PI * 2;
  } else if (delta > 0) {
    delta -= Math.PI * 2;
  }
  if (Math.abs(delta) < epsilon) {
    return {
      changed: false,
      pieces: [{ sx: x0, sy: y0, ex: x1, ey: y1, r: effectiveR }],
    };
  }
  const ts: number[] = [0, 1];
  const pushPoint = (ix: number, iy: number) => {
    let angle = Math.atan2(iy - cy, ix - cx) - a0;
    if (sweep) {
      while (angle < 0) angle += Math.PI * 2;
      while (angle > Math.PI * 2) angle -= Math.PI * 2;
    } else {
      while (angle > 0) angle -= Math.PI * 2;
      while (angle < -Math.PI * 2) angle += Math.PI * 2;
    }
    const t = angle / delta;
    if (t > epsilon && t < 1 - epsilon) ts.push(t);
  };
  const r2 = effectiveR * effectiveR;
  for (const bx of [box.left, box.right]) {
    const ox = bx - cx;
    const rem = r2 - ox * ox;
    if (rem < -epsilon) continue;
    const oy = Math.sqrt(Math.max(0, rem));
    for (const iy of [cy - oy, cy + oy])
      if (iy >= box.top - epsilon && iy <= box.bottom + epsilon)
        pushPoint(bx, iy);
  }
  for (const by of [box.top, box.bottom]) {
    const oy = by - cy;
    const rem = r2 - oy * oy;
    if (rem < -epsilon) continue;
    const ox = Math.sqrt(Math.max(0, rem));
    for (const ix of [cx - ox, cx + ox])
      if (ix >= box.left - epsilon && ix <= box.right + epsilon)
        pushPoint(ix, by);
  }
  ts.sort((a, b) => a - b);
  const unique: number[] = [ts[0]];
  for (let i = 1; i < ts.length; i++)
    if (ts[i] - unique[unique.length - 1] > epsilon) unique.push(ts[i]);
  const pieces: {
    sx: number;
    sy: number;
    ex: number;
    ey: number;
    r: number;
  }[] = [];
  let changed = false;
  for (let i = 1; i < unique.length; i++) {
    const ta = unique[i - 1];
    const tb = unique[i];
    const midAngle = a0 + delta * ((ta + tb) / 2);
    if (
      insideBox(
        cx + effectiveR * Math.cos(midAngle),
        cy + effectiveR * Math.sin(midAngle),
        box,
      )
    ) {
      changed = true;
      continue;
    }
    const startAngle = a0 + delta * ta;
    const endAngle = a0 + delta * tb;
    pieces.push({
      sx: ta === 0 ? x0 : cx + effectiveR * Math.cos(startAngle),
      sy: ta === 0 ? y0 : cy + effectiveR * Math.sin(startAngle),
      ex: tb === 1 ? x1 : cx + effectiveR * Math.cos(endAngle),
      ey: tb === 1 ? y1 : cy + effectiveR * Math.sin(endAngle),
      r: effectiveR,
    });
  }
  return { changed, pieces };
}

/**
 * Subtract an axis-aligned transparent label gap box directly from an SVG
 * `M`/`L`/`A` path string, avoiding per-edge SVG `<mask>` offscreen layers.
 * Returns the original `d` string untouched when nothing intersects `box`.
 */
export function clipPathAroundBox(d: string, box: ClipBox): string {
  if (!d || box.right <= box.left || box.bottom <= box.top) return d;
  const tokens = d.match(tokenPattern);
  if (!tokens || tokens.length === 0) return d;
  const out: string[] = [];
  let changed = false;
  let i = 0;
  let cmd = '';
  let x = 0;
  let y = 0;
  let hasPen = false;
  let penX = 0;
  let penY = 0;

  const ensureMove = (sx: number, sy: number) => {
    if (!hasPen || Math.hypot(sx - penX, sy - penY) > joinEpsilon) {
      out.push(`M ${sx} ${sy}`);
      hasPen = true;
      penX = sx;
      penY = sy;
    }
  };
  const emitLine = (sx: number, sy: number, ex: number, ey: number) => {
    ensureMove(sx, sy);
    out.push(`L ${ex} ${ey}`);
    penX = ex;
    penY = ey;
  };
  const emitArc = (
    sx: number,
    sy: number,
    r: number,
    sweep: number,
    ex: number,
    ey: number,
  ) => {
    ensureMove(sx, sy);
    out.push(`A ${r} ${r} 0 0 ${sweep} ${ex} ${ey}`);
    penX = ex;
    penY = ey;
  };

  while (i < tokens.length) {
    const token = tokens[i];
    if (
      token.length === 1 &&
      ((token >= 'A' && token <= 'Z') || (token >= 'a' && token <= 'z'))
    ) {
      cmd = token;
      i++;
      if (cmd !== 'M' && cmd !== 'L' && cmd !== 'A') return d;
    }
    if (cmd === 'M') {
      if (i + 1 >= tokens.length) return d;
      x = Number(tokens[i++]);
      y = Number(tokens[i++]);
      cmd = 'L';
    } else if (cmd === 'L') {
      if (i + 1 >= tokens.length) return d;
      const nx = Number(tokens[i++]);
      const ny = Number(tokens[i++]);
      if (
        Math.max(x, nx) <= box.left ||
        Math.min(x, nx) >= box.right ||
        Math.max(y, ny) <= box.top ||
        Math.min(y, ny) >= box.bottom
      ) {
        emitLine(x, y, nx, ny);
      } else {
        const hit = clipLineInterval(x, y, nx, ny, box);
        if (!hit) {
          emitLine(x, y, nx, ny);
        } else {
          changed = true;
          const [t0, t1] = hit;
          const dx = nx - x;
          const dy = ny - y;
          if (t0 > epsilon) emitLine(x, y, x + dx * t0, y + dy * t0);
          if (t1 < 1 - epsilon) emitLine(x + dx * t1, y + dy * t1, nx, ny);
        }
      }
      x = nx;
      y = ny;
    } else if (cmd === 'A') {
      if (i + 6 >= tokens.length) return d;
      const rx = Number(tokens[i++]);
      const ry = Number(tokens[i++]);
      const xRot = Number(tokens[i++]);
      const largeArc = Number(tokens[i++]);
      const sweep = Number(tokens[i++]);
      const nx = Number(tokens[i++]);
      const ny = Number(tokens[i++]);
      if (Math.abs(rx - ry) > 1e-4 || Math.abs(xRot) > 1e-4 || largeArc !== 0)
        return d;
      const res = clipArcSubpaths(x, y, rx, sweep, nx, ny, box);
      if (res.changed) changed = true;
      for (const piece of res.pieces)
        emitArc(piece.sx, piece.sy, piece.r, sweep, piece.ex, piece.ey);
      x = nx;
      y = ny;
    } else {
      return d;
    }
  }
  return changed ? out.join(' ') : d;
}

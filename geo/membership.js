import { SCALE } from './constants.js';

export function scaledDecimal(value) {
  const grid = Math.round(value * SCALE);
  if (grid / SCALE === value) return [BigInt(grid), 1n];
  const [mantissa, exponent = '0'] = value.toString().split('e');
  const places = mantissa.split('.')[1]?.length ?? 0;
  const shift = Number(exponent) - places + 7;
  const digits = BigInt(mantissa.replace('.', ''));
  return shift < 0 ? [digits, 10n ** BigInt(-shift)] : [digits * 10n ** BigInt(shift), 1n];
}

export function rationalPoint(longitude, latitude) {
  const [x, dx] = scaledDecimal(longitude);
  const [y, dy] = scaledDecimal(latitude);
  const d = dx > dy ? dx : dy;
  return [x * (d / dx), y * (d / dy), d];
}

export function determinant(ax, ay, dx, dy, [nx, ny, denominator]) {
  return dx * (ny - ay * denominator) - dy * (nx - ax * denominator);
}

function boxOf(points) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  }
  return box;
}

function within(box, x, y) {
  return box[0] <= x && x <= box[2] && box[1] <= y && y <= box[3];
}

function ringOf({ points, grid, roles }) {
  const edges = roles.map((role, i) => {
    const a = points[i], b = points[i + 1];
    const [ax, ay] = grid[i];
    const [bx, by] = grid[i + 1];
    return { a, b, role, box: boxOf([a, b]), ax: BigInt(ax), ay: BigInt(ay),
      dx: BigInt(bx) - BigInt(ax), dy: BigInt(by) - BigInt(ay) };
  });
  return { box: boxOf(points), edges };
}

function orientation(edge, query) {
  return determinant(edge.ax, edge.ay, edge.dx, edge.dy, query);
}

// Return chart membership including closure. The caller gives physical shore priority.
function ringClass(ring, x, y, query, stats) {
  if (!within(ring.box, x, y)) return 0;
  if (stats) stats.ringCandidates++;
  let winding = 0;
  for (const edge of ring.edges) {
    if (stats) stats.ringEdges++;
    const up = edge.a[1] <= y && y < edge.b[1];
    const down = edge.b[1] <= y && y < edge.a[1];
    const boxHit = within(edge.box, x, y);
    if (!boxHit && (!(up || down) || x >= edge.box[2])) continue;
    if (stats) stats.ringDeterminants++;
    const sign = orientation(edge, query);
    if (boxHit && sign === 0n) return 2;
    if (up && sign > 0n) winding++;
    if (down && sign < 0n) winding--;
  }
  return winding === 0 ? 0 : 1;
}

function makeScope(parts, shores) {
  const polar = [-90, 90].map(pole => {
    if (shores.some(({ a, b }) => a[1] === pole || b[1] === pole)) return 'boundary';
    return parts.some(([outer]) => outer.edges.some(({ a }) => a[1] === pole)) ? 'interior' : 'exterior';
  });
  return { parts, shores, polar };
}

export function emptyStatistics() {
  return { queries: 0, poles: 0, seamQueries: 0, rationalRepresentatives: 0, shoreEdges: 0,
    shoreCandidates: 0, partEnvelopes: 0, partCandidates: 0, ringCandidates: 0, ringEdges: 0,
    ringDeterminants: 0 };
}

// Flat scans establish the unindexed reference. All compiled data stay in
// the closure and are prepared only from verified geometry at public intake.
export function compileExact(features) {
  const scopes = new Map(features.map(({ id, parts }) => {
    const rings = parts.map(part => part.map(ringOf));
    const shores = rings.flat().flatMap(ring => ring.edges.filter(edge => edge.role === 'shore'));
    return [id, makeScope(rings, shores)];
  }));
  const union = makeScope([...scopes.values()].flatMap(scope => scope.parts),
    [...scopes.values()].flatMap(scope => scope.shores));

  return function classifyExact(point, featureId, stats) {
    if (!Array.isArray(point) || point.length !== 2) throw new TypeError('Expected [longitude, latitude]');
    const [x, y] = point;
    const pole = Math.abs(y) === 90;
    if (!Number.isFinite(y) || Math.abs(y) > 90 ||
        (!(pole && x === null) && (!Number.isFinite(x) || Math.abs(x) > 180))) {
      throw new RangeError('Invalid chart position');
    }
    const scope = featureId === undefined ? union : scopes.get(featureId);
    if (!scope) throw new RangeError('Unknown land feature');
    if (stats) stats.queries++;
    if (pole) {
      if (stats) stats.poles++;
      return scope.polar[y > 0 ? 1 : 0];
    }
    const seam = Math.abs(x) === 180;
    if (stats && seam) stats.seamQueries++;
    const query = rationalPoint(x, y);
    let member = false;
    for (let side = 0; side < (seam ? 2 : 1); side++) {
      const lon = side === 0 ? x : -x;
      if (side) query[0] = -query[0];
      if (stats && query[2] !== 1n) stats.rationalRepresentatives++;
      for (const shore of scope.shores) {
        if (stats) stats.shoreEdges++;
        if (!within(shore.box, lon, y)) continue;
        if (stats) stats.shoreCandidates++;
        if (orientation(shore, query) === 0n) return 'boundary';
      }
      if (member) continue;
      for (const part of scope.parts) {
        const outer = part[0];
        if (stats) stats.partEnvelopes++;
        if (!within(outer.box, lon, y)) continue;
        if (stats) stats.partCandidates++;
        if (!ringClass(outer, lon, y, query, stats)) continue;
        let inOpenHole = false;
        for (let i = 1; i < part.length; i++) {
          if (ringClass(part[i], lon, y, query, stats) === 1) {
            inOpenHole = true;
            break;
          }
        }
        if (inOpenHole) continue;
        member = true;
        break;
      }
    }
    return member ? 'interior' : 'exterior';
  };
}

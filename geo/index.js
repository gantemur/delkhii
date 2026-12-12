import { determinant, rationalPoint } from './membership.js';
import { locate, closedStart } from './grid.js';

const RING_SCALE = 4;
const RING_ROWS = 180 * RING_SCALE;
const SHORE_COLUMNS = 360;
const SHORE_ROWS = 180;
const ASSIGNMENT_LIMIT = 1_000_000;
const SOURCE_SCALE = 10_000_000;

function box(path) {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (const [x, y] of path) {
    west = Math.min(west, x); south = Math.min(south, y);
    east = Math.max(east, x); north = Math.max(north, y);
  }
  return { west, south, east, north };
}

function within(b, x, y) {
  return x >= b.west && x <= b.east && y >= b.south && y <= b.north;
}

function southRow(edge) {
  return closedStart(edge.south, -90, RING_SCALE, RING_ROWS);
}

function northRow(edge) {
  return locate(edge.north, -90, RING_SCALE, RING_ROWS);
}

// Compact append-only buckets in stable input order. Two bounded passes
// count and fill placements. Positions are array indices, not coordinates.
function buckets(items, count, forBuckets, size) {
  const offsets = new Uint32Array(count + 1);
  for (let id = 0; id < items.length; id++) {
    forBuckets(items[id], bin => {
      if (++size.assignments > ASSIGNMENT_LIMIT) throw new RangeError('geography index work budget');
      offsets[bin + 1]++;
    });
  }
  for (let i = 1; i < offsets.length; i++) offsets[i] += offsets[i - 1];
  const ids = new Uint16Array(offsets[count]);
  const cursor = offsets.slice(0, count);
  for (let id = 0; id < items.length; id++) {
    forBuckets(items[id], bin => { ids[cursor[bin]++] = id; });
  }
  size.retainedBytes += offsets.byteLength + ids.byteLength;
  size.temporaryPeakBytes = Math.max(size.temporaryPeakBytes, cursor.byteLength);
  return { ids, offsets };
}

function latitudeBuckets(items, first, last, size) {
  const built = buckets(items, last - first + 1, (item, add) => {
    for (let r = southRow(item); r <= northRow(item); r++) add(r - first);
  }, size);
  return { ...built, first };
}

function makeShoreBuckets(edges, size) {
  return buckets(edges, SHORE_COLUMNS * SHORE_ROWS, (edge, add) => {
    const first = closedStart(edge.south, -90, 1, SHORE_ROWS);
    const last = locate(edge.north, -90, 1, SHORE_ROWS);
    const lo = closedStart(edge.west, -180, 1, SHORE_COLUMNS);
    const hi = locate(edge.east, -180, 1, SHORE_COLUMNS);
    for (let y = first; y <= last; y++) {
      const row = y * SHORE_COLUMNS;
      for (let x = lo; x <= hi; x++) add(row + x);
    }
  }, size);
}

export function chartRecords(land) {
  const parts = [], shores = [], allEdges = [];
  for (const { id, geometry, properties } of land.features) {
    const multi = geometry.type === 'MultiPolygon';
    const polygons = multi ? geometry.coordinates : [geometry.coordinates];
    const roles = multi ? properties.edgeRoles : [properties.edgeRoles];
    for (const [p, polygon] of polygons.entries()) {
      const partId = id + '/' + p;
      const rings = polygon.map((points, r) => {
        const ringId = partId + '/' + r;
        const edges = roles[p][r].map((role, e) => {
          const [x0, y0] = points[e], [x1, y1] = points[e + 1];
          const ax = BigInt(Math.round(x0 * SOURCE_SCALE)), ay = BigInt(Math.round(y0 * SOURCE_SCALE));
          const bx = BigInt(Math.round(x1 * SOURCE_SCALE)), by = BigInt(Math.round(y1 * SOURCE_SCALE));
          const edge = { id: ringId + '/' + e, feature: id,
            west: Math.min(x0, x1), east: Math.max(x0, x1), south: Math.min(y0, y1), north: Math.max(y0, y1),
            sense: Math.sign(y1 - y0), vertical: x0 === x1, southX: y0 <= y1 ? x0 : x1,
            northX: y0 <= y1 ? x1 : x0, ax, ay, dx: bx - ax, dy: by - ay };
          Object.freeze(edge);
          allEdges.push(edge);
          if (role === 'shore') shores.push(edge);
          return edge;
        });
        return { id: ringId, ...box(points), edges };
      });
      const { west, south, east, north } = rings[0];
      parts.push({ id: partId, feature: id, west, south, east, north, rings });
    }
  }
  return { parts, shores, allEdges };
}

function checkPointShape(point) {
  if (!Array.isArray(point) || point.length !== 2) throw new TypeError('Expected [longitude, latitude]');
}

function checkChart(x, y) {
  const pole = Math.abs(y) === 90;
  if (!Number.isFinite(y) || Math.abs(y) > 90 ||
      (!(pole && x === null) && (!Number.isFinite(x) || Math.abs(x) > 180))) {
    throw new RangeError('Invalid chart position');
  }
  return pole;
}

export function compileIndex(records, features, exact, cache = null) {
  const { parts, shores, allEdges } = records;
  if (Math.max(parts.length, shores.length, allEdges.length) > 65_535) throw new RangeError('geography index record budget');
  const scopes = new Set(features);
  const size = { retainedBytes: 0, temporaryPeakBytes: 0, assignments: 0,
    parts: parts.length, shores: shores.length, edges: allEdges.length, rings: 0,
    ringLatitudeStep: 1 / RING_SCALE, shoreCellStep: 1 };
  const partIndex = latitudeBuckets(parts, 0, RING_ROWS - 1, size);
  const shoreIndex = makeShoreBuckets(shores, size);
  for (const part of parts) {
    for (const ring of part.rings) {
      size.rings++;
      ring.index = latitudeBuckets(ring.edges, southRow(ring), northRow(ring), size);
      Object.freeze(ring.edges);
      Object.freeze(ring);
    }
    Object.freeze(part.rings);
    Object.freeze(part);
  }
  Object.freeze(parts);
  Object.freeze(shores);
  const work = Object.freeze(size);

  function scopeOf(feature) {
    if (feature !== undefined && !scopes.has(feature)) throw new RangeError('Unknown land feature');
  }

  function shoreAt(x, y, feature, stats) {
    const cell = locate(y, -90, 1, SHORE_ROWS) * SHORE_COLUMNS + locate(x, -180, 1, SHORE_COLUMNS);
    const { ids, offsets } = shoreIndex;
    let state;
    for (let i = offsets[cell]; i < offsets[cell + 1]; i++) {
      const edge = shores[ids[i]];
      if (stats) stats.shoreVisits++;
      if ((feature !== undefined && feature !== edge.feature) || !within(edge, x, y)) continue;
      if (stats) stats.shoreBoxes++;
      if (!edge.sense || edge.vertical) return true;
      if (y === edge.south || y === edge.north) {
        if (x === (y === edge.south ? edge.southX : edge.northX)) return true;
        continue;
      }
      if (x === edge.west || x === edge.east) continue;
      if (!state) {
        if (stats) stats.rationalTuples++;
        state = { query: rationalPoint(x, y), edge: null, turn: 0n };
      }
      if (stats) stats.shoreDeterminants++;
      const turn = determinant(edge.ax, edge.ay, edge.dx, edge.dy, state.query);
      if (turn === 0n) return true;
      // The same edge record may appear again in winding. Keep the last
      // sign and the exact query for this chart representative only.
      state.edge = edge;
      state.turn = turn;
    }
    return state;
  }

  function regionAt(x, y, feature, stats, shore) {
    const row = locate(y, -90, RING_SCALE, RING_ROWS);
    const { ids, offsets } = partIndex;
    let query = shore?.query;
    for (let i = offsets[row]; i < offsets[row + 1]; i++) {
      const part = parts[ids[i]];
      if (stats) stats.partVisits++;
      if ((feature !== undefined && feature !== part.feature) || !within(part, x, y)) continue;
      if (stats) stats.partBoxes++;
      let included = true;
      for (let r = 0; r < part.rings.length; r++) {
        const ring = part.rings[r];
        if (!within(ring, x, y)) continue;
        const { ids: ringIds, offsets: ringOffsets, first } = ring.index;
        const ri = row - first;
        let winding = 0, onChart = false;
        for (let j = ringOffsets[ri]; j < ringOffsets[ri + 1]; j++) {
          const edge = ring.edges[ringIds[j]];
          if (stats) stats.ringVisits++;
          if (y < edge.south || y > edge.north) continue;
          const active = edge.sense !== 0 && y < edge.north;
          const inX = x >= edge.west && x <= edge.east;
          if (stats) {
            if (active) stats.activeCrossings++;
            if (inX) stats.closedRingBoxes++;
          }
          if (!inX) {
            if (active && x < edge.west) winding += edge.sense;
            continue;
          }
          if (!edge.sense || edge.vertical) {
            onChart = true;
            break;
          }
          if (y === edge.south || y === edge.north) {
            const endpoint = y === edge.south ? edge.southX : edge.northX;
            if (x === endpoint) {
              onChart = true;
              break;
            }
            if (active && x < endpoint) winding += edge.sense;
            continue;
          }
          if (x === edge.west || x === edge.east) {
            if (x === edge.west) winding += edge.sense;
            continue;
          }
          let turn;
          if (shore?.edge === edge) {
            if (stats) stats.reusedShoreTurns++;
            turn = shore.turn;
          } else {
            if (!query) {
              if (stats) stats.rationalTuples++;
              query = rationalPoint(x, y);
            }
            if (stats) stats.ringDeterminants++;
            turn = determinant(edge.ax, edge.ay, edge.dx, edge.dy, query);
          }
          if (turn === 0n) {
            onChart = true;
            break;
          }
          if (active && (edge.sense > 0 ? turn > 0n : turn < 0n)) winding += edge.sense;
        }
        if (r === 0 ? !onChart && winding === 0 : !onChart && winding !== 0) {
          included = false;
          break;
        }
      }
      if (included) return true;
    }
    return false;
  }

  function evaluate(point, feature, cached, stats) {
    checkPointShape(point);
    const [x, y] = point;
    const pole = checkChart(x, y);
    scopeOf(feature);
    if (stats) stats.queries++;
    if (pole) {
      if (stats) {
        stats.poles++;
        if (cached) stats.cacheBypassed++;
      }
      return exact(point, feature);
    }
    const seam = x === -180 || x === 180;
    if (stats && seam) stats.seamQueries++;
    if (cached) {
      if (!seam && feature === undefined) {
        const entry = cache.codeAt(x, y);
        if (entry !== 0) {
          if (stats) {
            stats.cacheHits++;
            if (entry === 1) stats.cacheExterior++;
            else stats.cacheInterior++;
          }
          return entry === 1 ? 'exterior' : 'interior';
        }
        if (stats) stats.cacheMarked++;
      } else if (stats) stats.cacheBypassed++;
    }
    const first = shoreAt(x, y, feature, stats);
    if (first === true) return 'boundary';
    const second = seam ? shoreAt(-x, y, feature, stats) : undefined;
    if (second === true) return 'boundary';
    return regionAt(x, y, feature, stats, first) || (seam && regionAt(-x, y, feature, stats, second))
      ? 'interior' : 'exterior';
  }

  const classifyIndexed = (point, feature) => evaluate(point, feature, false);
  return {
    classifyIndexed,
    classifyCached: cache ? (point, feature) => evaluate(point, feature, true) : classifyIndexed,
    indexWork: work,
  };
}

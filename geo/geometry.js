import { EXTENT, GROUPS, LAND_COUNTS, OUTLINE_COUNTS, sourceFeature } from './constants.js';
import { equal, gridPoint, requireThat, samePoint } from './validation.js';

const featureIds = [...GROUPS.map(([a]) => sourceFeature(a)[0]),
  ...Array.from({ length: 127 }, (_, i) => i).filter(fid => !GROUPS.flat().includes(fid))
    .map(fid => sourceFeature(fid)[0])];

function validateRing(points, roles, ringIndex, label, counts, extent) {
  requireThat(Array.isArray(points) && points.length >= 4 &&
    Array.isArray(roles) && roles.length === points.length - 1, label + ' ring shape/roles');
  const grid = points.map(gridPoint);
  requireThat(samePoint(grid[0], grid.at(-1)), label + ' ring closure');
  const visited = new Set();
  let area = 0n;
  for (let i = 0; i < roles.length; i++) {
    const [ax, ay] = grid[i], [bx, by] = grid[i + 1];
    const [x, y] = points[i];
    const [nextX, nextY] = points[i + 1];
    extent[0] = Math.min(extent[0], x);
    extent[1] = Math.min(extent[1], y);
    extent[2] = Math.max(extent[2], x);
    extent[3] = Math.max(extent[3], y);
    const vertex = ax + ',' + ay;
    requireThat(!visited.has(vertex), label + ' repeated chart vertex');
    visited.add(vertex);
    area += BigInt(ax) * BigInt(by) - BigInt(ay) * BigInt(bx);
    const role = roles[i];
    const onPole = Math.abs(y) === 90 && y === nextY;
    const onMeridian = Math.abs(x) === 180 && x === nextX;
    requireThat(role === 'shore' && !onPole ||
      ringIndex === 0 && (role === 'pole' && onPole ||
        role === 'seam' && onMeridian && Math.sign(nextY - y) === Math.sign(x)),
    label + ' edge role');
    counts[role]++;
  }
  requireThat(ringIndex === 0 ? area > 0n : area < 0n, label + ' ring winding');
  counts.rings++;
  counts.positions += points.length;
  counts.edges += roles.length;
  return { points, grid, roles };
}

function validateLand(land) {
  requireThat(land?.type === 'FeatureCollection' && land.layerId === 'land' &&
    Array.isArray(land.features), 'land collection');
  equal(land.features.map(feature => feature.id), featureIds, 'canonical land IDs/order');
  const counts = Object.fromEntries(Object.keys(LAND_COUNTS).map(key => [key, 0]));
  const extent = [Infinity, Infinity, -Infinity, -Infinity];
  const features = land.features.map(({ id, type, geometry, properties }) => {
    const multi = id.startsWith('ne-land-group-');
    requireThat(type === 'Feature' && geometry?.type === (multi ? 'MultiPolygon' : 'Polygon'),
      id + ' geometry type');
    equal(Object.keys(properties ?? {}), ['edgeRoles'], id + ' land properties');
    const coords = multi ? geometry.coordinates : [geometry.coordinates];
    const labels = multi ? properties.edgeRoles : [properties.edgeRoles];
    requireThat(Array.isArray(coords) && coords.length === (multi ? 2 : 1) &&
      Array.isArray(labels) && labels.length === coords.length, id + ' polygon nesting');
    counts.features++;
    return { id, parts: coords.map((part, p) => {
      const caspian = id === 'ne-land-group-91-112' && p === 1;
      requireThat(Array.isArray(part) && part.length === (caspian ? 2 : 1) &&
        Array.isArray(labels[p]) && labels[p].length === part.length, id + ' ring nesting');
      counts.parts++;
      return part.map((ring, r) => validateRing(ring, labels[p][r], r, id + '/' + p + '/' + r, counts, extent));
    }) };
  });
  equal(counts, LAND_COUNTS, 'land inventory');
  equal(extent, EXTENT, 'land envelope');
  return features;
}

function maximalRuns(roles) {
  const n = roles.length;
  const cut = roles.findIndex(role => role !== 'shore');
  if (cut === -1) return [[0, n]];
  const runs = [];
  let count = 0;
  for (let step = 1; step <= n; step++) {
    const i = (cut + step) % n;
    if (roles[i] === 'shore') count++;
    else if (count) {
      runs.push([(i + n - count) % n, count]);
      count = 0;
    }
  }
  return runs;
}

function validateOutline(outline, features) {
  requireThat(outline?.type === 'FeatureCollection' && outline.layerId === 'coastline' &&
    Array.isArray(outline.features), 'outline collection');
  let run = 0, positions = 0;
  const edges = [];
  const radians = Math.PI / 180;
  for (const { id: featureId, parts } of features) {
    for (const [polygon, rings] of parts.entries()) {
      for (const [ring, { points, roles }] of rings.entries()) {
        for (const [startEdge, edgeCount] of maximalRuns(roles)) {
          const id = [featureId, polygon, ring, startEdge].join('/');
          const actual = outline.features[run++];
          requireThat(actual?.id === id && actual.type === 'Feature' &&
            actual.geometry?.type === 'LineString', 'canonical outline run ' + id);
          const ref = { featureId, polygon, ring, startEdge, edgeCount };
          equal(actual.properties, { landRefs: [ref], shoreKind: 'unclassified' },
            'outline land reference ' + id);
          const path = Array.from({ length: edgeCount + 1 }, (_, i) => points[(startEdge + i) % roles.length]);
          equal(actual.geometry.coordinates, path, 'directed outline positions ' + id);
          positions += path.length;
          for (let i = 0; i < edgeCount; i++) {
            const startDegrees = path[i], endDegrees = path[i + 1];
            edges.push({ featureId, polygon, ring, edge: (startEdge + i) % roles.length,
              shoreKind: 'unclassified', startDegrees, endDegrees,
              startRadians: startDegrees.map(x => x * radians), endRadians: endDegrees.map(x => x * radians) });
          }
        }
      }
    }
  }
  equal(outline.features.length, run, 'exact outline run count');
  equal({ features: run, parts: run, positions, edges: edges.length, references: run },
    OUTLINE_COUNTS, 'outline inventory');
  return edges;
}

function verifyCutGeometry(features) {
  const seams = new Map();
  const physicalAtMeridian = [];
  const poles = [];
  for (const { id, parts } of features) {
    for (const { points, roles } of parts.flat()) {
      for (const [i, role] of roles.entries()) {
        const [a, b] = [points[i], points[i + 1]];
        if (role === 'pole') poles.push([id, a, b]);
        if (role === 'shore' && Math.abs(a[0]) === 180 && a[0] === b[0]) {
          physicalAtMeridian.push([id, a, b]);
        }
        if (role !== 'seam') continue;
        const key = [id, Math.min(a[1], b[1]), Math.max(a[1], b[1])].join('/');
        if (!seams.has(key)) seams.set(key, []);
        seams.get(key).push([a, b]);
      }
    }
  }
  requireThat(seams.size === 4 && [...seams.values()].every(pair => pair.length === 2 &&
    pair[0][0][0] === -pair[1][0][0] &&
    pair[0][0][1] === pair[1][1][1] && pair[0][1][1] === pair[1][0][1]), 'reversed paired seam coverage');
  equal([...seams.keys()], [
    'ne-land-group-16-17/-16.5552166/-16.0671327',
    'ne-land-group-91-112/64.9797087/68.9636364',
    'ne-land-group-93-94/70.8321992/71.5157143',
    'ne-land-7/-90/-84.71338',
  ], 'canonical seam groups');
  equal(physicalAtMeridian, [
    ['ne-land-group-91-112', [180, 64.9795843], [180, 64.9797087]],
    ['ne-land-group-91-112', [180, 68.9636364], [180, 68.9637221]],
  ], 'one-sided residual shores');
  equal(poles, [['ne-land-7', [-180, -90], [0, -90]], ['ne-land-7', [0, -90], [180, -90]]],
    'South Pole incidence');
}

export function validateGeometry(land, outline) {
  const features = validateLand(land);
  verifyCutGeometry(features);
  return { features, edges: validateOutline(outline, features) };
}

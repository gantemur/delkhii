import { clamp } from './vec3.js';
import { ORTHOGRAPHIC_GRID_LIMITS } from './orthographic-grid.js';
import { inverseRow, inverseSample } from './map-projections.js';
import { isMapPort } from './map-viewport.js';

export const MAP_GRID_LIMITS = Object.freeze({ ...ORTHOGRAPHIC_GRID_LIMITS });
const caches = new WeakMap();

function limitsFor(budgets) {
  if (!budgets || typeof budgets !== 'object' || Array.isArray(budgets) ||
      Reflect.ownKeys(budgets).some(key => !Object.hasOwn(MAP_GRID_LIMITS, key))) {
    throw new TypeError('Expected map grid budgets');
  }
  const limits = { ...MAP_GRID_LIMITS, ...budgets };
  for (const [key, n] of Object.entries(limits)) {
    if (!Number.isSafeInteger(n) || n < 1 || n > MAP_GRID_LIMITS[key]) throw new RangeError(key);
  }
  return limits;
}

export function createMapGrid(port, columns, rows, subpixels = 1, budgets = {}) {
  if (!isMapPort(port)) throw new TypeError('Expected a map viewport');
  if (![columns, rows].every(n => Number.isSafeInteger(n) && n > 0)) throw new RangeError('Raster dimensions');
  const k = subpixels;
  if (![1, 2, 4].includes(k)) throw new RangeError('Subpixel pattern');
  const limits = limitsFor(budgets);
  if (columns > Math.floor(limits.maxCells / rows)) throw new RangeError('Raster exceeds maxCells');
  const cells = columns * rows, samplesPerCell = k*k, samples = cells * samplesPerCell;
  if (samples > limits.maxSamples) throw new RangeError('Raster exceeds maxSamples');
  const cacheBytes = 8 * k * (columns + 3*rows);
  const maxEvaluationBytes = 11 * cells + 8 * (3 + samplesPerCell);
  if (cacheBytes > limits.maxCacheBytes) throw new RangeError('Grid exceeds maxCacheBytes');
  if (maxEvaluationBytes > limits.maxEvaluationBytes) throw new RangeError('Grid exceeds maxEvaluationBytes');

  const { projection, frame, width, height, centre, scale } = port;
  const xs = new Float64Array(k * columns);
  const factors = new Float64Array(3 * k * rows);
  for (let i = 0; i < xs.length; i++) {
    const px = ((i + 0.5) / k) * width / columns;
    xs[i] = centre[0] + (px - width/2) / scale;
  }
  for (let j = 0; j < k * rows; j++) {
    const py = ((j + 0.5) / k) * height / rows;
    inverseRow(projection, centre[1] - (py - height/2) / scale, factors, 3*j);
  }
  const key = Object.freeze({ projection: projection.kind, frame, width, height, centre, scale, columns, rows, subpixels });
  const grid = Object.freeze({ key, cells, samplesPerCell, samples, cacheBytes, maxEvaluationBytes });
  caches.set(grid, { xs, factors });
  return grid;
}

// Preserve the accepted sampler's numerical policy without modifying its source.
function mean(values, count, largest) {
  if (count === 0) return NaN;
  if (count === 1) return values[0];

  // Leave headroom for up to 16 finite terms. Scaling only when needed and
  // by a power of two preserves small residuals after opposite large terms.
  const divisor = largest > Number.MAX_VALUE / 32 ? 32 : 1;
  let total = 0;
  let correction = 0;
  for (let i = 0; i < count; i++) {
    const value = values[i] / divisor;
    const next = total + value;
    correction += Math.abs(total) >= Math.abs(value) ? (total - next) + value : (value - next) + total;
    total = next;
  }
  return clamp((total + correction) * (divisor / count), -largest, largest);
}

function evaluate(grid, callback, scalar) {
  const cache = caches.get(grid);
  if (!cache || typeof callback !== 'function') throw new TypeError('Expected map grid and synchronous callback');
  const { xs, factors } = cache;
  const { cells, samples, samplesPerCell, cacheBytes } = grid;
  const { columns, rows, frame, subpixels: k } = grid.key;
  const valid = new Uint8Array(cells), unresolved = new Uint8Array(cells), known = new Uint8Array(cells);
  const output = scalar ? new Float64Array(cells) : new Uint8Array(cells);
  const direction = Object.preventExtensions(new Float64Array(3));
  const values = scalar ? new Float64Array(samplesPerCell) : null;
  const reasons = {};
  let validSamples = 0, unresolvedSamples = 0, knownSamples = 0, memberSamples = 0;
  let cell = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++, cell++) {
      let count = 0, members = 0, largest = 0;
      for (let q = 0; q < k; q++) {
        for (let p = 0; p < k; p++) {
          const reason = inverseSample(frame, xs[i*k+p], factors, 3*(j*k+q), direction);
          if (reason === 'outside') continue;
          if (reason) {
            unresolved[cell]++;
            unresolvedSamples++;
            reasons[reason] = (reasons[reason] ?? 0) + 1;
            continue;
          }
          valid[cell]++;
          validSamples++;
          const value = callback(direction);
          if (direction.length !== 3) throw new TypeError('Callback detached the direction buffer');
          if (value === null) continue;
          if (scalar) {
            if (!Number.isFinite(value)) throw new TypeError('Invalid scalar value');
            values[count] = value;
            largest = Math.max(largest, Math.abs(value));
          } else {
            if (typeof value !== 'boolean') throw new TypeError('Invalid region membership');
            if (value) members++;
          }
          count++;
        }
      }
      known[cell] = count;
      knownSamples += count;
      memberSamples += members;
      output[cell] = scalar ? mean(values, count, largest) : members;
    }
  }
  const diagnostics = {
    samples, validSamples, unresolvedSamples, outsideSamples: samples - validSamples - unresolvedSamples,
    reasons, callbackInvocations: validSamples, knownSamples, ...(scalar ? {} : { memberSamples }),
    cacheBytes, outputBytes: valid.byteLength + unresolved.byteLength + known.byteLength + output.byteLength,
    workingBytes: direction.byteLength + (values?.byteLength ?? 0),
  };
  return { columns, rows, samplesPerCell, valid, unresolved, known, ...(scalar ? { mean: output } : { member: output }), diagnostics };
}

export const sampleMapRegion = (grid, predicate) => evaluate(grid, predicate, false);
export const sampleMapScalarField = (grid, field) => evaluate(grid, field, true);

import { projections, unproject } from './projection.js';
import { clamp, cross, dot, finiteTuple } from './vec3.js';

const PORT_LIMIT = 1e8;
const FRAME_TOLERANCE = 64 * Number.EPSILON;
const BYTES_PER_DOUBLE = Float64Array.BYTES_PER_ELEMENT;
export const ORTHOGRAPHIC_GRID_LIMITS = Object.freeze({
  maxCells: 4_000_000,
  maxSamples: 16_000_000,
  maxCacheBytes: 128 * 2 ** 20,
  maxEvaluationBytes: 128 * 2 ** 20,
});

const caches = new WeakMap();

function exteriorBasis(frame) {
  const { r, u, n, f } = frame ?? {};
  if (f !== undefined || ![r, u, n].every(axis => finiteTuple(axis, 3) &&
      Math.abs(Math.hypot(...axis) - 1) <= FRAME_TOLERANCE)) {
    throw new TypeError('Expected an orthonormal exterior frame');
  }
  const normal = cross(r, u);
  if (Math.abs(dot(r, u)) > FRAME_TOLERANCE ||
      Math.hypot(normal[0] - n[0], normal[1] - n[1], normal[2] - n[2]) > FRAME_TOLERANCE) {
    throw new TypeError('Expected a right-handed orthonormal exterior frame');
  }
  return [Array.from(r), Array.from(u), Array.from(n)];
}

function checkedLimits(budgets) {
  if (!budgets || typeof budgets !== 'object' || Array.isArray(budgets) ||
      Object.keys(budgets).some(key => !Object.hasOwn(ORTHOGRAPHIC_GRID_LIMITS, key))) {
    throw new TypeError('Expected orthographic grid budgets');
  }
  const limits = { ...ORTHOGRAPHIC_GRID_LIMITS, ...budgets };
  for (const [key, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value < 1 || value > ORTHOGRAPHIC_GRID_LIMITS[key]) {
      throw new RangeError(`Invalid orthographic grid budget: ${key}`);
    }
  }
  return limits;
}

function axisFactors(cells, k, size, center, scale, sign) {
  const factors = new Float64Array(cells * k);
  for (let i = 0; i < cells; i++) {
    for (let p = 0; p < k; p++) {
      const logical = (i + (p + 0.5) / k) * size / cells;
      factors[i * k + p] = sign * ((logical - center) / scale);
    }
  }
  return factors;
}

export function createOrthographicGrid(port, columns, rows, subpixels = 1, budgets = {}) {
  const { projection, frame, width, height, cx, cy, scale } = port ?? {};
  if (projection !== projections.orthographic ||
      ![width, height, scale].every(v => Number.isFinite(v) && v > 0 && v <= PORT_LIMIT) ||
      scale < 1e-6 || ![cx, cy].every(v => Number.isFinite(v) && Math.abs(v) <= PORT_LIMIT)) {
    throw new TypeError('Expected a finite exterior orthographic viewport');
  }
  exteriorBasis(frame);
  if (!Number.isSafeInteger(columns) || columns < 1 || !Number.isSafeInteger(rows) || rows < 1) {
    throw new RangeError('Raster dimensions must be positive safe integers');
  }
  if (![1, 2, 4].includes(subpixels)) throw new RangeError('Subpixel pattern must be 1, 2 or 4 per axis');

  const limits = checkedLimits(budgets);
  const samplesPerCell = subpixels ** 2;
  if (columns > Math.floor(limits.maxCells / rows)) throw new RangeError('Raster exceeds maxCells');
  const cells = columns * rows;
  if (cells > Math.floor(limits.maxSamples / samplesPerCell)) throw new RangeError('Raster exceeds maxSamples');
  const samples = cells * samplesPerCell;
  const cacheBytes = BYTES_PER_DOUBLE * (samples + subpixels * (columns + rows));
  const maxEvaluationBytes = 10 * cells + BYTES_PER_DOUBLE * (3 + samplesPerCell);
  if (cacheBytes > limits.maxCacheBytes) throw new RangeError('Grid exceeds maxCacheBytes');
  if (maxEvaluationBytes > limits.maxEvaluationBytes) throw new RangeError('Grid exceeds maxEvaluationBytes');

  const xs = axisFactors(columns, subpixels, width, cx, scale, 1);
  const ys = axisFactors(rows, subpixels, height, cy, scale, -1);
  const depth = new Float64Array(samples);
  const plane = [0, 0];
  let position = 0;
  let validSamples = 0;
  // Rows, columns, subrows, subcolumns. Keep only one depth per sample.
  for (let j = 0; j < ys.length; j += subpixels) {
    for (let i = 0; i < xs.length; i += subpixels) {
      for (let q = 0; q < subpixels; q++) {
        plane[1] = ys[j + q];
        for (let p = 0; p < subpixels; p++) {
          plane[0] = xs[i + p];
          const ray = unproject(projections.orthographic, plane);
          depth[position++] = ray ? ray[2] : -1;
          if (ray) validSamples++;
        }
      }
    }
  }
  const key = Object.freeze({ projection: 'orthographic', width, height, cx, cy, scale, columns, rows, subpixels });
  const grid = Object.freeze({
    key, cells, samples, samplesPerCell, validSamples, cacheBytes, maxEvaluationBytes,
    strategy: 'float64-depth-and-axis-factors',
  });
  caches.set(grid, { xs, ys, depth });
  return grid;
}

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

function sampleGrid(grid, frame, callback, scalar) {
  const cache = caches.get(grid);
  if (!cache) throw new TypeError('Expected a grid from createOrthographicGrid');
  if (typeof callback !== 'function') throw new TypeError('Expected a synchronous sample callback');
  const [r, u, n] = exteriorBasis(frame);
  const { xs, ys, depth } = cache;
  const { subpixels: k } = grid.key;
  const disc = new Uint8Array(grid.cells);
  const known = new Uint8Array(grid.cells);
  const output = scalar ? new Float64Array(grid.cells) : new Uint8Array(grid.cells);
  const values = scalar ? new Float64Array(grid.samplesPerCell) : null;
  // Callers may overwrite the three entries and must copy them to retain a ray.
  const direction = Object.preventExtensions(new Float64Array(3));

  let position = 0;
  let cell = 0;
  let discSamples = 0;
  let knownSamples = 0;
  let memberSamples = 0;
  for (let j = 0; j < ys.length; j += k) {
    for (let i = 0; i < xs.length; i += k) {
      let inDisc = 0;
      let inData = 0;
      let inRegion = 0;
      let largest = 0;
      for (let q = 0; q < k; q++) {
        for (let p = 0; p < k; p++) {
          const z = depth[position++];
          if (z < 0) continue;
          let x = xs[i + p];
          let y = ys[j + q];
          if (z === 0) {
            const radius = Math.hypot(x, y);
            x /= radius;
            y /= radius;
          }
          direction[0] = x * r[0] + y * u[0] + z * n[0];
          direction[1] = x * r[1] + y * u[1] + z * n[1];
          direction[2] = x * r[2] + y * u[2] + z * n[2];
          const value = callback(direction);
          if (direction.length !== 3) throw new TypeError('Callback detached the direction buffer');
          inDisc++;
          if (value === null) continue;
          if (scalar) {
            if (!Number.isFinite(value)) throw new TypeError(`Invalid scalar value at sample ${position - 1}`);
            values[inData] = value;
            largest = Math.max(largest, Math.abs(value));
          } else {
            if (value !== true && value !== false) {
              throw new TypeError(`Invalid region membership at sample ${position - 1}`);
            }
            if (value) inRegion++;
          }
          inData++;
        }
      }
      disc[cell] = inDisc;
      known[cell] = inData;
      output[cell++] = scalar ? mean(values, inData, largest) : inRegion;
      discSamples += inDisc;
      knownSamples += inData;
      memberSamples += inRegion;
    }
  }

  const diagnostics = {
    samples: grid.samples, discSamples, knownSamples, callbackInvocations: discSamples,
    outputBytes: disc.byteLength + known.byteLength + output.byteLength,
    workingBytes: direction.byteLength + (values?.byteLength ?? 0),
    ...(scalar ? {} : { memberSamples }),
  };
  return {
    columns: grid.key.columns, rows: grid.key.rows, samplesPerCell: grid.samplesPerCell,
    disc, known, ...(scalar ? { mean: output } : { member: output }), diagnostics,
  };
}

export function sampleRegion(grid, frame, predicate) {
  return sampleGrid(grid, frame, predicate, false);
}

export function sampleScalarField(grid, frame, field) {
  return sampleGrid(grid, frame, field, true);
}

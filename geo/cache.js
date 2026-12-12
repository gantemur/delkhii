import { locate, closedStart } from './grid.js';

const MARKED = 255;
const MAX_CELL_PLACEMENTS = 8_000_000;
export const RETAINED_LIMIT = 16 * 1024 * 1024;
export const TEMPORARY_LIMIT = 32 * 1024 * 1024;
export const STEPS = Object.freeze([1, 0.5, 0.25]);

export function checkCacheStep(step) {
  if (step !== null && !STEPS.includes(step)) throw new RangeError('Unsupported geography cache step');
}

export function compileCellCache(edges, step, exact) {
  checkCacheStep(step);
  if (step === null) return null;
  const scale = 1 / step, width = 360 * scale, height = 180 * scale;
  const count = width * height;
  if (count > RETAINED_LIMIT || count * 4 > TEMPORARY_LIMIT) {
    throw new RangeError('geography cache memory budget');
  }
  const labels = new Uint8Array(count);
  const markStart = performance.now();
  let placements = 0, marked = 0;
  for (const edge of edges) {
    const lo = closedStart(edge.west, -180, scale, width);
    const hi = locate(edge.east, -180, scale, width);
    const bottom = closedStart(edge.south, -90, scale, height);
    const top = locate(edge.north, -90, scale, height);
    placements += (hi - lo + 1) * (top - bottom + 1);
    if (placements > MAX_CELL_PLACEMENTS) throw new RangeError('geography cache marking work budget');
    for (let y = bottom; y <= top; y++) {
      for (let id = y * width + lo; id <= y * width + hi; id++) {
        if (labels[id] !== MARKED) marked++;
        labels[id] = MARKED;
      }
    }
  }
  const markedAt = performance.now();
  const queue = new Uint32Array(count);
  const seeds = [];
  let exterior = 0, interior = 0, maxQueue = 0;
  for (let id = 0; id < count; id++) {
    if (labels[id] !== 0) continue;
    const point = Object.freeze([-180 + (id % width + 0.5) * step,
      -90 + (Math.floor(id / width) + 0.5) * step]);
    const result = exact(point);
    if (result !== 'exterior' && result !== 'interior') throw new Error('geography invalid clear-cell seed class');
    const code = result === 'exterior' ? 1 : 2;
    let head = 0, tail = 1;
    queue[0] = id;
    labels[id] = code;
    while (head < tail) {
      const index = queue[head++];
      const x = index % width;
      if (x && labels[index - 1] === 0) {
        labels[index - 1] = code;
        queue[tail++] = index - 1;
      }
      if (x + 1 < width && labels[index + 1] === 0) {
        labels[index + 1] = code;
        queue[tail++] = index + 1;
      }
      if (index >= width && labels[index - width] === 0) {
        labels[index - width] = code;
        queue[tail++] = index - width;
      }
      if (index + width < count && labels[index + width] === 0) {
        labels[index + width] = code;
        queue[tail++] = index + width;
      }
    }
    if (code === 1) exterior += tail;
    else interior += tail;
    maxQueue = Math.max(maxQueue, tail);
    seeds.push(Object.freeze({ point, result, cells: tail }));
  }
  if (marked + interior + exterior !== count) throw new Error('geography incomplete cell partition');

  function cellAt(x, y) {
    return locate(y, -90, scale, height) * width + locate(x, -180, scale, width);
  }
  return {
    codeAt(x, y) {
      const code = labels[cellAt(x, y)];
      return code === MARKED ? 0 : code;
    },
    atCell(xIndex, yIndex) {
      if (!Number.isInteger(xIndex) || !Number.isInteger(yIndex) ||
          xIndex < 0 || xIndex >= width || yIndex < 0 || yIndex >= height) {
        throw new RangeError('geography cell index outside chart');
      }
      return labels[yIndex * width + xIndex] === MARKED ? 0 : labels[yIndex * width + xIndex];
    },
    cellAt,
    summary: Object.freeze({ step, width, height, count, marked, interior, exterior,
      placements, maxQueue, components: seeds.length, retainedBytes: labels.byteLength,
      temporaryPeakBytes: queue.byteLength, markMs: markedAt - markStart,
      labelMs: performance.now() - markedAt, seeds: Object.freeze(seeds) }),
  };
}

import { elevationPixels } from './elevation.js';
import { createOrthographicGrid, sampleRegion, sampleScalarField } from '../vendor/bumbug/index.js';
import { directionToChart } from '../geo/direction.js';
import { classifier } from '../geo/earth.js';
import { portFor } from './geometry.js';
import { syntheticLayers } from './layers.js';

export const colors = [
  [34, 120, 156],
  [35, 47, 56],
  [224, 153, 86],
];
export const water = [29, 78, 107],
  land = [116, 191, 160],
  unknown = [197, 193, 204];
const budgets = {
  maxCells: 4000000,
  maxSamples: 16000000,
  maxCacheBytes: 128 * 1024 ** 2,
  maxEvaluationBytes: 128 * 1024 ** 2,
};

export function membership(classify) {
  return (ray) => {
    let chart;
    try {
      chart = directionToChart(ray);
    } catch (error) {
      if (
        error instanceof RangeError &&
        error.message === 'Direction cannot be resolved from the chart edge at Number precision'
      )
        return null;
      throw error;
    }
    switch (classify(chart)) {
      case 'interior':
      case 'boundary':
        return true;
      case 'exterior':
        return false;
      default:
        throw new Error('Unexpected membership result');
    }
  };
}

// Crop to the visible disc box. Preserve CSS scale and sample centres,
// including half-cell offsets for odd rasters.
export function layout({ width, height, radius, frame, mode, k }, preview) {
  const w = Math.min(width, 2 * radius),
    h = Math.min(height, 2 * radius);
  const target =
    mode === 'exact' ? 16 : mode === 'indexed' || radius > Math.min(width, height) * 4 ? 64 : 160;
  // Pad by less than one cell per axis. Binary-exact spacing prevents
  // asymmetric rounding on opposite sides of a fractional CSS viewport.
  const step = preview ? Math.max(1, Math.ceil((256 * Math.max(w, h)) / target) / 256) : 1;
  const columns = Math.ceil(w / step),
    rows = Math.ceil(h / step);
  return { port: portFor(frame, columns * step, rows * step, radius), columns, rows, k: preview ? 1 : k };
}

// One union coverage, one output alpha. Field means are per known cell.
// In combined mode tint the field at land coverage, keeping unknown neutral.
export function compose(region, field, showLand) {
  const { disc, known, member, samplesPerCell } = region;
  const pixels = new Uint8ClampedArray(disc.length * 4);
  for (let i = 0; i < disc.length; i++) {
    const count = disc[i];
    if (!count) continue;
    const valid = Math.min(known[i], field ? field.known[i] : count);
    const value = field && field.known[i] ? field.mean[i] : 0;
    const end = colors[value < 0 ? 0 : 2];
    const coverage = showLand ? (member[i] / (known[i] || 1)) * (field ? 0.35 : 1) : 0;
    for (let c = 0; c < 3; c++) {
      const base = field
        ? colors[1][c] + Math.abs(value) * (end[c] - colors[1][c])
        : showLand
          ? water[c]
          : colors[1][c];
      const color = base + coverage * (land[c] - base);
      pixels[4 * i + c] = (color * valid + unknown[c] * (count - valid)) / count;
    }
    pixels[4 * i + 3] = (255 * count) / samplesPerCell;
  }
  return pixels;
}

// One logical grid, partitioned into integer-height strips for cooperative
// cancellation. Integer CSS spacing makes each subpixel site identical to
// the unsplit settled grid. Preview always has a single strip.
export function gridCache() {
  let key,
    grids = [];
  return (spec, height) => {
    const { port, columns, rows, k } = spec;
    const next = [port.width, port.height, port.cx, port.cy, port.scale, columns, rows, k, height];
    if (!key || key.some((v, i) => v !== next[i])) {
      key = next;
      grids = [];
    }
    return (y, h) => {
      const reused = !!grids[y];
      if (!reused) {
        const tile =
          rows === h ? port : portFor(port.frame, port.width, h, port.scale, [port.cx, port.cy - y]);
        grids[y] = createOrthographicGrid(tile, columns, h, k, budgets);
      }
      return { grid: grids[y], reused };
    };
  };
}

export function* sample(view, preview, bundle, cache, observe, relief) {
  const spec = layout(view, preview);
  const { columns, rows, port, k } = spec;
  const cells = columns * rows;
  const key = {
    width: port.width,
    height: port.height,
    cx: port.cx,
    cy: port.cy,
    scale: port.scale,
    columns,
    rows,
    subpixels: k,
  };
  const info = {
    key,
    gridBytes: 0,
    reused: true,
    rgbaBytes: 0,
    unknown: 0,
    gridMs: 0,
    regionMs: 0,
    fieldMs: 0,
    composeMs: 0,
    strips: 0,
    maxStripMs: 0,
    outlinePending: preview && view.enabled.outline,
  };
  const elevation = view.enabled.elevation;
  if (elevation && (!relief || view.enabled.land || view.enabled.field))
    throw Error('Invalid elevation layer');
  if (!elevation && !view.enabled.land && !view.enabled.field) return { pixels: null, info };
  const limit = view.mode === 'exact' ? 2048 : 32768;
  const height = preview ? rows : Math.min(rows, Math.max(1, Math.floor(limit / (columns * k * k))));
  const strips = Math.ceil(rows / height);
  const storage = 8 * (cells * k * k + k * (strips * columns + rows));
  if (
    cells > budgets.maxCells ||
    cells * k * k > budgets.maxSamples ||
    storage > budgets.maxCacheBytes ||
    strips > 4096
  )
    throw new RangeError('View exceeds grid limits');
  const get = cache(spec, height);
  const predicate = view.enabled.land ? membership(classifier(bundle, view.mode)) : null;
  const pixels = new Uint8ClampedArray(cells * 4);
  info.rgbaBytes = pixels.byteLength;
  for (let y = 0; y < rows; y += height) {
    const start = performance.now();
    const { grid, reused } = get(y, Math.min(rows - y, height));
    info.gridBytes += grid.cacheBytes;
    info.reused &&= reused;
    const ready = performance.now();
    const region = predicate && sampleRegion(grid, view.frame, predicate);

    const filled = performance.now();
    const field =
      (elevation || view.enabled.field) &&
      sampleScalarField(grid, view.frame, elevation ? relief.sample : syntheticLayers.field.sample);
    observe?.(y, region, field);
    const sampled = performance.now();
    pixels.set(
      elevation ? elevationPixels(field, unknown) : compose(region || field, field, view.enabled.land),
      4 * y * columns,
    );
    const end = performance.now();
    info.gridMs += ready - start;
    info.regionMs += filled - ready;
    info.fieldMs += sampled - filled;
    info.composeMs += end - sampled;
    info.maxStripMs = Math.max(info.maxStripMs, end - start);
    info.strips++;
    for (const [name, result] of [
      ['region', region],
      ['field', field],
    ]) {
      if (!result) continue;
      const totals = (info[name] ??= {});
      for (const [key, value] of Object.entries(result.diagnostics)) {
        totals[key] = key === 'workingBytes' ? Math.max(totals[key] || 0, value) : (totals[key] || 0) + value;
      }
    }
    if (y + height < rows) yield;
  }
  const counts = info.region || info.field;
  info.unknown = counts.discSamples - counts.knownSamples;
  info.evaluationMs = info.gridMs + info.regionMs + info.fieldMs + info.composeMs;
  return { pixels, info };
}

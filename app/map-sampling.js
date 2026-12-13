import { createMapGrid, mapViewport, sampleMapRegion, sampleMapScalarField } from '../vendor/bumbug-0.3.1/index.js';
import { classifier } from '../geo/earth.js';
import { compose, membership, unknown } from './sampling.js';
import { elevationPixels } from './elevation.js';
import { syntheticLayers } from './layers.js';
import { portForMap } from './map-view.js';

export function mapCache() {
  let key, tiles;
  return (view, port, columns, rows, step, strip) => {
    const next = JSON.stringify([view.projection, port.frame, port.centre,
      port.scale, port.width, port.height, view.dpr, columns, rows, step, strip, view.enabled, view.mode]);
    if (key !== next) {
      key = next;
      tiles = [];
    }
    return (y, height) => {
      const reused = Boolean(tiles[y]);
      if (!reused) {
        // The top edge of this strip is the exact top edge of row y
        // of the padded full raster. Both dimensions use the same CSS step.
        const centre = [port.centre[0], port.centre[1] + (port.height / 2 - (y + height / 2) * step) / port.scale];
        const tile = mapViewport(port.projection, port.frame, port.width, height * step, port.scale, centre);
        tiles[y] = createMapGrid(tile, columns, height);
      }
      return { grid: tiles[y], reused };
    };
  };
}

export function* sampleMap(view, preview, bundle, cache, relief, observe) {
  const step = preview ? Math.max(1, Math.ceil(Math.max(view.width, view.height) * 256 / 180) / 256) : 1;
  const columns = Math.ceil(view.width / step), rows = Math.ceil(view.height / step);
  const cells = columns * rows;
  if (cells > 4_000_000 || columns > 8192 || rows > 8192) throw RangeError('Map raster budget');
  const port = portForMap({ ...view, width: columns * step, height: rows * step });
  const key = { width: port.width, height: port.height, columns, rows, subpixels: 1, scale: port.scale };
  const info = { key, gridMs: 0, regionMs: 0, fieldMs: 0, composeMs: 0, gridBytes: 0, rgbaBytes: cells * 4,
    reused: true, strips: 0, maxStripMs: 0, unknown: 0, outlinePending: preview && (view.enabled.outline || view.enabled.grid),
    counts: { samples: 0, valid: 0, unresolved: 0, outside: 0, known: 0, member: 0, missing: 0, reasons: {} } };
  const { land, elevation } = view.enabled;
  if (elevation && !relief) throw Error('Missing elevation reader');
  const predicate = land && membership(classifier(bundle, view.mode));
  const field = land ? null : elevation ? relief.sample : syntheticLayers.field.sample;
  const strip = preview ? rows : Math.max(1, Math.floor(16384 / columns));
  const get = cache(view, port, columns, rows, step, strip);
  const pixels = new Uint8ClampedArray(cells * 4);
  for (let y = 0; y < rows; y += strip) {
    const start = performance.now();
    const { grid, reused } = get(y, Math.min(rows - y, strip));
    const ready = performance.now();
    const layer = predicate ? sampleMapRegion(grid, predicate) : sampleMapScalarField(grid, field);
    const evaluated = performance.now();
    const { valid, unresolved, diagnostics: d } = layer;
    const disc = valid.map((count, i) => count + unresolved[i]);
    observe?.(y, layer, grid);
    const covered = { ...layer, disc };
    pixels.set(elevation ? elevationPixels(covered, unknown) : compose(covered, land ? null : layer, land),
      y * columns * 4);
    const end = performance.now();
    info.gridMs += ready - start;
    info[land ? 'regionMs' : 'fieldMs'] += evaluated - ready;
    info.composeMs += end - evaluated;
    info.gridBytes += grid.cacheBytes;
    info.reused &&= reused;
    info.strips++;
    info.maxStripMs = Math.max(info.maxStripMs, end - start);
    const c = info.counts;
    c.samples += d.samples;
    c.valid += d.validSamples;
    c.unresolved += d.unresolvedSamples;
    c.outside += d.outsideSamples;
    c.known += d.knownSamples;
    c.member += d.memberSamples ?? 0;
    c.missing += d.validSamples - d.knownSamples;
    for (const [reason, n] of Object.entries(d.reasons)) c.reasons[reason] = (c.reasons[reason] ?? 0) + n;
    if (y + strip < rows) yield;
  }
  const { counts } = info;
  if (counts.member > counts.known || counts.known > counts.valid ||
      counts.valid + counts.unresolved + counts.outside !== counts.samples) throw Error('Invalid map sample accounting');
  info.unknown = counts.unresolved + counts.missing;
  info.evaluationMs = info.gridMs + info.regionMs + info.fieldMs + info.composeMs;
  return { pixels, info };
}

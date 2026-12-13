import { chartEdge, traceMapChartEdge } from '../vendor/bumbug-0.3.1/index.js';
import { DEG } from './geometry.js';
import { syntheticLayers } from './layers.js';
import { geographicFrame, portForMap } from './map-view.js';

export const traceOptions = Object.freeze({
  chordTolerance: 0.25, endpointTolerance: 0.25, maxDepth: 40, maxEvaluations: 4096,
});

const rad = (x, y) => [x * DEG, y * DEG];

function requireEdge(a, b) {
  const edge = chartEdge(a, b);
  if (!edge) throw Error('Invalid source chart edge');
  return edge;
}

export function geographicGraticule() {
  const lines = [];
  for (let y = -60; y <= 60; y += 30) for (let x = -180; x < 180; x += 30) {
    lines.push({ edge: requireEdge(rad(x, y), rad(x + 30, y)), style: y === 0 ? 2 : 1 });
  }
  for (let x = -180; x < 180; x += 30) for (let y = -90; y < 90; y += 30) {
    lines.push({ edge: requireEdge(rad(x, y), rad(x, y + 30)), style: x === 0 ? 2 : 1 });
  }
  return lines;
}

function examples() {
  return syntheticLayers.exampleCurves.flatMap(({ c, a, b }, curve) => {
    // The synthetic examples are explicit one-degree source-chart polylines.
    // Their analytic first-circle cut is at t = pi. Physical shores and the
    // geographic graticule do not pass through this approximation.
    function chart(i, end) {
      if (!curve && i === 180) return [end ? Math.PI : -Math.PI, 0];
      const t = i === 360 ? 0 : i * DEG;
      const [x, y, z] = c.map((u, j) => u + a[j] * Math.cos(t) + b[j] * Math.sin(t));
      return [Math.atan2(y, x), Math.atan2(z, Math.hypot(x, y))];
    }
    return Array.from({ length: 360 }, (_, i) => ({ edge: requireEdge(chart(i, false), chart(i + 1, true)), style: 3 }));
  });
}

export function prepareMapEdges(edges) {
  return {
    shore: edges.map(({ startRadians, endRadians }) => ({ edge: requireEdge(startRadians, endRadians), style: 0 })),
    grid: geographicGraticule(),
    curves: examples(),
  };
}

export function* traceMap(view, prepared, observe) {
  const port = portForMap(view);
  const summary = { edges: 0, fragments: 0, vertices: 0, gaps: 0, extent: 0,
    maxExtent: 0, maxBound: 0, evaluations: 0, solves: 0, commandBytes: 0, traceMs: 0,
    packMs: 0, maxSliceMs: 0, reasons: {}, layers: {} };
  const paths = [];
  let start = performance.now();
  for (const [name, enabled] of [['shore', view.enabled.outline], ['grid', view.enabled.grid], ['curves', view.enabled.curves]]) {
    if (!enabled) continue;
    const layer = { edges: 0, fragments: 0, gaps: 0, extent: 0, evaluations: 0 };
    summary.layers[name] = layer;
    for (const [i, { edge, style }] of prepared[name].entries()) {
      const trace = traceMapChartEdge(edge, port, geographicFrame, traceOptions);
      if (!trace) throw Error('Invalid map trace');
      observe?.(name, i, edge, trace, port);
      summary.edges++;
      layer.edges++;
      summary.evaluations += trace.evaluations;
      layer.evaluations += trace.evaluations;
      summary.solves += trace.diagnostics.mollweideSolves;
      summary.gaps += trace.unresolved.length;
      layer.gaps += trace.unresolved.length;
      summary.extent += trace.unresolvedExtent;
      layer.extent += trace.unresolvedExtent;
      for (const gap of trace.unresolved) {
        summary.maxExtent = Math.max(summary.maxExtent, gap.extent);
        for (const reason of gap.reasons) summary.reasons[reason] = (summary.reasons[reason] ?? 0) + 1;
      }
      for (const { vertices, start, end, chordErrorBound } of trace.fragments) {
        summary.maxBound = Math.max(summary.maxBound, chordErrorBound + Math.max(start.extent, end.extent));
        summary.fragments++;
        layer.fragments++;
        summary.vertices += vertices.length;
        if (summary.vertices > 500000) throw RangeError('Map trace vertex budget');
        paths.push({ style, vertices });
      }
      const elapsed = performance.now() - start;
      if (i % 32 === 31 || elapsed >= 12) {
        summary.traceMs += elapsed;
        summary.maxSliceMs = Math.max(summary.maxSliceMs, elapsed);
        yield;
        start = performance.now();
      }
    }
  }
  summary.traceMs += performance.now() - start;
  const packed = performance.now();
  const commands = new Float64Array(summary.vertices * 2 + paths.length * 2);
  let offset = 0;
  for (const { style, vertices } of paths) {
    commands[offset++] = style;
    commands[offset++] = vertices.length;
    for (const { point } of vertices) {
      commands[offset++] = point[0];
      commands[offset++] = point[1];
    }
  }
  summary.commandBytes = commands.byteLength;
  summary.packMs = performance.now() - packed;
  return { commands, summary };
}

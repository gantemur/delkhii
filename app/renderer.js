import {
  chartEdge,
  traceChartEdge,
  circle,
  traceCurve,
  pixelOf,
} from '../vendor/bumbug/index.js';
import { portFor } from './geometry.js';
import { syntheticLayers as layers } from './layers.js';

export const limits = Object.freeze({
  chordTolerance: 0.25,
  endpointTolerance: 0.005,
  maxDepth: 48,
  maxEvaluations: 8192,
});

export function prepareEdges(edges) {
  return Object.freeze(
    edges.map(({ startRadians, endRadians }) => {
      const edge = chartEdge(startRadians, endRadians);
      if (!edge) throw new Error('Invalid directed shore');
      return edge;
    }),
  );
}

// Preserve a separate subpath for every retained interval. Each is
// encoded as a vertex count followed by ordered x,y pairs.
export function traceShores(edges, port, options = limits, observe) {
  const start = performance.now();
  const summary = {
    edges: edges.length,
    visible: 0,
    hidden: 0,
    tangent: 0,
    degenerate: 0,
    fragments: 0,
    vertices: 0,
    contacts: 0,
    incomplete: 0,
    gaps: 0,
    extent: 0,
    maxBound: 0,
    evaluations: 0,
  };
  const paths = [];
  for (let i = 0; i < edges.length; i++) {
    const trace = traceChartEdge(edges[i], port, options);
    if (!trace) throw Error('Invalid shore trace');
    observe?.(i, trace);
    summary[trace.status]++;
    summary.contacts += trace.contacts.length;
    summary.evaluations += trace.evaluations;
    summary.gaps += trace.unresolved.length;
    summary.extent += trace.unresolvedExtent;
    for (const { vertices, start, end, chordErrorBound } of trace.fragments) {
      summary.maxBound = Math.max(summary.maxBound, chordErrorBound + Math.max(start.extent, end.extent));
      summary.fragments++;
      summary.vertices += vertices.length;
      if (summary.vertices > 500000) throw RangeError('Shore path budget exceeded');
      paths.push(vertices);
    }
  }
  const packed = performance.now();
  const commands = new Float64Array(summary.vertices * 2 + paths.length);
  let offset = 0;
  for (const path of paths) {
    commands[offset++] = path.length;
    for (const { point } of path) {
      commands[offset++] = point[0];
      commands[offset++] = point[1];
    }
  }
  summary.traceMs = packed - start;
  summary.packMs = performance.now() - packed;
  summary.commandBytes = commands.byteLength;
  return { commands, summary };
}

export function strokeShores(context, commands) {
  context.beginPath();
  let i = 0;
  while (i < commands.length) {
    const n = commands[i++];
    context.moveTo(commands[i++], commands[i++]);
    for (let j = 1; j < n; j++) context.lineTo(commands[i++], commands[i++]);
  }
  context.strokeStyle = '#c4f0d8';
  context.lineWidth = 1.05;
  context.lineJoin = 'round';
  context.stroke();
}

function curves(ctx, lines, port) {
  for (const { c, a, b, start, end, kind } of lines) {
    ctx.beginPath();
    let last;
    for (const [from, to] of traceCurve(circle(c, a, b, start, end), port)) {
      if (!last || last[0] !== from[0] || last[1] !== from[1]) ctx.moveTo(...from);
      ctx.lineTo(...to);
      last = to;
    }
    ctx.strokeStyle = { grid: '#deedf454', axis: '#e1edf3ac', example: '#ffda90' }[kind];
    ctx.lineWidth = kind === 'grid' ? 0.8 : 1.3;
    ctx.setLineDash(kind === 'example' ? [4, 5] : []);
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

function mark(ctx, port, ray, label) {
  const point = pixelOf(port, ray);
  if (!point) return;
  const [x, y] = point;
  ctx.beginPath();
  ctx.arc(x, y, label ? 3.5 : 6, 0, 2 * Math.PI);
  ctx.fillStyle = '#101820';
  ctx.fill();
  ctx.lineWidth = 1.7;
  ctx.strokeStyle = label ? '#ecf0f2' : '#ffdd95';
  ctx.stroke();
  if (label) {
    ctx.font = '600 11px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    ctx.fillText(label, x, y + (y < port.cy ? 16 : -16));
  }
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const raster = document.createElement('canvas');
  const buffer = raster.getContext('2d');
  return function draw(view, { pixels, info, commands }) {
    const { width, height, radius, dpr, frame, enabled, selection, labels } = view;
    const port = portFor(frame, width, height, radius);
    const bw = Math.max(1, Math.round(width * dpr)),
      bh = Math.max(1, Math.round(height * dpr));
    if (bw * bh > 16000000 || Math.max(bw, bh) > 8192) throw RangeError('Canvas backing limit');
    if (bw !== canvas.width || bh !== canvas.height) {
      canvas.width = bw;
      canvas.height = bh;
    }
    ctx.setTransform(bw / width, 0, 0, bh / height, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const key = info.key;
    if (pixels) {
      if (raster.width !== key.columns || raster.height !== key.rows) {
        raster.width = key.columns;
        raster.height = key.rows;
      }
      buffer.putImageData(new ImageData(pixels, key.columns, key.rows), 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(raster, port.cx - key.cx, port.cy - key.cy, key.width, key.height);
    } else {
      ctx.beginPath();
      ctx.arc(port.cx, port.cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = '#232f38';
      ctx.fill();
    }
    const start = performance.now();
    if (commands && enabled.outline) strokeShores(ctx, commands);
    info.strokeMs = performance.now() - start;
    if (enabled.grid) curves(ctx, layers.grid, port);
    if (enabled.curves) curves(ctx, layers.exampleCurves, port);
    if (enabled.grid) for (const pole of layers.poles) mark(ctx, port, pole.direction, labels[pole.key]);
    mark(ctx, port, selection);
    info.backing = [bw, bh];
    info.ratios = [bw / width, bh / height];
  };
}

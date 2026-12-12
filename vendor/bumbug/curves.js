import { add, cross, DEG, directionCross, dot, finiteTuple, scale, TAU, unit } from './vec3.js';
import { frameAxis } from './frame.js';
import { angleAt } from './projection.js';
import { pixelOf } from './view.js';

export function circle(center, a, b, start = 0, end = TAU) {
  if (![center, a, b].every(v => finiteTuple(v, 3)) ||
      ![start, end].every(t => Number.isFinite(t) && Math.abs(t) <= 2 ** 20) ||
      end < start || end - start > 1024 * TAU) return null;
  return { center, a, b, start, end };
}

export function pointOn(curve, t) {
  return add(curve.center, add(scale(curve.a, Math.cos(t)), scale(curve.b, Math.sin(t))));
}

export function greatArc(start, end) {
  const a = unit(start);
  const last = unit(end);
  if (!a || !last) return null;
  const cosine = dot(a, last);
  const normal = directionCross(a, last, cosine);
  const sine = Math.hypot(...normal);
  if (sine <= 8 * Number.EPSILON) return null;
  const b = cross(scale(normal, 1 / sine), a);
  return circle([0, 0, 0], a, b, 0, Math.atan2(sine, cosine));
}

// The visible parts of a circular arc satisfy one linear inequality on the sphere.
function planeIntervals(curve, intervals, normal, threshold) {
  const a = dot(curve.a, normal);
  const b = dot(curve.b, normal);
  const c = threshold - dot(curve.center, normal);
  const amplitude = Math.hypot(a, b);
  const epsilon = 8 * Number.EPSILON;
  if (amplitude <= epsilon) return c <= epsilon ? intervals : [];
  if (c <= -amplitude) return intervals;
  if (c >= amplitude) return [];
  const angle = Math.atan2(b, a);
  const halfSpan = Math.acos(c / amplitude);
  const parts = [];
  for (const [start, end] of intervals) {
    const first = Math.ceil((start - angle - halfSpan) / TAU);
    const last = Math.floor((end - angle + halfSpan) / TAU);
    for (let i = first; i <= last; i++) {
      const mid = angle + i * TAU;
      const lo = Math.max(start, mid - halfSpan);
      const hi = Math.min(end, mid + halfSpan);
      if (hi > lo) parts.push([lo, hi]);
    }
  }
  return parts;
}

export function clipLine(a, b, width, height) {
  if (!finiteTuple(a, 2) || !finiteTuple(b, 2) ||
      ![width, height].every(value => Number.isFinite(value) && value >= 0)) return null;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  let start = 0;
  let end = 1;
  for (const [p, q] of [[-dx, a[0]], [dx, width - a[0]], [-dy, a[1]], [dy, height - a[1]]]) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const t = q / p;
    if (p < 0) start = Math.max(start, t);
    else end = Math.min(end, t);
    if (start > end) return null;
  }
  return [[a[0] + start * dx, a[1] + start * dy], [a[0] + end * dx, a[1] + end * dy]];
}

// Each pair of endpoints is a closed interval of positive parameter length.
export function clipIntervals(curve, constraints = []) {
  if (!curve || !Array.isArray(constraints)) return null;
  let intervals = curve.start < curve.end ? [[curve.start, curve.end]] : [];
  for (const constraint of constraints) {
    const { normal, threshold } = constraint ?? {};
    if (!finiteTuple(normal, 3) || !Number.isFinite(threshold)) return null;
    const largest = Math.max(...Array.from(normal, Math.abs));
    if (largest === 0) return null;
    const scaled = Array.from(normal, x => x / largest);
    const length = Math.hypot(...scaled);
    intervals = planeIntervals(curve, intervals, scale(scaled, 1 / length), (threshold / largest) / length);
  }
  return intervals;
}

export const TRACE_DEFAULTS = Object.freeze({
  maxStep: 4 * DEG,
  maxError: 0.25,
  maxDepth: 20,
});

export function traceCurve(curve, port, constraints = [], options = TRACE_DEFAULTS) {
  if (!options || typeof options !== 'object' || !Array.isArray(constraints)) return null;
  const { maxStep = TRACE_DEFAULTS.maxStep, maxError = TRACE_DEFAULTS.maxError,
    maxDepth = TRACE_DEFAULTS.maxDepth } = options;
  if (!Number.isFinite(maxStep) || maxStep <= 0 || !Number.isFinite(maxError) || maxError < 0 ||
      !Number.isInteger(maxDepth) || maxDepth < 0 || maxDepth > TRACE_DEFAULTS.maxDepth) return null;

  const cornerRadius = Math.hypot(
    Math.max(Math.abs(port.cx), Math.abs(port.width - port.cx)),
    Math.max(Math.abs(port.cy), Math.abs(port.height - port.cy)),
  ) / port.scale;
  const cornerAngle = angleAt(port.projection, cornerRadius);
  const edge = port.projection.limit - (port.projection.inclusive ? 0 : 1e-7);
  const cap = Math.min(edge, cornerAngle === null ? edge : cornerAngle + 1e-9);
  const intervals = clipIntervals(curve, [
    { normal: frameAxis(port.frame), threshold: Math.cos(cap) },
    ...constraints,
  ]);
  if (!intervals) return null;

  const segments = [];
  const sample = t => pixelOf(port, pointOn(curve, t));
  function subdivide(lo, a, hi, b, depth) {
    const mid = (lo + hi) / 2;
    const m = sample(mid);
    if (a && b && m) {
      const error = Math.hypot(m[0] - (a[0] + b[0]) / 2, m[1] - (a[1] + b[1]) / 2);
      if (hi - lo <= maxStep && error <= maxError) {
        const clipped = clipLine(a, b, port.width, port.height);
        if (clipped) segments.push(clipped);
        return;
      }
    }
    if (depth >= maxDepth || hi - lo < 1e-12 || mid === lo || mid === hi) return;
    if (!a && !m && !b) return;
    subdivide(lo, a, mid, m, depth + 1);
    subdivide(mid, m, hi, b, depth + 1);
  }

  for (const [start, end] of intervals) {
    subdivide(start, sample(start), end, sample(end), 0);
  }
  return segments;
}

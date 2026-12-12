import { circle, clipIntervals } from './curves.js';
import { LIMB_TOLERANCE, projections } from './projection.js';
import { clamp, cross, dot, finiteTuple, scale, TAU } from './vec3.js';

const HALF_PI = Math.PI / 2;
const GUARD = 64 * Number.EPSILON;
const PORT_LIMIT = 1e8;
export const CHART_TRACE_DEFAULTS = Object.freeze({
  chordTolerance: 0.25, endpointTolerance: 0.25, maxDepth: 40, maxEvaluations: 4096,
});

function validEndpoints(start, end) {
  return [start, end].every(pair => finiteTuple(pair, 2) &&
    Math.abs(pair[0]) <= Math.PI && Math.abs(pair[1]) <= HALF_PI) &&
    Math.abs(end[0] - start[0]) <= Math.PI;
}

export function chartEdge(start, end) {
  if (!validEndpoints(start, end)) return null;
  return Object.freeze({ start: Object.freeze([...start]), end: Object.freeze([...end]) });
}

function sinCos(angle) {
  if (angle === 0) return [0, 1];
  if (Math.abs(angle) === HALF_PI) return [Math.sign(angle), 0];
  if (Math.abs(angle) === Math.PI) return [0, -1];
  return [Math.sin(angle), Math.cos(angle)];
}

function evaluate(start, end, a, b, t) {
  const longitude = t === 1 ? end[0] : start[0] + a * t;
  const latitude = t === 1 ? end[1] : start[1] + b * t;
  const [sl, cl] = sinCos(longitude);
  const [sp, cp] = sinCos(latitude);
  const q = cp === 0 ? [0, 0, sp] : [cp * cl, cp * sl, sp];
  const dq = [-a * cp * sl - b * sp * cl, a * cp * cl - b * sp * sl, b * cp];
  return { q, dq };
}

export function pointOnChartEdge(edge, t) {
  if (!validEndpoints(edge?.start, edge?.end) || !Number.isFinite(t) || t < 0 || t > 1) return null;
  const { start, end } = edge;
  return evaluate(start, end, end[0] - start[0], end[1] - start[1], t).q;
}

function validPort(port) {
  if (port?.projection !== projections.orthographic ||
      ![port.width, port.height, port.scale].every(v => Number.isFinite(v) && v > 0 && v <= PORT_LIMIT) ||
      port.scale < 1e-6 ||
      ![port.cx, port.cy].every(v => Number.isFinite(v) && Math.abs(v) <= PORT_LIMIT)) return false;
  const { r, u, n, f } = port.frame ?? {};
  if (f !== undefined || ![r, u, n].every(v => finiteTuple(v, 3) &&
      Math.abs(Math.hypot(...v) - 1) <= GUARD)) return false;
  const perpendicular = cross(r, u);
  return Math.abs(dot(r, u)) <= GUARD &&
    Math.hypot(...perpendicular.map((value, i) => value - n[i])) <= GUARD;
}

function append(list, start, end) {
  if (end <= start) return;
  const last = list.at(-1);
  if (last && start <= last[1]) last[1] = Math.max(last[1], end);
  else list.push([start, end]);
}

function intersect(a, b) {
  const result = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    append(result, Math.max(a[i][0], b[j][0]), Math.min(a[i][1], b[j][1]));
    if (a[i][1] < b[j][1]) i++;
    else j++;
  }
  return result;
}

// Both arguments are ordered and disjoint; inner is a subset of outer.
function difference(outer, inner) {
  const result = [];
  let i = 0;
  for (const [start, end] of outer) {
    let position = start;
    while (i < inner.length && inner[i][0] < end) {
      append(result, position, inner[i][0]);
      position = inner[i++][1];
    }
    append(result, position, end);
  }
  return result;
}

const full = () => ({ inner: [[0, 1]], outer: [[0, 1]], issues: [], touches: [] });
const empty = () => ({ inner: [], outer: [], issues: [], touches: [] });

function circularEdge(start, end, a, b) {
  if (a !== 0 && b !== 0) return null;
  const alongLongitude = b === 0;
  const [sine, cosine] = sinCos(start[alongLongitude ? 1 : 0]);
  const dimension = alongLongitude ? 0 : 1;
  const from = start[dimension];
  const to = end[dimension];
  const curve = alongLongitude
    ? circle([0, 0, sine], [cosine, 0, 0], [0, cosine, 0], Math.min(from, to), Math.max(from, to))
    : circle([0, 0, 0], [cosine, sine, 0], [0, 0, 1], Math.min(from, to), Math.max(from, to));
  return { curve, from, to };
}

function circularPlane(chart, normal, threshold, state, isLimb) {
  const { curve, from, to } = chart;
  const x = dot(curve.a, normal);
  const y = dot(curve.b, normal);
  const amplitude = Math.hypot(x, y);
  const offset = threshold - dot(curve.center, normal);
  if (offset < -amplitude - GUARD || (amplitude === 0 && offset === 0) ||
      (isLimb && Math.abs(offset) + amplitude <= LIMB_TOLERANCE)) return full();
  if (offset > amplitude + GUARD) return empty();
  if (amplitude <= GUARD) {
    return { ...empty(), outer: [[0, 1]], issues: [[0, 1, 'roundoff']] };
  }

  const parameter = angle => clamp((angle - from) / (to - from), 0, 1);
  const phase = Math.atan2(y, x);
  // Recognize exact support identities. Rounded extrema without either
  // identity use the two guarded clips, which may report uncertainty.
  const cardinalViewportTouch = threshold === 1 && amplitude === 1 &&
    normal.filter(value => value !== 0).length === 1;
  const polarComponent = curve.center[2];
  const cardinalLimbTouch = isLimb && polarComponent !== 0 &&
    (normal[0] === 0 || normal[1] === 0) &&
    Math.hypot(normal[0], normal[1]) === Math.abs(polarComponent) &&
    normal[2] === -Math.sign(polarComponent) * curve.a[0];
  if (offset === amplitude && (cardinalViewportTouch || cardinalLimbTouch)) {
    const maximum = phase + TAU * Math.ceil((curve.start - phase) / TAU);
    const touches = maximum <= curve.end ? [parameter(maximum)] : [];
    return { ...empty(), touches };
  }

  function clipped(limit) {
    const spans = clipIntervals(curve, [{ normal, threshold: limit }]);
    if (from < to) return spans.map(([lo, hi]) => [parameter(lo), parameter(hi)]);
    return spans.reverse().map(([lo, hi]) => [parameter(hi), parameter(lo)]);
  }

  const inner = clipped(threshold + GUARD);
  const outer = clipped(threshold - GUARD);
  const issues = [];
  for (const [lo, hi] of difference(outer, inner)) {
    const angle = from + (to - from) * ((lo + hi) / 2);
    const derivative = (to - from) * (-x * Math.sin(angle) + y * Math.cos(angle));
    const monotone = Math.abs(derivative) > amplitude * (to - from) ** 2 * (hi - lo) / 2 + GUARD;
    if (!monotone || state.extent(hi - lo) > state.endpointTolerance) {
      issues.push([lo, hi, 'roundoff']);
    }
  }
  return { inner, outer, issues, touches: [] };
}

function obliquePlane(normal, threshold, state) {
  const { sample, curvature, maxDepth, endpointTolerance, extent } = state;
  const inner = [];
  const outer = [];
  const issues = [];
  const value = point => dot(point.q, normal) - threshold;

  function unknown(lo, hi, reason) {
    append(outer, lo, hi);
    issues.push([lo, hi, reason]);
  }

  function visible(lo, hi) {
    append(inner, lo, hi);
    append(outer, lo, hi);
  }

  function monotone(lo, hi, left, right, slope, increasing, depth) {
    if (Math.min(left, right) > GUARD) return visible(lo, hi);
    if (Math.max(left, right) < -GUARD) return;
    let outside = increasing ? lo : hi;
    let inside = increasing ? hi : lo;
    const initialInside = inside;
    const hasVisibleEndpoint = (increasing ? right : left) > GUARD;
    let reason;
    // A narrow visible tail still needs a positive-length retained interval.
    while (extent(Math.abs(inside - outside)) > endpointTolerance ||
        (hasVisibleEndpoint && inside === initialInside)) {
      const mid = (inside + outside) / 2;
      if (depth++ >= maxDepth || mid === inside || mid === outside) {
        reason = 'subdivision-limit';
        break;
      }
      const point = sample(mid);
      if (!point) {
        reason = 'evaluation-limit';
        break;
      }
      const height = value(point);
      if (height > GUARD) inside = mid;
      else if (height < -GUARD) outside = mid;
      else {
        // Account for evaluation error and retain a strictly classified side
        // when the derivative bound puts that side inside the current bracket.
        const radius = (Math.abs(height) + 3 * GUARD) / slope;
        if (increasing) {
          inside = Math.min(inside, mid + radius);
          outside = Math.max(outside, mid - radius);
        } else {
          inside = Math.max(inside, mid - radius);
          outside = Math.min(outside, mid + radius);
        }
        if (extent(Math.abs(inside - outside)) > endpointTolerance) reason = 'roundoff';
        break;
      }
    }

    if (increasing) {
      if (reason) unknown(outside, inside, reason);
      else append(outer, outside, inside);
      visible(inside, hi);
    } else {
      visible(lo, inside);
      if (reason) unknown(inside, outside, reason);
      else append(outer, inside, outside);
    }
  }

  function visit(lo, hi, depth) {
    const first = sample(lo);
    const last = sample(hi);
    if (!first || !last) return unknown(lo, hi, 'evaluation-limit');
    const left = value(first);
    const right = value(last);
    const length = hi - lo;
    const deviation = curvature * length * length / 8 + GUARD;
    if (Math.min(left, right) > deviation) return visible(lo, hi);
    if (Math.max(left, right) < -deviation) return;
    if (Math.max(Math.abs(left), Math.abs(right)) + deviation <= 4 * GUARD) {
      return unknown(lo, hi, 'roundoff');
    }

    const mid = (lo + hi) / 2;
    if (mid === lo || mid === hi) return unknown(lo, hi, 'subdivision-limit');
    const point = sample(mid);
    if (!point) return unknown(lo, hi, 'evaluation-limit');
    const derivative = dot(point.dq, normal);
    const slope = Math.abs(derivative) - curvature * length / 2 - GUARD;
    if (slope > 0) return monotone(lo, hi, left, right, slope, derivative > 0, depth);
    if (depth >= maxDepth) return unknown(lo, hi, 'subdivision-limit');
    visit(lo, mid, depth + 1);
    visit(mid, hi, depth + 1);
  }

  visit(0, 1, 0);
  return { inner, outer, issues, touches: [] };
}

function screenPoint(port, q, guard) {
  const x = port.cx + port.scale * dot(q, port.frame.r);
  const y = port.cy - port.scale * dot(q, port.frame.u);
  if (x < -guard || x > port.width + guard || y < -guard || y > port.height + guard) return null;
  return [clamp(x, 0, port.width), clamp(y, 0, port.height)];
}

function tessellate(port, lo, hi, state) {
  const { curvature, chordTolerance, screenGuard, maxDepth, maxEvaluations, cache, sample } = state;
  if (chordTolerance <= screenGuard) return { reason: 'roundoff' };
  const segments = Math.max(1, Math.ceil((hi - lo) *
    Math.sqrt(port.scale * curvature / (8 * (chordTolerance - screenGuard)))));
  if (segments > 2 ** maxDepth) return { reason: 'subdivision-limit' };
  if (segments - 1 + Number(!cache.has(lo)) + Number(!cache.has(hi)) > maxEvaluations - cache.size) {
    return { reason: 'evaluation-limit' };
  }
  const vertices = [];
  for (let i = 0; i <= segments; i++) {
    const t = i === segments ? hi : lo + (hi - lo) * i / segments;
    const point = screenPoint(port, sample(t).q, screenGuard);
    if (!point || (i > 0 && t <= vertices.at(-1).t)) return { reason: 'roundoff' };
    vertices.push({ t, point });
  }
  return { vertices, chordErrorBound: port.scale * curvature * ((hi - lo) / segments) ** 2 / 8 + screenGuard };
}

function assemble(port, inner, outer, issues, state) {
  const fragments = [];
  const unresolved = [];
  const endpoints = inner.map(([lo, hi]) => [
    { bracket: [lo, lo], kind: lo === 0 ? 'domain' : 'uncertain', extent: 0 },
    { bracket: [hi, hi], kind: hi === 1 ? 'domain' : 'uncertain', extent: 0 },
  ]);
  const starts = new Map(inner.map(([lo], index) => [lo, index]));
  const ends = new Map(inner.map(([, hi], index) => [hi, index]));

  for (const [lo, hi] of difference(outer, inner)) {
    const after = starts.get(hi);
    const before = ends.get(lo);
    const reasons = new Set(issues.filter(([a, b]) => a < hi && b > lo).map(([, , reason]) => reason));
    const extent = state.extent(hi - lo);
    if ((after === undefined) !== (before === undefined) && !reasons.size &&
        extent <= state.endpointTolerance) {
      const atDomain = (after !== undefined && lo === 0) || (before !== undefined && hi === 1);
      const endpoint = { bracket: [lo, hi], kind: atDomain ? 'boundary' : 'crossing', extent };
      if (after !== undefined) endpoints[after][0] = endpoint;
      else endpoints[before][1] = endpoint;
    } else {
      if (!reasons.size) reasons.add('boundary-uncertainty');
      unresolved.push({ interval: [lo, hi], extent, reasons: [...reasons] });
    }
  }

  for (const [i, [lo, hi]] of inner.entries()) {
    const [start, end] = endpoints[i];
    const line = tessellate(port, lo, hi, state);
    if (line.reason) {
      const a = start.bracket[0];
      const b = end.bracket[1];
      unresolved.push({ interval: [a, b], extent: state.extent(b - a), reasons: [line.reason] });
    } else {
      fragments.push({ interval: [lo, hi], start, end, ...line });
    }
  }
  unresolved.sort((a, b) => a.interval[0] - b.interval[0]);
  return { fragments, unresolved };
}

export function traceChartEdge(edge, port, options = {}) {
  if (!validEndpoints(edge?.start, edge?.end) || !validPort(port) ||
      !options || typeof options !== 'object' || Array.isArray(options)) return null;
  const { chordTolerance, endpointTolerance, maxDepth, maxEvaluations } = { ...CHART_TRACE_DEFAULTS, ...options };
  if (Object.keys(options).some(key => !Object.hasOwn(CHART_TRACE_DEFAULTS, key)) ||
      ![chordTolerance, endpointTolerance].every(v => Number.isFinite(v) && v > 0 && v <= PORT_LIMIT) ||
      !Number.isInteger(maxDepth) || maxDepth < 0 || maxDepth > 48 ||
      !Number.isInteger(maxEvaluations) || maxEvaluations < 1 || maxEvaluations > 65536) return null;

  const { start, end } = edge;
  const a = end[0] - start[0];
  const b = end[1] - start[1];
  if (b === 0 && (a === 0 || Math.abs(start[1]) === HALF_PI)) {
    return { status: 'degenerate', fragments: [], contacts: [], unresolved: [], unresolvedExtent: 0, evaluations: 0 };
  }

  const { frame: { r, u, n }, width, height, scale: pixels, cx, cy } = port;
  const constraints = [
    [n, 0], [r, -cx / pixels], [scale(r, -1), (cx - width) / pixels],
    [u, (cy - height) / pixels], [scale(u, -1), -cy / pixels],
  ];
  const screenGuard = 4 * GUARD * Math.max(pixels, width, height, Math.abs(cx), Math.abs(cy));
  const screenSpeed = pixels * Math.hypot(a, b) * (1 + 4 * GUARD);
  const cache = new Map();
  function sample(t) {
    if (!cache.has(t)) {
      if (cache.size >= maxEvaluations) return null;
      cache.set(t, evaluate(start, end, a, b, t));
    }
    return cache.get(t);
  }
  const state = {
    chordTolerance, endpointTolerance, maxDepth, maxEvaluations, cache, sample, screenGuard,
    curvature: (Math.abs(a) + Math.abs(b)) ** 2 * (1 + 4 * GUARD),
    extent: length => screenSpeed * length + screenGuard,
  };
  const circular = circularEdge(start, end, a, b);
  let inner = [[0, 1]];
  let outer = [[0, 1]];
  const issues = [];
  const touches = [];
  for (const [index, [normal, threshold]] of constraints.entries()) {
    if (threshold <= -1) continue;
    const part = threshold > 1 + GUARD ? empty() : circular
      ? circularPlane(circular, normal, threshold, state, index === 0) : obliquePlane(normal, threshold, state);
    inner = intersect(inner, part.inner);
    outer = intersect(outer, part.outer);
    issues.push(...part.issues);
    touches.push(...part.touches);
    if (!outer.length && !touches.length) break;
  }

  const { fragments, unresolved } = assemble(port, inner, outer, issues, state);
  const contacts = [];
  for (const t of [...new Set(touches)].sort((a, b) => a - b)) {
    const point = sample(t);
    if (!point) {
      unresolved.push({ interval: [t, t], extent: screenGuard, reasons: ['evaluation-limit'] });
    } else if (constraints.every(([normal, threshold]) => dot(point.q, normal) >= threshold - GUARD)) {
      contacts.push({ t, point: screenPoint(port, point.q, screenGuard) });
    }
  }
  const status = unresolved.length ? 'incomplete' : fragments.length ? 'visible' : contacts.length ? 'tangent' : 'hidden';
  return { status, fragments, contacts, unresolved,
    unresolvedExtent: unresolved.reduce((sum, interval) => sum + interval.extent, 0), evaluations: cache.size };
}

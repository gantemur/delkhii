import { exteriorFrame } from './frame.js';
import { cross, dot, finiteTuple } from './vec3.js';

const { PI, SQRT2 } = Math;
const HALF = PI / 2;
const R = 2 * SQRT2;
const TOL = 64 * Number.EPSILON;

function descriptor(kind, domain, x, y) {
  return Object.freeze({ kind, domain, width: 2 * x, height: 2 * y,
    bounds: Object.freeze({ xmin: -x, xmax: x, ymin: -y, ymax: y }) });
}

const rectangle = descriptor('equirectangular', 'rectangle', PI, HALF);
const ellipse = descriptor('mollweide', 'ellipse', R, SQRT2);
export const mapProjections = Object.freeze({ equirectangular: rectangle, mollweide: ellipse });
export const isMap = p => p === rectangle || p === ellipse;
const invalid = reason => ({ status: 'invalid', reason });
const unknown = reason => ({ status: 'precision-unknown', reason });
const nearUnit = v => finiteTuple(v, 3) && Math.abs(Math.hypot(...v) - 1) <= TOL;
const sameAxis = (v, a, sign) => v[0] === sign*a[0] && v[1] === sign*a[1] && v[2] === sign*a[2];

export function copyMapFrame(frame) {
  const { e0, e1, e2 } = frame ?? {};
  if (![e0, e1, e2].every(nearUnit) || Math.abs(dot(e0, e1)) > TOL ||
      Math.abs(dot(e1, e2)) > TOL || Math.abs(dot(e2, e0)) > TOL) return null;
  const n = cross(e0, e1);
  if (Math.hypot(n[0]-e2[0], n[1]-e2[1], n[2]-e2[2]) > TOL) return null;
  const copy = v => Object.freeze([v[0], v[1], v[2]]);
  return Object.freeze({ e0: copy(e0), e1: copy(e1), e2: copy(e2) });
}

export function mapFrame(equatorialOrigin, northHint) {
  const f = exteriorFrame(equatorialOrigin, northHint);
  return f && copyMapFrame({ e0: f.n, e1: f.r, e2: f.u });
}

function angles(delta, phi) {
  return Number.isFinite(delta) && Math.abs(delta) <= PI && Number.isFinite(phi) && Math.abs(phi) <= HALF;
}

function chart(delta, phi, tau) {
  const side = Math.abs(delta) === PI ? Math.sign(delta) : 0;
  return { status: 'ok', delta: tau === 0 ? null : side ? -PI : delta, phi, tau, side };
}

// Only exact coordinate-axis separation avoids projection of the pole into
// the transverse plane when the bearing itself is at frame-noise scale.
function coupledPole({ e0, e1, e2 }) {
  return e2.some((v, i) => v !== 0 && (e0[i] !== 0 || e1[i] !== 0));
}

function cancellation(v, a, b) {
  const magnitude = Math.abs(v[0]*a[0]) + Math.abs(v[1]*a[1]) + Math.abs(v[2]*a[2]);
  return Math.abs(b) <= 8 * Number.EPSILON * magnitude &&
    (magnitude > 0 || v.some((x, i) => x !== 0 && a[i] !== 0));
}

export function mapChartCoordinates(frame, direction) {
  const f = copyMapFrame(frame);
  if (!f || !nearUnit(direction)) return invalid('frame or unit direction');
  const { e0, e1, e2 } = f;
  for (const sign of [1, -1]) {
    if (sameAxis(direction, e2, sign)) return chart(0, sign * HALF, 0);
    if (sameAxis(direction, e0, sign)) return chart(sign === 1 ? 0 : -PI, 0, HALF);
    if (sameAxis(direction, e1, sign)) return chart(sign * HALF, 0, HALF);
  }
  // The ratios normalize implicitly. Rescaling first could erase a witness.
  const a = dot(direction, e0), b = dot(direction, e1), c = dot(direction, e2);
  const h = Math.hypot(a, b);
  const phi = Math.atan2(c, h);
  if (!h || Math.abs(phi) === HALF || (h <= TOL && coupledPole(f))) {
    return unknown('polar bearing');
  }
  if (a < 0 && cancellation(direction, e1, b)) return unknown('seam cancellation');
  const delta = b === 0 && a < 0 ? -PI : Math.atan2(b, a);
  if (b !== 0 && Math.abs(delta) === PI) return unknown('rounded seam');
  return chart(delta, phi, Math.atan2(h, Math.abs(c)));
}

// Reused by chart conversion, single picks and the raster loop. Write every
// component, even at named axes. Return a diagnostic only on failure.
function world(f, delta, h, z, out) {
  const { e0, e1, e2 } = f;
  const d = Math.abs(delta);
  const a = d === HALF ? 0 : d === PI ? -h : h * Math.cos(delta);
  const b = d === PI ? 0 : h * Math.sin(delta);
  let squared = 0;
  for (let i = 0; i < 3; i++) {
    const component = h === 0 ? z * e2[i] : a * e0[i] + b * e1[i] + z * e2[i];
    out[i] = component;
    squared += component * component;
  }
  // Frame tolerances constrain each axis separately, not their sum. A
  // squared-norm defect <= TOL leaves about half the norm budget unused.
  // In the wider band use the exact input check, preserving admitted axes.
  if (Math.abs(squared - 1) > TOL) {
    const norm = Math.hypot(out[0], out[1], out[2]);
    if (Math.abs(norm - 1) > TOL) {
      for (let i = 0; i < 3; i++) out[i] /= norm;
    }
  }
  if (h !== 0 && h <= TOL && (sameAxis(out, e2, Math.sign(z)) || coupledPole(f))) {
    return 'polar bearing';
  }
  if (h && d && d !== PI && !b) return 'longitude underflow';
  if (a < 0 && d !== PI && Math.abs(b) <= TOL) {
    const observed = dot(out, e1);
    if (Math.sign(observed) !== Math.sign(b) || cancellation(out, e1, observed)) return 'seam cancellation';
  }
  return null;
}

export function mapChartDirection(frame, delta, phi) {
  const f = copyMapFrame(frame);
  if (!f || !angles(delta, phi)) return invalid('frame or angles');
  const tau = HALF - Math.abs(phi);
  const direction = [];
  const reason = world(f, delta, tau === 0 ? 0 : Math.cos(phi), Math.sin(phi), direction);
  return reason ? unknown(reason) : { ...chart(delta, phi, tau), direction };
}

// For small beta the two leading terms cancel. Start at (2 beta)^3 / 3!.
export function polarResidual(beta) {
  const x = 2 * beta;
  if (x >= 1) return x - Math.sin(x);
  let term = x*x*x / 6, sum = term;
  for (let n = 5; n <= 19; n += 2) {
    term *= -x*x / (n*(n-1));
    sum += term;
  }
  return sum;
}

// Positive half only. Return the bracket for independent numerical tests.
export function mollAngle(phi, tau) {
  const polar = phi > PI / 4;
  const rhs = polar ? 2 * PI * Math.sin(tau / 2) ** 2 : PI * Math.sin(phi);
  if (rhs === 0 && phi !== 0) return null;
  let lo = 0, hi = polar ? Math.min(HALF, 2 * Math.cbrt(rhs)) : 2 * phi;
  for (let i = 0; i < 64; i++) {
    const mid = (lo + hi) / 2;
    if (mid === lo || mid === hi) break;
    const value = polar ? polarResidual(mid) : 2 * mid + Math.sin(2 * mid);
    if (value < rhs) lo = mid;
    else hi = mid;
  }
  return { polar, lo, hi, angle: (lo + hi) / 2 };
}

function cosTheta(y) {
  const g = (SQRT2 - Math.abs(y)) / SQRT2;
  return Math.sqrt(g * (2 - g));
}

function forward(projection, delta, phi, tau) {
  if (projection === rectangle) return { status: 'ok', point: [delta, phi] };
  if (!tau) return { status: 'ok', point: [0, Math.sign(phi) * SQRT2] };
  const solution = mollAngle(Math.abs(phi), tau);
  if (!solution) return unknown('angle underflow');
  const { polar, angle } = solution;
  const y = Math.sign(phi) * SQRT2 * (polar ? Math.cos(angle) : Math.sin(angle));
  if (Math.abs(y) === SQRT2) return unknown('rounded tip');
  if (y === 0 && phi !== 0) return unknown('latitude underflow');
  const w = R * cosTheta(y);
  if (Math.abs(delta) === PI) return { status: 'ok', point: [Math.sign(delta) * w, y] };
  const x = R / PI * delta * (polar ? Math.sin(angle) : Math.cos(angle));
  if (Math.abs(x) >= w || Math.abs(x / (w / PI)) >= PI) return unknown('rounded seam');
  if (x === 0 && delta !== 0) return unknown('longitude underflow');
  return { status: 'ok', point: [x, y] };
}

export function mapProjectChart(projection, delta, phi) {
  if (!isMap(projection) || !angles(delta, phi)) return invalid('projection or angles');
  return forward(projection, delta, phi, HALF - Math.abs(phi));
}

export function mapProject(projection, frame, direction) {
  if (!isMap(projection)) return invalid('projection');
  const result = mapChartCoordinates(frame, direction);
  if (result.status !== 'ok') return result;
  return forward(projection, result.delta ?? 0, result.phi, result.tau);
}

// One shared inverse. Cache only represented width, transverse radius and
// vertical component. Negative width means outside the map's vertical span.
export function inverseRow(projection, y, rows, i) {
  const v = Math.abs(y);
  if (v > projection.bounds.ymax) {
    rows[i] = -1;
    return;
  }
  if (projection === rectangle) {
    rows[i] = PI;
    rows[i+1] = v === HALF ? 0 : Math.cos(y);
    rows[i+2] = Math.sin(y);
    return;
  }
  const c = cosTheta(y);
  rows[i] = R * c;
  const t = v / SQRT2;
  if (t > 0.5) {
    const d = polarResidual(Math.atan2(c, t)) / PI;
    rows[i+1] = Math.sqrt(d * (2 - d));
    rows[i+2] = Math.sign(y) * (1 - d);
  } else {
    const theta = Math.asin(t);
    const z = (2 * theta + Math.sin(2 * theta)) / PI;
    rows[i+1] = Math.sqrt((1-z) * (1+z));
    rows[i+2] = Math.sign(y) * z;
  }
}

export function inverseSample(frame, x, rows, i, direction, metadata) {
  const w = rows[i];
  if (Math.abs(x) > w) return 'outside';
  const h = rows[i+1], z = rows[i+2];
  const seam = w !== 0 && Math.abs(x) === w;
  const delta = !w ? 0 : seam ? Math.sign(x) * PI : x / (w / PI);
  if (!seam && Math.abs(delta) >= PI) return 'rounded seam';
  if (metadata) Object.assign(metadata, chart(delta, Math.atan2(z, h), Math.atan2(h, Math.abs(z))));
  return world(frame, delta, h, z, direction);
}

export function mapUnproject(projection, frame, point) {
  const f = copyMapFrame(frame);
  if (!isMap(projection) || !f || !finiteTuple(point, 2)) return invalid('projection, frame or point');
  const row = [], direction = [], metadata = {};
  inverseRow(projection, point[1], row, 0);
  const reason = inverseSample(f, point[0], row, 0, direction, metadata);
  if (reason === 'outside') return { status: 'outside', reason: 'plane domain' };
  if (reason) return unknown(reason);
  if (projection === rectangle) metadata.phi = point[1];
  return { ...metadata, direction };
}

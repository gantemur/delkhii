import { DEG, axisAngle, compose, inverseUnit, rotateVector } from '../vendor/bumbug-0.3.1/index.js';
import {
  createHarmonicPlan, createHarmonicSeries,
  evaluateHarmonicSeries, harmonicDegreePower,
  zonalCoefficients
} from '../vendor/bumbug-0.4.0/harmonics.js';
import {
  copyHarmonicFamilyData, createHarmonicFamily,
  synthesizeHarmonicFamily
} from '../vendor/bumbug-0.4.0/harmonic-families.js';
import { direction } from './geometry.js';
import { stops } from './elevation.js';

export const plan = createHarmonicPlan(4);
const area = 4 * Math.PI;
const C = Math.sqrt(area);
const axes = ['(0,1,tau)', '(0,-1,tau)', '(1,tau,0)', '(-1,tau,0)', '(tau,0,1)', '(tau,0,-1)'];
const cubics = ['x(5x^2-3r^2)', 'y(5y^2-3r^2)', 'z(5z^2-3r^2)',
  'x(y^2-z^2)', 'y(z^2-x^2)', 'z(x^2-y^2)', 'xyz'];
const axisZ = [0, 0, 1];
const inverse = (d, q) => q ? rotateVector(q, d) : d;

function series(degree, coefficients) {
  return createHarmonicSeries(plan, { maxDegree: degree, convention: plan.convention, coefficients });
}

export function synthetic(source) {
  if (!['mixed', 'constant'].includes(source)) throw Error('Invalid source');
  const a = [-2 * C, -6 * C / Math.sqrt(3), 2 * C / Math.sqrt(3), 3 * C / Math.sqrt(3),
    0, 0, 5 * C / Math.sqrt(5), 0, 0];
  if (source === 'constant') a.fill(0, 1);
  const full = series(2, a);
  const power = harmonicDegreePower(full);
  if (power.status !== 'ok') throw Error(power.reason);
  const powers = Array.from(power.degreePower, e => e / area);
  return { source, full, powers, coefficients: a, mean: power.mean };
}

export function spectrum(fixture, L, layer) {
  if (![0, 1, 2].includes(L) || !['source', 'fit', 'difference'].includes(layer)) throw Error('Invalid spectrum');
  const { full, powers, source } = fixture;
  const sum = values => values.reduce((a, x) => a + x, 0);
  const variance = sum(powers.slice(1)), retained = sum(powers.slice(1, L + 1));
  const rms = Math.sqrt(sum(powers.slice(L + 1)));
  const explained = variance ? retained / variance : null;
  const point = d => {
    const f = evaluateHarmonicSeries(full, d);
    const fit = evaluateHarmonicSeries(full, d, L);
    return [f, fit, f === null || fit === null ? null : f - fit];
  };
  const which = ['source', 'fit', 'difference'].indexOf(layer);
  const residual = layer === 'difference';
  const limit = L === 0 ? 12 : 1;
  const range = residual ? [-limit, limit] : [-10000, 7000];
  const label = ['f', 'f_' + L, 'f-f_' + L][which];
  const spec = { source, layer, L };
  // The synthetic original is an analytic function, independent of the display grid.
  const original = ([x,y,z]) => source === 'constant' ? -2 : -2 + 3*x - 6*y + 2*z + 2.5*(3*z*z - 1);
  function colour(d, fit) {
    if (layer === 'source') return original(d);
    if (!Number.isFinite(fit)) return null;
    if (!residual) return fit;
    // An empty tail has no interpolation error to display.
    return rms === 0 ? 0 : original(d) - fit;
  }
  return { ...fixture, spec, L, layer, label, range, rms, explained, point, residual,
    direct: d => point(d)[which], colour, cutoff: L, norm: [Math.sqrt(variance), Math.sqrt(retained), rms][which],
    stops: residual ? signed(limit) : stops };
}

function polynomial(terms) {
  return terms.map(([x,y,z,c], i) => {
    const powers = [x,y,z].map((n, j) => n ? 'xyz'[j] + (n > 1 ? '^' + n : '') : '').join('');
    const den = [1,2,3,4,6,12,24].find(k => Math.abs(c*k - Math.round(c*k)) < 1e-12);
    if (!den) throw Error('Unrecognized free layer coefficient');
    const num = Math.abs(Math.round(c*den));
    return (c < 0 ? '-' : i ? '+' : '') + (num === 1 && powers ? '' : num) + powers + (den > 1 ? '/' + den : '');
  }).join('');
}

export function catalogue(degree, family) {
  if (!Number.isInteger(degree) || degree < 0 || degree > 4) throw Error('Invalid degree');
  const dimension = 2*degree + 1;
  const meta = { degree, dimension, eigenvalue: degree*(degree+1) };
  if (family === 'separated') {
    const members = Array.from({ length: dimension }, (_, i) =>
      'Y_' + degree + (i < degree ? ',' : '') + (i - degree));
    return { ...meta, kind: 'orthonormal-basis', members };
  }
  if (family === 'zonal') return { ...meta, kind: 'examples',
    members: ['+z','+x'].map(axis => 'Z_' + degree + ',' + axis) };
  const descriptor = createHarmonicFamily(plan, { degree, name: family });
  const data = copyHarmonicFamilyData(descriptor);
  const members = family === 'icosahedral' ? axes : family === 'free-layers'
    ? data.members.map(m => polynomial(m.terms)) : degree === 3 ? cubics : ['x^4+y^4+z^4-(3/5)r^4'];
  return { ...meta, kind: descriptor.kind, members, descriptor, data };
}

function signed(limit) {
  return [[-limit, 'negative'], [0, 'neutral'], [limit, 'positive']];
}

export function pure(spec) {
  const { degree, family, index, yaw, tilt, roll, scale } = spec;
  const meta = catalogue(degree, family);
  if (!Number.isInteger(index) || !meta.members[index] || ![yaw,tilt,roll].every(Number.isFinite) ||
      !['fixed','peak'].includes(scale)) throw Error('Invalid pattern');
  const turn = (axis, angle) => axisAngle(axis, angle * DEG);
  const rotation = compose(turn(axisZ,yaw), compose(turn([0,1,0],tilt), turn(axisZ,roll)));
  const q = inverseUnit(rotation);
  const a = new Float64Array((degree+1)**2);
  let axis = axisZ;
  if (family === 'separated') a[degree**2 + index] = 1;
  else if (family === 'zonal') {
    axis = index ? [1,0,0] : axisZ;
    a.set(zonalCoefficients(plan, degree, axis).coefficients, degree**2);
  } else {
    const weights = meta.members.map((_, i) => +(i === index));
    const conversion = synthesizeHarmonicFamily(meta.descriptor, weights);
    if (conversion.status !== 'ok') throw Error(conversion.reason);
    a.set(conversion.block.coefficients, degree**2);
    axis = meta.data.members[index].axis ?? axisZ;
  }
  const full = series(degree, a);
  const direct = d => evaluateHarmonicSeries(full, inverse(d,q));
  const axial = family === 'zonal' || (family === 'separated' && index === degree) ||
    family === 'icosahedral' || (family === 'cube' && degree === 3 && index < 3);
  const estimated = scale === 'peak' && !axial;
  let limit = scale === 'fixed' ? 1 : Math.sqrt(meta.dimension / area);
  if (estimated) {
    limit = 0;
    for (let i=0; i<2048; i++) {
      const d = direction(i*Math.PI*(3-Math.sqrt(5)), Math.asin(1-(2*i+1)/2048));
      const v = evaluateHarmonicSeries(full,d);
      if (!Number.isFinite(v)) throw Error('Unknown peak');
      limit = Math.max(limit, Math.abs(v));
    }
  }
  return { ...meta, full, spec, norm: degree ? 1/C : 0, cutoff: degree,
    label: meta.members[index], layer: 'pure', q, axis: rotateVector(rotation,axis),
    range: [-limit, limit], estimated, stops: signed(limit), direct, colour: (_, v) => v };
}

export function model(spec) {
  return spec.source ? spectrum(synthetic(spec.source), spec.L, spec.layer) : pure(spec);
}

export function transfer(field, input, failed = false) {
  if (!Number.isFinite(input)) return { state: failed ? 'failed' : 'missing', input: null, clamped: null, clip: null };
  const [lo,hi] = field.range;
  return { state: 'ok', input, clamped: Math.max(lo, Math.min(input, hi)),
    clip: input < lo ? 'low' : input > hi ? 'high' : null };
}

export function format(n, unit, en, failed = false) {
  if (!Number.isFinite(n) || failed) return en ? 'Unknown' : 'Тодорхойгүй';
  if (unit) return (Math.abs(n) < .005 ? 0 : n).toFixed(2) + unit;
  return Math.abs(n) < .0005 ? '0.000' : (n > 0 ? '+' : '') + n.toFixed(3);
}

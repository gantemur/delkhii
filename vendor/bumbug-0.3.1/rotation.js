import { add, clamp, cross, directionCross, dot, finiteTuple, normalizeTuple, scale, unit } from './vec3.js';

export const quaternionDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
export const normalizeQuaternion = q => normalizeTuple(q, 4);
export const IDENTITY_QUATERNION = Object.freeze([0, 0, 0, 1]);

export function axisAngle(direction, radians) {
  const axis = unit(direction);
  if (!axis || !Number.isFinite(radians)) return null;
  const half = radians / 2;
  const s = Math.sin(half);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(half)];
}

// Active rotations of column vectors. Applying b, then a, gives a ⊗ b.
export function compose(a, b) {
  const [x, y, z, w] = a;
  const [i, j, k, t] = b;
  return [
    w * i + x * t + y * k - z * j,
    w * j - x * k + y * t + z * i,
    w * k + x * j - y * i + z * t,
    w * t - x * i - y * j - z * k,
  ];
}

export const inverseUnit = ([x, y, z, w]) => [-x, -y, -z, w];

export function rotateVector([x, y, z, w], v) {
  const q = [x, y, z];
  const twice = scale(cross(q, v), 2);
  return add(v, add(scale(twice, w), cross(q, twice)));
}

export function quaternionFromBasis(r, u, z) {
  // Valid input columns form a proper orthonormal rotation.
  const [xx, yx, zx] = r;
  const [xy, yy, zy] = u;
  const [xz, yz, zz] = z;
  const trace = xx + yy + zz;
  if (trace > 0) {
    const s = 2 * Math.sqrt(1 + trace);
    return normalizeQuaternion([(zy - yz) / s, (xz - zx) / s, (yx - xy) / s, s / 4]);
  }
  if (xx >= yy && xx >= zz) {
    const s = 2 * Math.sqrt(1 + xx - yy - zz);
    return normalizeQuaternion([s / 4, (xy + yx) / s, (xz + zx) / s, (zy - yz) / s]);
  }
  if (yy >= zz) {
    const s = 2 * Math.sqrt(1 + yy - xx - zz);
    return normalizeQuaternion([(xy + yx) / s, s / 4, (yz + zy) / s, (xz - zx) / s]);
  }
  const s = 2 * Math.sqrt(1 + zz - xx - yy);
  return normalizeQuaternion([(xz + zx) / s, (yz + zy) / s, s / 4, (yx - xy) / s]);
}

export function interpolateArc(a, b, theta, residual) {
  const sine = Math.sin(theta);
  const scaleA = Math.sin(residual) / sine;
  const scaleB = Math.sin(theta - residual) / sine;
  return normalizeQuaternion(Array.from(a, (value, i) => scaleA * value + scaleB * b[i]));
}

// Inputs are unit rotations. Sign correction selects the shorter arc in SO(3).
export function slerp(a, b, fraction) {
  if (!finiteTuple(a, 4) || !finiteTuple(b, 4) ||
      !Number.isFinite(fraction) || fraction < 0 || fraction > 1) return null;
  const cosine = quaternionDot(a, b);
  let flip = cosine < 0;
  if (cosine === 0) {
    const relative = compose(inverseUnit(a), b);
    flip = (relative[0] || relative[1] || relative[2]) < 0;
  }
  const target = flip ? Array.from(b, value => -value) : b;
  if (fraction === 0) return Array.from(a);
  if (fraction === 1) return Array.from(target);
  const theta = Math.acos(clamp(Math.abs(cosine), 0, 1));
  if (theta <= 1e-7) {
    return normalizeQuaternion(Array.from(a, (value, i) => value + fraction * (target[i] - value)));
  }
  return interpolateArc(a, target, theta, (1 - fraction) * theta);
}

const X = [1, 0, 0];
const Z = [0, 0, 1];
const EPSILON = 8 * Number.EPSILON;

// Unit-ray implementation shared by shortestArc and frame transport.
export function shortestArcUnit(from, to) {
  const cosine = clamp(dot(from, to), -1, 1);
  const axis = directionCross(from, to, cosine);
  const sine = Math.hypot(...axis);
  if (cosine < 0 && sine <= EPSILON) {
    const reference = Math.abs(from[2]) < 0.8 ? Z : X;
    return [...unit(cross(from, reference)), 0];
  }
  if (sine === 0) return Array.from(IDENTITY_QUATERNION);

  // Recover the small scalar from the sine near an antipode.
  const scalar = cosine < 0 ? sine * sine / (1 - cosine) : 1 + cosine;
  return normalizeQuaternion([...axis, scalar]);
}

export function shortestArc(from, to) {
  const a = unit(from);
  const b = unit(to);
  return a && b ? shortestArcUnit(a, b) : null;
}

import { finiteTuple } from './vec3.js';

const HALF_PI = Math.PI / 2;
export const LIMB_TOLERANCE = 16 * Number.EPSILON;

export const projections = Object.freeze({
  gnomonic: {
    limit: HALF_PI, inclusive: false, radiusLimit: Infinity,
    radial: Math.tan, angular: Math.atan,
  },
  stereographic: {
    limit: Math.PI, inclusive: false, radiusLimit: Infinity,
    radial: theta => 2 * Math.tan(theta / 2),
    angular: rho => 2 * Math.atan2(rho, 2),
  },
  equidistant: {
    limit: Math.PI, inclusive: false, radiusLimit: Math.PI,
    radial: theta => theta, angular: rho => rho,
  },
  orthographic: {
    limit: HALF_PI, inclusive: true, radiusLimit: 1,
    radial: Math.sin, angular: Math.asin,
  },
  'equal-area': {
    limit: Math.PI, inclusive: false, radiusLimit: 2,
    radial: theta => 2 * Math.sin(theta / 2), angular: rho => 2 * Math.asin(rho / 2),
  },
});
for (const projection of Object.values(projections)) Object.freeze(projection);

// Projection arguments are the canonical descriptors above.
const knownProjections = new Set(Object.values(projections));
export const isProjection = projection => knownProjections.has(projection);

export function radiusAt(projection, theta) {
  if (!isProjection(projection) || !Number.isFinite(theta) || theta < 0 || theta > projection.limit ||
      (theta === projection.limit && !projection.inclusive)) return null;
  const rho = projection.radial(theta);
  return projection.inclusive ? rho : Math.min(rho, projection.radiusLimit * (1 - Number.EPSILON));
}

export function angleAt(projection, rho) {
  if (!isProjection(projection) || !Number.isFinite(rho) || rho < 0) return null;
  if (projection.inclusive) {
    if (rho > 1 + LIMB_TOLERANCE) return null;
    return projection.angular(Math.min(rho, 1));
  }
  return rho < projection.radiusLimit ? projection.angular(rho) : null;
}

// A view direction can be scaled by a finite positive factor.
export function project(projection, direction) {
  if (!isProjection(projection) || !finiteTuple(direction, 3)) return null;
  let [x, y, z] = direction;
  let transverse = Math.hypot(x, y);
  if (transverse > 0 && transverse < 1e-300) {
    // Avoid using a rounded subnormal norm to compute bearing or depth.
    const largest = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
    x /= largest;
    y /= largest;
    z /= largest;
    transverse = Math.hypot(x, y);
  }
  const length = Math.hypot(transverse, z);
  if (!Number.isFinite(length) || length === 0) return null;
  if (transverse === 0) return z > 0 ? [0, 0] : null;
  if (z < 0 && transverse / length <= 8 * Number.EPSILON) return null;
  if (projection === projections.gnomonic) {
    const point = [x / z, y / z];
    return z > 0 && point.every(Number.isFinite) ? point : null;
  }
  if (projection === projections.orthographic) {
    return z / length < -LIMB_TOLERANCE ? null : [x / length, y / length];
  }
  const theta = Math.atan2(transverse, z);
  let rho;
  if (projection === projections.stereographic && z < 0) {
    rho = 2 * (length / transverse - z / transverse);
  } else {
    rho = projection.radial(theta);
  }
  if (!Number.isFinite(rho)) return null;
  const point = [rho * (x / transverse), rho * (y / transverse)];
  if (!Number.isFinite(projection.radiusLimit)) return point;

  // Both the radial formula and the reconstructed norm can round to the open endpoint.
  const limit = projection.radiusLimit;
  const measured = Math.hypot(...point);
  if (measured < limit) return point;
  const adjustment = (limit / measured) * (1 - 2 * Number.EPSILON);
  return [point[0] * adjustment, point[1] * adjustment];
}

// The stereographic inverse is rational in the plane coordinates. Callers may reuse out.
export function stereographicRay(X, Y, out = [0, 0, 0]) {
  if (!Number.isFinite(X) || !Number.isFinite(Y)) return null;
  const halfX = X / 2;
  const halfY = Y / 2;
  const square = halfX * halfX + halfY * halfY;
  if (Number.isFinite(square)) {
    const factor = 1 / (1 + square);
    out[0] = 0 + X * factor;
    out[1] = 0 + Y * factor;
    out[2] = (1 - square) * factor;
  } else {
    const rho = Math.hypot(X, Y);
    if (!Number.isFinite(rho)) return null;
    const q = 2 / rho;
    const sine = 2 * q / (1 + q * q);
    out[0] = sine * (X / rho);
    out[1] = sine * (Y / rho);
    out[2] = (q * q - 1) / (1 + q * q);
  }
  return out;
}

export function unproject(projection, point) {
  if (!isProjection(projection) || !finiteTuple(point, 2)) return null;
  const [X, Y] = point;
  if (projection === projections.stereographic) return stereographicRay(X, Y);
  const rho = Math.hypot(X, Y);
  const theta = angleAt(projection, rho);
  if (theta === null) return null;
  if (rho === 0) return [0, 0, 1];
  let sine = Math.sin(theta);
  let cosine = Math.cos(theta);
  if (projection === projections.gnomonic) {
    const length = Math.hypot(1, rho);
    sine = rho / length;
    cosine = 1 / length;
  } else if (projection === projections.orthographic) {
    sine = Math.min(rho, 1);
    cosine = Math.sqrt((1 - sine) * (1 + sine));
  } else if (projection === projections['equal-area']) {
    const q = rho / 2;
    sine = rho * Math.sqrt((1 - q) * (1 + q));
    cosine = 1 - 2 * q * q;
  }
  return [sine * (X / rho), sine * (Y / rho), cosine];
}

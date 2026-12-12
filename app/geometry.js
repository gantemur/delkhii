import { DEG, TAU, projections, viewport, exteriorFrame } from '../vendor/bumbug/index.js';
export { DEG, TAU };

// The camera specifies its meridian even at an exact pole. Only substitute
// cardinal values for exact angles, never for a neighbourhood of an axis.
function components(a) {
  if (a === 0) return [1, 0];
  // At odd eighth-turns the two magnitudes are equal analytically.
  if (Math.abs(a) === Math.PI / 4 || Math.abs(a) === (3 * Math.PI) / 4) {
    return [Math.abs(a) < Math.PI / 2 ? Math.SQRT1_2 : -Math.SQRT1_2, Math.sign(a) * Math.SQRT1_2];
  }
  if (Math.abs(a) === Math.PI) return [-1, 0];
  if (Math.abs(a) === Math.PI / 2) return [0, Math.sign(a)];
  return [Math.cos(a), Math.sin(a)];
}

export function direction(longitude, latitude) {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(latitude) > Math.PI / 2)
    return null;
  const [c, s] = components(latitude);
  const [x, y] = components(longitude);
  return c === 0 ? [0, 0, s] : [c * x, c * y, s];
}

export function frameAt(longitude, latitude) {
  const n = direction(longitude, latitude);
  if (!n) return null;
  const [c, s] = components(latitude);
  const [x, y] = components(longitude);
  return exteriorFrame(n, [-s * x, -s * y, c]);
}

export function portFor(frame, width, height, radius, centre) {
  return viewport(frame, projections.orthographic, width, height, radius, centre);
}

// Presentation only. The consumer always receives the original ray.
export function coordinates(s) {
  if (!s || s.length !== 3 || ![s[0], s[1], s[2]].every(Number.isFinite)) return null;
  const horizontal = Math.hypot(s[0], s[1]);
  if (Math.abs(Math.hypot(horizontal, s[2]) - 1) > 32 * Number.EPSILON) return null;
  return {
    longitude: horizontal <= 8 * Number.EPSILON ? null : Math.atan2(s[1], s[0]),
    latitude: Math.atan2(s[2], horizontal),
  };
}

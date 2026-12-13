export const TAU = 2 * Math.PI;
export const DEG = Math.PI / 180;
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const scale = (v, k) => [v[0] * k, v[1] * k, v[2] * k];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// For unit rays, use the smaller of b - a and b + a to avoid cancellation
// between large products in the cross product near coincidence or opposition.
export function directionCross(a, b, cosine) {
  return cross(a, add(b, scale(a, cosine < 0 ? 1 : -1)));
}

export function finiteTuple(value, size) {
  if (!(Array.isArray(value) || ArrayBuffer.isView(value)) || value.length !== size) return false;
  for (let i = 0; i < size; i++) {
    if (!Number.isFinite(value[i])) return false;
  }
  return true;
}

export function normalizeTuple(value, size) {
  if (!finiteTuple(value, size)) return null;
  const length = Math.hypot(...value);
  if (length === 0) return null;
  if (Number.isFinite(length) && length >= 1e-300) return Array.from(value, x => x / length);

  const largest = Math.max(...Array.from(value, Math.abs));
  const scaled = Array.from(value, x => x / largest);
  const scaledLength = Math.hypot(...scaled);
  return scaled.map(x => x / scaledLength);
}

export const unit = v => normalizeTuple(v, 3);

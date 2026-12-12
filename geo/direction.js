const TO_DEGREES = 180 / Math.PI;
const UNIT_TOLERANCE = 32 * Number.EPSILON;

// Earth-fixed direction supplied by a caller, with no camera or projection
// dependency. Exact chart edge representatives are reserved for their
// corresponding exact physical directions.
export function directionToChart(direction) {
  if ((!Array.isArray(direction) && !(direction instanceof Float64Array)) ||
      direction.length !== 3 || ![direction[0], direction[1], direction[2]].every(Number.isFinite)) {
    throw new TypeError('Expected a finite Earth-fixed vector');
  }
  const [x, y, z] = direction;
  const horizontal = Math.hypot(x, y);
  if (Math.abs(Math.hypot(horizontal, z) - 1) > UNIT_TOLERANCE) {
    throw new RangeError('Expected a unit direction');
  }
  if (horizontal === 0) return [null, z > 0 ? 90 : -90];

  const absZ = Math.abs(z);
  const latitude = absZ > horizontal
    ? Math.sign(z) * (90 - Math.atan2(horizontal, absZ) * TO_DEGREES)
    : Math.atan2(z, horizontal) * TO_DEGREES;
  const longitude = y === 0 && x < 0 ? 180 : Math.atan2(y, x) * TO_DEGREES;
  if (Math.abs(latitude) >= 90 || (y !== 0 && Math.abs(longitude) >= 180)) {
    throw new RangeError('Direction cannot be resolved from the chart edge at Number precision');
  }
  return [longitude, latitude];
}

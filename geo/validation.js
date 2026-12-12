import { SCALE } from './constants.js';

export function requireThat(condition, label) {
  if (!condition) throw new Error('Invalid real bundle: ' + label);
}

export function canonical(value) {
  if (value === null || typeof value !== 'object') {
    requireThat(typeof value !== 'number' || Number.isFinite(value), 'nonfinite JSON number');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort().map(key =>
    JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}

export function equal(a, b, label) {
  requireThat(canonical(a) === canonical(b), label);
}

export function integerGrid(value) {
  const integer = Math.round(value * SCALE);
  requireThat(Number.isFinite(value) && Number.isSafeInteger(integer) && integer / SCALE === value,
    'seven-place coordinate grid');
  return integer;
}

export function gridPoint(point) {
  requireThat(Array.isArray(point) && point.length === 2 &&
    Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90, 'chart position');
  return point.map(integerGrid);
}

export const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1];

export function freezeTree(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeTree(child);
    Object.freeze(value);
  }
  return value;
}

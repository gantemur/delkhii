import { DEG, TAU } from './geometry.js';

const origin = [0, 0, 0];
const north = [0, 0, 1];

function fullCircle(c, a, b) {
  return { c, a, b, start: 0, end: TAU };
}

function parallel(latitude) {
  const radius = Math.cos(latitude);
  return fullCircle([0, 0, Math.sin(latitude)], [radius, 0, 0], [0, radius, 0]);
}

function meridian(longitude) {
  return {
    c: origin,
    a: [Math.cos(longitude), Math.sin(longitude), 0],
    b: north,
    start: -Math.PI / 2,
    end: Math.PI / 2,
  };
}

const grid = [];
for (let latitude = -60; latitude <= 60; latitude += 30) {
  grid.push({ ...parallel(latitude * DEG), kind: latitude === 0 ? 'axis' : 'grid' });
}
for (let longitude = 0; longitude < 360; longitude += 30) {
  grid.push({ ...meridian(longitude * DEG), kind: longitude === 0 ? 'axis' : 'grid' });
}

const tilt = 52 * DEG;
const exampleCurves = [
  fullCircle(origin, [1, 0, 0], [0, Math.cos(tilt), Math.sin(tilt)]),
  fullCircle([0.55, 0, 0], [0, Math.sqrt(1 - 0.55 ** 2), 0], [0, 0, Math.sqrt(1 - 0.55 ** 2)]),
].map(circle => ({ ...circle, kind: 'example' }));

export const syntheticLayers = {
  grid,
  exampleCurves,
  poles: [{ direction: north, key: 'north' }, { direction: [0, 0, -1], key: 'south' }],
  field: {
    sample: ([x, , z]) => (x + 2 * z) / Math.sqrt(5),
  },
};

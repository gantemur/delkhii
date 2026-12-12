import { TAU } from './geometry.js';

export const DEFAULT_CAMERA = Object.freeze({ longitude: 0, latitude: 0, scale: 1 });
export const MIN_SCALE = 0.7;
export const MAX_SCALE = 3.5;

function clamp(value, lower, upper) {
  return Math.min(upper, Math.max(lower, value));
}

function wrap(longitude) {
  const wrapped = longitude % TAU;
  if (wrapped >= Math.PI) return wrapped - TAU;
  if (wrapped < -Math.PI) return wrapped + TAU;
  return wrapped || 0;
}

export function cameraAt(longitude, latitude, scale) {
  if (![longitude, latitude, scale].every(Number.isFinite) || scale <= 0) return null;
  return {
    longitude: wrap(longitude),
    latitude: clamp(latitude, -Math.PI / 2, Math.PI / 2),
    scale: clamp(scale, MIN_SCALE, MAX_SCALE),
  };
}

export function rotate(camera, east, north) {
  return cameraAt(camera.longitude + east, camera.latitude + north, camera.scale) ?? camera;
}

export function zoom(camera, factor) {
  return cameraAt(camera.longitude, camera.latitude, camera.scale * factor) ?? camera;
}

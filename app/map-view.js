import { mapFrame, mapProjections, mapViewport, mapAnchorCentre } from '../vendor/bumbug-0.3.1/index.js';
import { cameraAt, MAX_SCALE, MIN_SCALE } from './camera.js';
import { direction } from './geometry.js';

export const geographicFrame = mapFrame([1, 0, 0], [0, 0, 1]);

export function initialMap() {
  return { longitude: 0, latitude: 0, zoom: 1, centre: [0, 0], drag: 'pan' };
}

export function displayFrame(longitude, latitude) {
  const origin = direction(longitude, latitude);
  const [x, y] = direction(longitude, 0);
  const north = [-origin[2] * x, -origin[2] * y, Math.hypot(origin[0], origin[1])];
  const frame = mapFrame(origin, north);
  if (!frame) throw Error('Invalid map orientation');
  return frame;
}

export function portForMap(view) {
  const projection = mapProjections[view.projection];
  const frame = displayFrame(view.longitude, view.latitude);
  const port = mapViewport(projection, frame, view.width, view.height, view.scale, view.centre);
  if (!port) throw Error('Invalid map viewport');
  return port;
}

export function mapView(projection, state, width, height) {
  const p = mapProjections[projection];
  const fit = Math.min(Math.max(1, width - 32) / p.width, Math.max(1, height - 32) / p.height);
  return { projection, longitude: state.longitude, latitude: state.latitude, centre: state.centre,
    width, height, scale: state.zoom * fit };
}

function reachable(p, centre) {
  const { xmax, ymax } = p.bounds;
  if (p.domain === 'ellipse') {
    const length = Math.hypot(centre[0] / xmax, centre[1] / ymax);
    if (length > 1) return centre.map(value => value / length);
  }
  return [Math.max(-xmax, Math.min(xmax, centre[0])), Math.max(-ymax, Math.min(ymax, centre[1]))];
}

export function moveMap(state, view, start, end, zoomFactor = 1) {
  const zoom = Math.max(MIN_SCALE, Math.min(MAX_SCALE, state.zoom * zoomFactor));
  const before = portForMap(view);
  const after = portForMap({ ...view, scale: view.scale * zoom / state.zoom });
  const centre = mapAnchorCentre(before, after, start, end);
  if (!centre) return state;
  return { ...state, zoom, centre: reachable(before.projection, centre) };
}

export function recenterMap(state, longitude, latitude) {
  const next = cameraAt(longitude, latitude, state.zoom);
  return { ...state, longitude: next.longitude, latitude: next.latitude };
}

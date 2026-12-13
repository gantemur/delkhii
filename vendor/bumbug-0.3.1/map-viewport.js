import { finiteTuple } from './vec3.js';
import { copyMapFrame, isMap, mapProject, mapUnproject } from './map-projections.js';

const ports = new WeakSet();
export const isMapPort = port => ports.has(port);
const positive = n => Number.isFinite(n) && n >= 1e-6 && n <= 1e8;
const pair = (x, y) => Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;

export function mapViewport(projection, frame, width, height, scale, centre = [0, 0]) {
  const basis = copyMapFrame(frame);
  if (!isMap(projection) || !basis || ![width, height, scale].every(positive) ||
      !finiteTuple(centre, 2)) return null;
  const [x, y] = centre;
  if (Math.max(Math.abs(x), Math.abs(y)) > 1e8 ||
      Math.max(Math.abs(width/2 - scale*x), Math.abs(height/2 + scale*y)) > 1e9) return null;
  const port = Object.freeze({ projection, frame: basis, width, height, scale, centre: Object.freeze([x, y]) });
  ports.add(port);
  return port;
}

export function mapPlaneToPixel(port, x, y) {
  if (!ports.has(port) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  return pair(port.width/2 + port.scale*(x-port.centre[0]), port.height/2 - port.scale*(y-port.centre[1]));
}

export function mapPixelToPlane(port, x, y) {
  if (!ports.has(port) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  return pair(port.centre[0] + (x-port.width/2)/port.scale, port.centre[1] - (y-port.height/2)/port.scale);
}

export function mapPixelOf(port, direction) {
  if (!ports.has(port)) return { status: 'invalid', reason: 'viewport' };
  const result = mapProject(port.projection, port.frame, direction);
  if (result.status !== 'ok') return result;
  const point = mapPlaneToPixel(port, ...result.point);
  // A finite planar approach can round onto a singularity or beyond the
  // domain in CSS coordinates. Do not certify that pixel as a resolved pick.
  const pick = mapDirectionAt(port, ...point);
  if (pick.status !== 'ok' || pick.side || !pick.tau) {
    const original = mapUnproject(port.projection, port.frame, result.point);
    if (original.status !== 'ok' || (original.tau && !original.side) ||
        (pick.status === 'ok' && original.tau && !pick.tau)) {
      return { status: 'precision-unknown', reason: 'pixel boundary' };
    }
  }
  return { status: 'ok', point };
}

export function mapDirectionAt(port, x, y) {
  const point = mapPixelToPlane(port, x, y);
  if (!point) return { status: 'invalid', reason: 'viewport or pixel' };
  return mapUnproject(port.projection, port.frame, point);
}

export function mapAnchorCentre(before, after, startPixel, endPixel) {
  if (!ports.has(before) || !ports.has(after) || before.projection !== after.projection ||
      !finiteTuple(startPixel, 2) || !finiteTuple(endPixel, 2) ||
      !['e0', 'e1', 'e2'].every(key => before.frame[key].every((v, i) => v === after.frame[key][i]))) return null;
  const anchor = mapPixelToPlane(before, ...startPixel);
  if (!anchor) return null;
  const centre = pair(anchor[0] - (endPixel[0]-after.width/2)/after.scale,
    anchor[1] + (endPixel[1]-after.height/2)/after.scale);
  return mapViewport(after.projection, after.frame, after.width, after.height, after.scale, centre)?.centre ?? null;
}

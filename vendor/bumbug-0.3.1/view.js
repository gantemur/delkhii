import { fromView, toView, transport } from './frame.js';
import { isProjection, project, projections, unproject } from './projection.js';
import { finiteTuple } from './vec3.js';

export function viewport(frame, projection, width, height, scale, center = [width / 2, height / 2]) {
  if ((!frame?.f && !frame?.n) || !isProjection(projection) ||
      (frame.n && projection !== projections.orthographic) ||
      ![width, height, scale].every(value => Number.isFinite(value) && value > 0) ||
      !finiteTuple(center, 2)) return null;
  const [cx, cy] = center;
  return { frame, projection, width, height, scale, cx, cy };
}

export function pixelToPlane(port, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const point = [(x - port.cx) / port.scale, (port.cy - y) / port.scale];
  return point.every(Number.isFinite) ? point : null;
}

export function planeToPixel(port, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const point = [port.cx + x * port.scale, port.cy - y * port.scale];
  return point.every(Number.isFinite) ? point : null;
}

export function directionAt(port, x, y) {
  const plane = pixelToPlane(port, x, y);
  const ray = plane && unproject(port.projection, plane);
  return ray && fromView(port.frame, ray);
}

export function pixelOf(port, direction) {
  if (!finiteTuple(direction, 3)) return null;
  const plane = project(port.projection, toView(port.frame, direction));
  return plane && planeToPixel(port, ...plane);
}

// The target frame may have a different projection, centre or scale.
export function anchorFrame(beforePort, afterPort, start, end) {
  if (!finiteTuple(start, 2) || !finiteTuple(end, 2)) return null;
  const before = directionAt(beforePort, ...start);
  const after = directionAt(afterPort, ...end);
  return before && after ? transport(afterPort.frame, after, before) : null;
}

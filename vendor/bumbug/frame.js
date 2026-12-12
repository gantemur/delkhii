import { add, cross, dot, scale, unit } from './vec3.js';
import { quaternionFromBasis, rotateVector, shortestArcUnit } from './rotation.js';

const UP_TOLERANCE = 8 * Number.EPSILON;

// Interior projection coordinates have positive depth toward the view centre.
export function insideFrame(forward, upHint) {
  const f = unit(forward);
  const up = unit(upHint);
  if (!f || !up) return null;
  const right = cross(f, up);
  if (Math.hypot(...right) <= UP_TOLERANCE) return null;
  const u = unit(cross(unit(right), f));
  return { f, r: cross(f, u), u };
}

// Exterior depth faces from the sphere centre toward the viewer.
export function exteriorFrame(normal, upHint) {
  const n = unit(normal);
  const up = unit(upHint);
  if (!n || !up) return null;
  const right = cross(up, n);
  if (Math.hypot(...right) <= UP_TOLERANCE) return null;
  const u = unit(cross(n, unit(right)));
  return { n, r: cross(u, n), u };
}

export const frameAxis = frame => frame.f ?? frame.n;
export const toView = (frame, s) => [dot(s, frame.r), dot(s, frame.u), dot(s, frameAxis(frame))];
export const fromView = (frame, [x, y, z]) =>
  add(add(scale(frame.r, x), scale(frame.u, y)), scale(frameAxis(frame), z));

export function quaternionFromFrame(frame) {
  return quaternionFromBasis(frame.r, frame.u, frame.f ? scale(frame.f, -1) : frame.n);
}

export function insideFrameFromQuaternion(q) {
  return insideFrame(rotateVector(q, [0, 0, -1]), rotateVector(q, [0, 1, 0]));
}

export function exteriorFrameFromQuaternion(q) {
  return exteriorFrame(rotateVector(q, [0, 0, 1]), rotateVector(q, [0, 1, 0]));
}

// Rotate the entire frame by the shortest rotation taking 'from' to 'to'.
export function transport(frame, from, to) {
  const a = unit(from);
  const b = unit(to);
  if (!a || !b) return null;
  const q = shortestArcUnit(a, b);
  const axis = rotateVector(q, frameAxis(frame));
  const up = rotateVector(q, frame.u);
  return frame.f ? insideFrame(axis, up) : exteriorFrame(axis, up);
}

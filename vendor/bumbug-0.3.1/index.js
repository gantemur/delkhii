export const version = '0.3.1';

export { DEG, TAU, add, clamp, cross, dot, scale, unit } from './vec3.js';
export {
  IDENTITY_QUATERNION, axisAngle, compose, inverseUnit, normalizeQuaternion,
  quaternionDot, rotateVector, shortestArc, slerp,
} from './rotation.js';
export {
  insideFrame, exteriorFrame, frameAxis, toView, fromView, transport,
  quaternionFromFrame, insideFrameFromQuaternion, exteriorFrameFromQuaternion,
} from './frame.js';
export { LIMB_TOLERANCE, projections, radiusAt, angleAt, project, unproject, stereographicRay } from './projection.js';
export { viewport, planeToPixel, pixelToPlane, directionAt, pixelOf, anchorFrame } from './view.js';
export { TRACE_DEFAULTS, circle, pointOn, greatArc, clipIntervals, clipLine, traceCurve } from './curves.js';
export { CHART_TRACE_DEFAULTS, chartEdge, pointOnChartEdge, traceChartEdge } from './chart-curves.js';
export { ORTHOGRAPHIC_GRID_LIMITS, createOrthographicGrid, sampleRegion, sampleScalarField } from './orthographic-grid.js';
export {
  mapProjections, mapFrame, mapChartDirection, mapChartCoordinates, mapProjectChart, mapProject, mapUnproject,
} from './map-projections.js';
export {
  mapViewport, mapPlaneToPixel, mapPixelToPlane, mapPixelOf, mapDirectionAt, mapAnchorCentre,
} from './map-viewport.js';
export { MAP_GRID_LIMITS, createMapGrid, sampleMapRegion, sampleMapScalarField } from './map-grid.js';
export { MAP_TRACE_DEFAULTS, traceMapChartEdge } from './map-curves.js';

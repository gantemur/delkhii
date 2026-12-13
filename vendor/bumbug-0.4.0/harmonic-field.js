// Periodic bilinear queries on one world-fixed, north-first raster.
import {HARMONIC_CONVENTION, harmonicPlanDegree, copySeriesPrefix} from './harmonics.js';
import {
  count, record, cutoff, supported, unknown, longitudeTable, reconstruct,
} from './harmonic-grid.js';

export const REGULAR_HARMONIC_GRID_LIMITS = Object.freeze({
  maxLatitudes:1025, maxLongitudes:2048, maxSites:4000000,
  maxCacheBytes:128*2**20, maxEvaluationBytes:128*2**20, maxWork:2**30,
});

const kind = 'regular-latitude-longitude';
const grids = new WeakMap(), fields = new WeakMap();
const {PI,abs,min,max,floor,round,atan2,hypot,sqrt} = Math;
const typed = Object.getPrototypeOf(Float64Array.prototype);
const tag = Object.getOwnPropertyDescriptor(typed,Symbol.toStringTag).get;
const length = Object.getOwnPropertyDescriptor(typed,'length').get;

function state(map,key) {
  const data = map.get(key);
  if (!data) throw new TypeError('Expected an original regular grid or prepared field');
  return data;
}

function cost(n,N,L) {
  const D = n*N, F = 2*L+1, K = (L+1)**2, T = (L+1)*(L+2)/2;
  const fourierTerms = D*F, latitudeTerms = n*K;
  const work = fourierTerms+latitudeTerms+n*(T+2*F+2)+2*D+5*K+L+1;
  return {fourierTerms,latitudeTerms,work,evaluationBytes:8*(D+K+T+F),fieldBytes:8*D};
}

export function createRegularHarmonicGrid(plan,dimensions,budgets={}) {
  const degree = harmonicPlanDegree(plan);
  record(dimensions,{latitudes:0,longitudes:0});
  record(budgets,REGULAR_HARMONIC_GRID_LIMITS);
  const limits = {...REGULAR_HARMONIC_GRID_LIMITS};
  for (const key of Reflect.ownKeys(budgets)) limits[key] = count(budgets[key],limits[key]);
  const n = count(dimensions.latitudes,limits.maxLatitudes,2);
  const N = count(dimensions.longitudes,limits.maxLongitudes,1);
  const size = count(n*N,limits.maxSites);
  const M = min(degree,n-1,floor((N-1)/2));
  const constructionWork = n+N+N*(2*M+1);
  const cacheBytes = count(8*constructionWork,limits.maxCacheBytes);
  const c = cost(n,N,M);
  const maxEvaluationBytes = count(max(c.evaluationBytes,8*(n+N),8*size),limits.maxEvaluationBytes);
  const maxWork = count(max(c.work,constructionWork,n+N,size,18),limits.maxWork);

  const latitudes = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    latitudes[i] = i===n-1 ? -PI/2 : 2*i===n-1 ? 0 : PI/2-PI*i/(n-1);
  }
  const grid = Object.freeze({convention:HARMONIC_CONVENTION,kind,
    latitudes:n,longitudes:N,size,maxDegree:M,latitudeStep:PI/(n-1),longitudeStep:2*PI/N,
    cacheBytes,constructionScratchBytes:0,constructionWork,maxEvaluationBytes,maxWork});
  grids.set(grid,{plan,latitudes,...longitudeTable(N,M)});
  return grid;
}

export function copyRegularHarmonicGridNodes(grid) {
  const {latitudes,longitudes} = state(grids,grid);
  return {latitudes:latitudes.slice(),longitudes:longitudes.slice()};
}

// Scale each degree separately. No squaring of the absolute coefficient scale.
function curvature(a,L) {
  let bound = 0;
  for (let l = 1; l <= L; l++) {
    const end = (l+1)**2;
    let scale = 0;
    for (let i = l*l; i < end; i++) scale = max(scale,abs(a[i]));
    if (!scale) continue;
    let square = 0;
    for (let i = l*l; i < end; i++) square += (a[i]/scale)**2;
    bound += scale*(l*l*sqrt((2*l+1)/(4*PI))*sqrt(square));
  }
  return bound;
}

export function prepareHarmonicField(grid,series,L) {
  const data = state(grids,grid);
  L = cutoff(grid,series,L);
  const {convention,latitudes,longitudes,size,latitudeStep,longitudeStep} = grid;
  const a = copySeriesPrefix(series,L);
  let largest = 0;
  for (let i = 0; i < a.length; i++) {
    if (!supported(a[i])) return unknown('coefficient range');
    largest = max(largest,abs(a[i]));
  }
  const secondDerivativeBound = curvature(a,L);
  const interpolationBound = secondDerivativeBound*((latitudeStep**2+longitudeStep**2)/8);
  if (!Number.isFinite(interpolationBound) || (secondDerivativeBound && !interpolationBound)) {
    return unknown('bound range');
  }

  // A uniformly tiny prefix has spare exponent range. Keep its products
  // visible through the final test for underflow, even on near-pole rows.
  const tiny = largest>0 && largest<=2**-400;
  if (tiny) for (let i = 0; i < a.length; i++) a[i] *= 2**800;
  const values = reconstruct(grid,data,a,L,tiny ? 2**-800 : 1);
  if (!values) return unknown('field range');
  const field = Object.freeze({convention,kind,latitudes,longitudes,size,cutoff:L});
  fields.set(field,values);
  return {status:'ok',field,diagnostics:{method:kind,cutoff:L,sites:size,
    ...cost(latitudes,longitudes,L),secondDerivativeBound,interpolationBound}};
}

export function copyPreparedHarmonicValues(field) {
  return state(fields,field).slice();
}

// Start at the closer endpoint. The small weight is always explicit.
// A common lift protects the two successive blends of subnormal samples.
const UP = 2**480;
function blend(a,b,t,tiny) {
  if (a===b || t===0) return a;
  return tiny ? a+((b-a)*t)/UP : (1-t)*a+t*b;
}

export function evaluatePreparedHarmonicField(field,d) {
  const v = state(fields,field);
  if (Array.isArray(d)) {
    if (d.length!==3 || !Object.hasOwn(d,0) || !Object.hasOwn(d,1) || !Object.hasOwn(d,2)) return null;
  } else if (!tag.call(d) || length.call(d)!==3) return null;
  const X = d[0], Y = d[1], Z = d[2];
  if (!Number.isFinite(X) || !Number.isFinite(Y) || !Number.isFinite(Z)) return null;
  const r = hypot(X,Y,Z);
  if (abs(r-1)>64*Number.EPSILON) return null;
  const N = field.longitudes, last = field.latitudes-1;
  if (X===0 && Y===0) return v[Z<0 ? last*N : 0];
  const x = X/r, y = Y/r, z = Z/r, h = hypot(x,y);

  // Measure distance from the nearer pole, or its complement from the
  // equator. Subtract integer indices only after extracting the fraction.
  const polar = h<=abs(z);
  const base = polar ? 0 : last/2;
  // Lift a potentially subnormal angle at an integral origin before
  // converting to grid units. Even after lifting it is below 2^-419,
  // where atan(t) and t agree to binary64 precision.
  const tinyY = polar ? h<2**-900 : last%2===0 && abs(z)<2**-900;
  const distance = polar ? atan2(tinyY ? hypot(x*UP,y*UP) : h,abs(z)) :
    -atan2(tinyY ? abs(z)*UP : abs(z),h);
  const offset = distance*(last/PI);
  const di = round(offset+base%1), dy = (offset-di)+base%1;
  const i = floor(base)+di, step = z<0 ? -1 : 1;
  const a = (z<0 ? last-i : i)*N, b = a+(dy<0 ? -step : step)*N;

  // Reduce atan2 to the nearest cardinal meridian. This also avoids
  // subtracting nearly equal angles on either side of the western seam.
  let j = 0, k = 0, dx = 0, tinyX = false;
  if (N>1) {
    let origin, across, along;
    if (abs(x)>=abs(y)) {
      origin = x<0 ? 0 : N/2;
      across = x<0 ? -y : y;
      along = abs(x);
    } else {
      origin = y<0 ? N/4 : 3*N/4;
      across = y<0 ? x : -x;
      along = abs(y);
    }
    tinyX = Number.isInteger(origin) && abs(across)<along*2**-900;
    const angle = atan2(tinyX ? across*UP : across,along);
    const delta = angle*(N/(2*PI)), dj = round(delta+origin%1);
    dx = (delta-dj)+origin%1;
    j = (floor(origin)+dj+N)%N;
    k = (j+(dx<0 ? N-1 : 1))%N;
  }
  const first = blend(v[a+j]*UP,v[a+k]*UP,abs(dx),tinyX);
  const second = blend(v[b+j]*UP,v[b+k]*UP,abs(dx),tinyX);
  const lifted = blend(first,second,abs(dy),tinyY), value = lifted/UP;
  if (!Number.isFinite(value)) return null;
  if (value!==0 || lifted===0) return value;

  // At a zero next to a subnormal sample the angular round trip of
  // an actual node can itself cause underflow. Recover its stored value
  // only on exact Cartesian equality, with no angular snapping radius.
  const row = a/N;
  if (row>0 && row<last && v[a+j]===0) {
    const phi = 2*row===last ? 0 : PI/2-PI*row/last;
    const lambda = -PI+2*PI*j/N, radius = Math.cos(phi);
    if (Z===Math.sin(phi) && X===radius*Math.cos(lambda) && Y===radius*Math.sin(lambda)) {
      return v[a+j];
    }
  }
  return null;
}
